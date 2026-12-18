import crypto from "node:crypto";
import http from "node:http";

import chalk from "chalk";
import open from "open";

import type { StoredCredentials } from "../stores/auth.js";
import { DEFAULT_AUTH_TIMEOUT } from "./constants.js";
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

  return {
    authorizationEndpoint: data.authorization_endpoint,
    tokenEndpoint: data.token_endpoint,
    registrationEndpoint:
      data.registration_endpoint ?? `${data.issuer}/oauth/register`,
    revocationEndpoint: data.revocation_endpoint,
  };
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
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (!response.ok) {
    throw new OAuthError("Could not register client with OAuth server");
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
    "clientId" | "tokenEndpoint" | "revocationEndpoint" | "apiUrl"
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

  const token = await requestToken(credentials.tokenEndpoint!, {
    grant_type: "refresh_token",
    refresh_token: credentials.refreshToken!,
    client_id: credentials.clientId!,
  });

  return toCredentials(token, credentials, credentials.refreshToken);
}

/** Best-effort revocation of a refresh token on logout. */
/**
 * Revoke the stored refresh token. Returns false when a refresh token exists
 * but its revocation couldn't be confirmed.
 */
export async function revokeCredentials(
  credentials: StoredCredentials,
): Promise<boolean> {
  if (!credentials.refreshToken) return true;
  if (!credentials.revocationEndpoint || !credentials.clientId) return false;

  const response = await fetch(credentials.revocationEndpoint, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      token: credentials.refreshToken,
      token_type_hint: "refresh_token",
      client_id: credentials.clientId,
    }),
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
 * Run the browser-based authorization code flow with PKCE and return the
 * resulting credentials, including a refresh token when the server issues one.
 */
export async function loginWithBrowser(
  baseUrl: string,
  apiUrl: string,
): Promise<StoredCredentials> {
  const server = await getOAuthServer(apiUrl);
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

  return new Promise<StoredCredentials>((resolve, reject) => {
    const timeout = setTimeout(() => {
      finish(
        new OAuthError(
          `Could not authenticate: timed out after ${DEFAULT_AUTH_TIMEOUT / 1000} seconds`,
        ),
      );
    }, DEFAULT_AUTH_TIMEOUT);

    function finish(result: StoredCredentials | Error) {
      clearTimeout(timeout);
      callbackServer.close();
      callbackServer.closeAllConnections();
      if (result instanceof Error) reject(result);
      else resolve(result);
    }

    callbackServer.on("request", async (req, res) => {
      const url = new URL(req.url ?? "/", "http://localhost");

      // Ignore unrelated requests (e.g. favicon) instead of failing the login.
      if (url.pathname !== CALLBACK_PATH) {
        res.writeHead(404).end("Not found");
        return;
      }

      const fail = (message: string) => {
        res
          .writeHead(302, { location: errorUrl(baseUrl, message) })
          .end("Could not authenticate");
        finish(new OAuthError(`Could not authenticate: ${message}`));
      };

      if (url.searchParams.get("state") !== state) {
        fail("invalid state");
        return;
      }

      const error = url.searchParams.get("error");
      if (error) {
        fail(url.searchParams.get("error_description") || error);
        return;
      }

      const code = url.searchParams.get("code");
      if (!code) {
        fail("no code provided");
        return;
      }

      try {
        const token = await requestToken(server.tokenEndpoint, {
          grant_type: "authorization_code",
          client_id: clientId,
          code,
          code_verifier: codeVerifier,
          redirect_uri: redirectUri,
        });

        res.writeHead(302, { location: successUrl(baseUrl) }).end();
        finish(
          toCredentials(token, {
            clientId,
            tokenEndpoint: server.tokenEndpoint,
            revocationEndpoint: server.revocationEndpoint,
            apiUrl,
          }),
        );
      } catch (tokenError) {
        fail(
          `unable to fetch access token (${tokenError instanceof Error ? tokenError.message : "unknown error"})`,
        );
      }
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

    console.error(
      `Opening your browser to sign in. If it doesn't open, visit:\n${chalk.cyan(browserUrl)}`,
    );
    void open(browserUrl).catch(() => {
      // No browser available: the URL printed above still works.
    });
  });
}

export const __test = { toCredentials, createChallenge };
