import crypto from "node:crypto";
import http from "node:http";

import chalk from "chalk";
import open from "open";

import type { StoredCredentials } from "../stores/auth.js";
import {
  DEFAULT_API_URL,
  DEFAULT_AUTH_TIMEOUT,
  DEFAULT_OAUTH_ISSUER,
} from "./constants.js";
import { errorUrl, successUrl } from "./urls.js";

/**
 * `offline_access` makes the authorization server issue a refresh token, so a
 * sign-in survives access-token expiry. `profile` and `email` match the
 * scopes the Reflag API advertises for its protected resource.
 */
export const OAUTH_SCOPES = "profile email offline_access";

/** Refresh this long before the access token actually expires. */
export const EXPIRY_SKEW_MS = 60_000;

const REQUEST_TIMEOUT_MS = 10_000;
const CALLBACK_PATH = "/oauth_callback";

type OAuthServer = {
  /** Origin of the metadata's `issuer`. Every endpoint is under it. */
  issuer: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  registrationEndpoint: string;
  revocationEndpoint?: string;
};

type TokenResponse = {
  access_token: string;
  expires_in?: number;
  refresh_token?: string;
};

export class OAuthError extends Error {
  constructor(
    message: string,
    /** OAuth `error` code, e.g. `invalid_grant`. */
    public readonly code?: string,
  ) {
    super(message);
    this.name = "OAuthError";
  }
}

const LOCAL_HOSTNAMES = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * Parse an OAuth server URL. It must use https, or http on this machine
 * (for local development).
 */
function parseServerUrl(url: unknown, name: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(String(url));
  } catch {
    throw new OAuthError(`The OAuth server's ${name} is not a valid URL`);
  }
  const isLocal =
    LOCAL_HOSTNAMES.has(parsed.hostname) ||
    parsed.hostname.endsWith(".localhost");
  if (
    parsed.protocol !== "https:" &&
    !(parsed.protocol === "http:" && isLocal)
  ) {
    throw new OAuthError(
      `The OAuth server's ${name} (${parsed.origin}) must use https`,
    );
  }
  return parsed;
}

/** Refuse an endpoint that isn't under the authorization server's origin. */
function assertUnderIssuer(url: unknown, name: string, issuer: string) {
  const { origin } = parseServerUrl(url, name);
  if (origin !== issuer) {
    throw new OAuthError(
      `The OAuth server's ${name} (${origin}) is not on its issuer ${issuer}. Refusing to send credentials there.`,
    );
  }
}

/**
 * Whether the API and its authorization server are Reflag's own. Any other
 * server needs the user's confirmation before signing in.
 */
export function isDefaultOAuthServer(apiUrl: string, issuer: string) {
  return (
    new URL(apiUrl).origin === new URL(DEFAULT_API_URL).origin &&
    issuer === new URL(DEFAULT_OAUTH_ISSUER).origin
  );
}

export async function getOAuthServer(apiUrl: string): Promise<OAuthServer> {
  const { origin } = new URL(apiUrl);
  const response = await fetch(
    `${origin}/.well-known/oauth-authorization-server`,
    { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) },
  );

  if (!response.ok) {
    throw new OAuthError("Failed to fetch OAuth server metadata");
  }

  const data = (await response.json()) as {
    issuer: string;
    authorization_endpoint: string;
    token_endpoint: string;
    registration_endpoint?: string;
    revocation_endpoint?: string;
  };

  const issuer = parseServerUrl(data.issuer, "issuer").origin;
  const server: OAuthServer = {
    issuer,
    authorizationEndpoint: data.authorization_endpoint,
    tokenEndpoint: data.token_endpoint,
    registrationEndpoint:
      data.registration_endpoint ?? `${data.issuer}/oauth/register`,
    revocationEndpoint: data.revocation_endpoint,
  };

  assertUnderIssuer(
    server.authorizationEndpoint,
    "authorization endpoint",
    issuer,
  );
  assertUnderIssuer(server.tokenEndpoint, "token endpoint", issuer);
  assertUnderIssuer(
    server.registrationEndpoint,
    "registration endpoint",
    issuer,
  );
  if (server.revocationEndpoint !== undefined) {
    assertUnderIssuer(server.revocationEndpoint, "revocation endpoint", issuer);
  }
  return server;
}

/**
 * Check a stored session's endpoints before sending its refresh token: they
 * must be under the issuer the user signed in with. Sessions saved before the
 * issuer was recorded need consistent endpoints on a single origin.
 */
function assertStoredEndpoints(credentials: StoredCredentials) {
  const issuer =
    credentials.issuer ??
    parseServerUrl(credentials.tokenEndpoint, "token endpoint").origin;
  assertUnderIssuer(credentials.tokenEndpoint, "token endpoint", issuer);
  if (credentials.revocationEndpoint !== undefined) {
    assertUnderIssuer(
      credentials.revocationEndpoint,
      "revocation endpoint",
      issuer,
    );
  }
}

async function registerClient(
  registrationEndpoint: string,
  redirectUri: string,
) {
  const response = await fetch(registrationEndpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_name: "Reflag CLI",
      token_endpoint_auth_method: "none",
      // Without `refresh_token` here the server never issues refresh tokens
      // and the user must sign in again whenever the access token expires.
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      redirect_uris: [redirectUri],
      scope: OAUTH_SCOPES,
    }),
    // A redirect could carry the body (with codes or tokens) to another origin.
    redirect: "error",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (!response.ok) {
    let reason = `${response.status}`;
    try {
      const body = (await response.json()) as {
        error?: string;
        error_description?: string;
      };
      reason = body.error_description ?? body.error ?? reason;
    } catch {
      // Non-JSON error body.
    }
    throw new OAuthError(
      `Could not register client with OAuth server: ${reason}`,
    );
  }

  const { client_id } = (await response.json()) as { client_id: string };
  return client_id;
}

async function requestToken(
  tokenEndpoint: string,
  params: Record<string, string>,
): Promise<TokenResponse> {
  const response = await fetch(tokenEndpoint, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(params),
    redirect: "error",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (!response.ok) {
    let code: string | undefined;
    let description: string | undefined;
    try {
      const body = (await response.json()) as {
        error?: string;
        error_description?: string;
      };
      code = body.error;
      description = body.error_description;
    } catch {
      // Non-JSON error body.
    }
    throw new OAuthError(
      description ?? code ?? `token request failed with ${response.status}`,
      code,
    );
  }

  return (await response.json()) as TokenResponse;
}

function toCredentials(
  token: TokenResponse,
  server: Pick<
    StoredCredentials,
    "clientId" | "tokenEndpoint" | "revocationEndpoint" | "apiUrl" | "issuer"
  >,
  previousRefreshToken?: string,
  now = Date.now(),
): StoredCredentials {
  return {
    accessToken: token.access_token,
    expiresAt:
      typeof token.expires_in === "number"
        ? now + token.expires_in * 1000
        : undefined,
    // Servers that don't rotate refresh tokens omit them on refresh.
    refreshToken: token.refresh_token ?? previousRefreshToken,
    clientId: server.clientId,
    tokenEndpoint: server.tokenEndpoint,
    revocationEndpoint: server.revocationEndpoint,
    apiUrl: server.apiUrl,
    issuer: server.issuer,
  };
}

/** OAuth error codes that mean the stored session can't be used again. */
const SESSION_REJECTED_CODES = new Set([
  "invalid_grant",
  "invalid_client",
  "unauthorized_client",
]);

/** True when the server rejected the session, as opposed to a transient failure. */
export function isSessionRejected(error: unknown) {
  return (
    error instanceof OAuthError &&
    !!error.code &&
    SESSION_REJECTED_CODES.has(error.code)
  );
}

/** True when the token is expired or about to expire. Unknown expiry is treated as valid. */
export function isExpiring(credentials: StoredCredentials, now = Date.now()) {
  // Renew refreshable tokens a little early. A token that can't be renewed
  // stays in use until it actually expires.
  const skew = canRefresh(credentials) ? EXPIRY_SKEW_MS : 0;
  return (
    credentials.expiresAt !== undefined && credentials.expiresAt - skew <= now
  );
}

export function canRefresh(credentials: StoredCredentials) {
  return !!(
    credentials.refreshToken &&
    credentials.clientId &&
    credentials.tokenEndpoint
  );
}

/** Exchange the stored refresh token for a new access token. */
export async function refreshCredentials(
  credentials: StoredCredentials,
): Promise<StoredCredentials> {
  if (!canRefresh(credentials)) {
    throw new OAuthError("No refresh token available");
  }
  try {
    assertStoredEndpoints(credentials);
  } catch (error) {
    throw new OAuthError(
      `${(error as Error).message} Run \`reflag login --force\` to sign in again.`,
    );
  }

  const token = await requestToken(credentials.tokenEndpoint!, {
    grant_type: "refresh_token",
    refresh_token: credentials.refreshToken!,
    client_id: credentials.clientId!,
  });

  return toCredentials(token, credentials, credentials.refreshToken);
}

/**
 * Revoke the stored refresh token. Returns false when a refresh token exists
 * but its revocation couldn't be confirmed.
 */
export async function revokeCredentials(
  credentials: StoredCredentials,
): Promise<boolean> {
  if (!credentials.refreshToken) return true;
  if (!credentials.revocationEndpoint || !credentials.clientId) return false;
  try {
    assertStoredEndpoints(credentials);
  } catch {
    return false;
  }

  const response = await fetch(credentials.revocationEndpoint, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      token: credentials.refreshToken,
      token_type_hint: "refresh_token",
      client_id: credentials.clientId,
    }),
    redirect: "error",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  }).catch(() => undefined);
  return !!response?.ok;
}

function createChallenge() {
  const codeVerifier = crypto.randomBytes(32).toString("base64url");
  const codeChallenge = crypto
    .createHash("sha256")
    .update(codeVerifier)
    .digest("base64url");
  const state = crypto.randomUUID();

  return { codeVerifier, codeChallenge, state };
}

/**
 * Whether the browser flow's automatic callback can't work here: the browser
 * that completes sign-in must reach the CLI's localhost callback. Over SSH it
 * runs on another machine, and Linux without a display has no browser at all.
 * WSL counts as local: it opens the Windows browser and forwards localhost.
 */
export function isHeadlessSession(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
) {
  if (env.SSH_CONNECTION || env.SSH_TTY || env.SSH_CLIENT) return true;
  return (
    platform === "linux" &&
    !env.DISPLAY &&
    !env.WAYLAND_DISPLAY &&
    !env.WSL_DISTRO_NAME
  );
}

/** Pasting the redirect address by hand takes longer than an automatic callback. */
const PASTE_TIMEOUT_MS = 10 * 60 * 1000;

export type BrowserLoginOptions = {
  /**
   * Don't open a browser. Print the sign-in URL and also accept the address
   * the browser was redirected to, pasted into the terminal. For SSH sessions
   * and machines without a browser.
   */
  paste?: boolean;
  /** Ask for the pasted redirect address. Injectable for tests. */
  promptForRedirect?: (signal: AbortSignal) => Promise<string>;
  /**
   * Ask whether to sign in when the authorization server or the API isn't
   * Reflag's.
   * Injectable for tests.
   */
  confirmServer?: (issuer: string, apiUrl: string) => Promise<boolean>;
};

/**
 * What the user is asked to trust: the authorization server, unless it is
 * Reflag's, and the API that will receive their access token, unless it is
 * Reflag's.
 */
export function describeTrust(issuer: string, apiUrl: string) {
  const api = new URL(apiUrl).origin;
  const reflagIssuer = issuer === new URL(DEFAULT_OAUTH_ISSUER).origin;
  const reflagApi = api === new URL(DEFAULT_API_URL).origin;
  const parts: string[] = [];
  if (!reflagIssuer) {
    parts.push(`sign in with ${issuer}, which isn't Reflag's sign-in server`);
  }
  if (!reflagApi) {
    parts.push(
      `send your Reflag access token to the API at ${api}, which isn't Reflag's API`,
    );
  }
  const recipients = [
    ...new Set([
      ...(reflagIssuer ? [] : [issuer]),
      ...(reflagApi ? [] : [api]),
    ]),
  ];
  return {
    warning: `This login would ${parts.join(", and ")}.`,
    question: `Do you trust ${recipients.join(" and ")} with your Reflag login?`,
  };
}

/**
 * Ask before signing in with an authorization server or API other than
 * Reflag's. A project's `apiUrl` decides both, so the user must agree to send
 * their sign-in and access token there. Without a terminal, fail with
 * instructions.
 */
async function defaultConfirmServer(issuer: string, apiUrl: string) {
  const { warning, question } = describeTrust(issuer, apiUrl);
  if (!process.stdin.isTTY || process.env.CI) {
    throw new OAuthError(
      `${warning} That needs your confirmation: run \`reflag login\` in an interactive terminal and confirm, or check the \`baseUrl\` and \`apiUrl\` settings.`,
    );
  }
  const { confirm } = await import("@inquirer/prompts");
  console.error(chalk.yellow(warning));
  try {
    return await confirm(
      { message: question, default: false },
      { output: process.stderr },
    );
  } catch (error) {
    if (error instanceof Error && error.name === "ExitPromptError") {
      return false;
    }
    throw error;
  }
}

async function defaultPromptForRedirect(signal: AbortSignal) {
  const { input } = await import("@inquirer/prompts");
  return input(
    {
      message: "Paste the address from your browser's address bar:",
      validate: (value) => {
        try {
          const url = new URL(value.trim());
          return (
            url.searchParams.has("code") ||
            url.searchParams.has("error") ||
            "That address has no sign-in code. Copy it after signing in."
          );
        } catch {
          return "That isn't a URL. Copy the whole address, starting with http://localhost.";
        }
      },
    },
    { signal, output: process.stderr },
  );
}

/**
 * Run the authorization code flow with PKCE and return the resulting
 * credentials, including a refresh token when the server issues one.
 *
 * The result comes from the local callback server or, with `paste`, from the
 * redirect address the user pastes, whichever arrives first.
 */
export async function loginWithBrowser(
  baseUrl: string,
  apiUrl: string,
  {
    paste = false,
    promptForRedirect = defaultPromptForRedirect,
    confirmServer = defaultConfirmServer,
  }: BrowserLoginOptions = {},
): Promise<StoredCredentials> {
  const server = await getOAuthServer(apiUrl);
  // Ask before registering a client, and before any paste prompt starts.
  if (
    !isDefaultOAuthServer(apiUrl, server.issuer) &&
    !(await confirmServer(server.issuer, apiUrl))
  ) {
    throw new OAuthError(
      `Could not authenticate: ${server.issuer} was not trusted`,
    );
  }
  const { codeVerifier, codeChallenge, state } = createChallenge();

  const callbackServer = http.createServer();
  await new Promise<void>((resolve, reject) => {
    callbackServer.once("error", reject);
    callbackServer.listen(0, () => resolve());
  });

  const address = callbackServer.address();
  if (address == null || typeof address !== "object") {
    callbackServer.close();
    throw new OAuthError("Could not start the local login callback server");
  }

  const redirectUri = `http://localhost:${address.port}${CALLBACK_PATH}`;

  let clientId: string;
  try {
    clientId = await registerClient(server.registrationEndpoint, redirectUri);
  } catch (error) {
    callbackServer.close();
    throw error;
  }

  /** Validate a redirect to the callback and exchange its code for tokens. */
  async function completeLogin(url: URL): Promise<StoredCredentials> {
    const fail = (message: string) =>
      new OAuthError(`Could not authenticate: ${message}`);

    if (url.searchParams.get("state") !== state) throw fail("invalid state");

    const error = url.searchParams.get("error");
    if (error) {
      throw fail(url.searchParams.get("error_description") || error);
    }

    const code = url.searchParams.get("code");
    if (!code) throw fail("no code provided");

    try {
      const token = await requestToken(server.tokenEndpoint, {
        grant_type: "authorization_code",
        client_id: clientId,
        code,
        code_verifier: codeVerifier,
        redirect_uri: redirectUri,
      });
      return toCredentials(token, {
        clientId,
        tokenEndpoint: server.tokenEndpoint,
        revocationEndpoint: server.revocationEndpoint,
        apiUrl,
        issuer: server.issuer,
      });
    } catch (tokenError) {
      throw fail(
        `unable to fetch access token (${tokenError instanceof Error ? tokenError.message : "unknown error"})`,
      );
    }
  }

  return new Promise<StoredCredentials>((resolve, reject) => {
    const timeoutMs = paste ? PASTE_TIMEOUT_MS : DEFAULT_AUTH_TIMEOUT;
    const timeout = setTimeout(() => {
      finish(
        new OAuthError(
          `Could not authenticate: timed out after ${timeoutMs / 1000} seconds`,
        ),
      );
    }, timeoutMs);
    const promptAbort = new AbortController();
    // The code can be exchanged only once: the first redirect to arrive wins.
    let claimed = false;
    let settled = false;

    function finish(result: StoredCredentials | Error) {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      promptAbort.abort();
      callbackServer.close();
      callbackServer.closeAllConnections();
      if (result instanceof Error) reject(result);
      else resolve(result);
    }

    /** Complete the login once; callers settle with the result after replying. */
    async function handleRedirect(
      url: URL,
    ): Promise<StoredCredentials | Error> {
      claimed = true;
      try {
        return await completeLogin(url);
      } catch (error) {
        return error instanceof Error ? error : new Error(String(error));
      }
    }

    callbackServer.on("request", async (req, res) => {
      const url = new URL(req.url ?? "/", "http://localhost");

      // Ignore unrelated requests (e.g. favicon) instead of failing the login.
      if (url.pathname !== CALLBACK_PATH || claimed) {
        res.writeHead(404).end("Not found");
        return;
      }

      const result = await handleRedirect(url);
      // Reply before finish() closes the server's connections.
      if (result instanceof Error) {
        const message = result.message.replace(/^Could not authenticate: /, "");
        res
          .writeHead(302, { location: errorUrl(baseUrl, message) })
          .end("Could not authenticate");
      } else {
        res.writeHead(302, { location: successUrl(baseUrl) }).end();
      }
      finish(result);
    });

    const browserUrl = `${server.authorizationEndpoint}?${new URLSearchParams({
      response_type: "code",
      client_id: clientId,
      redirect_uri: redirectUri,
      scope: OAUTH_SCOPES,
      state,
      code_challenge: codeChallenge,
      code_challenge_method: "S256",
    })}`;

    if (!paste) {
      console.error(
        `Opening your browser to sign in. If it doesn't open, visit:\n${chalk.cyan(browserUrl)}`,
      );
      void open(browserUrl).catch(() => {
        // No browser available: the URL printed above still works.
      });
      return;
    }

    console.error(
      [
        "To sign in, open this URL in a browser on any computer:",
        "",
        chalk.cyan(browserUrl),
        "",
        `After you sign in, the browser goes to ${chalk.bold(`http://localhost:${address.port}/...`)}.`,
        "That page usually fails to load. Copy its address from the address bar and paste it below.",
        "",
      ].join("\n"),
    );

    promptForRedirect(promptAbort.signal).then(
      async (pasted) => {
        if (claimed) return;
        let url: URL;
        try {
          url = new URL(pasted.trim());
        } catch {
          finish(
            new OAuthError(
              "Could not authenticate: the pasted text isn't a URL",
            ),
          );
          return;
        }
        finish(await handleRedirect(url));
      },
      (error: unknown) => {
        // Aborted because the callback won.
        if (settled) return;
        // Ctrl+C: fail the login (a nonzero exit) rather than exiting quietly.
        finish(
          error instanceof Error && error.name === "ExitPromptError"
            ? new OAuthError("Could not authenticate: login cancelled")
            : (error as Error),
        );
      },
    );
  });
}

export const __test = { toCredentials, createChallenge };
