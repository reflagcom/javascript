import { authStore } from "../stores/auth.js";
import type { StoredCredentials } from "../stores/auth.js";
import { configStore } from "../stores/config.js";
import {
  CLIENT_VERSION_HEADER_NAME,
  CLIENT_VERSION_HEADER_VALUE,
} from "./constants.js";
import { ResponseError } from "./errors.js";
import {
  canRefresh,
  isExpiring,
  isHeadlessSession,
  isSessionRejected,
  loginWithBrowser,
  refreshCredentials,
} from "./oauth.js";
import { withoutSpinner } from "./output.js";

type ParamType = string | number | boolean | Date;

export class NotLoggedInError extends Error {
  constructor() {
    super(
      "Not logged in. Run `reflag login` in an interactive terminal, or set REFLAG_API_KEY (or --api-key) for non-interactive use.",
    );
    this.name = "NotLoggedInError";
  }
}

/** Interactive sign-in needs a terminal and a browser; CI has neither. */
function canPromptLogin() {
  return !!process.stdin.isTTY && !process.env.CI;
}

/**
 * Sign in interactively. In SSH sessions and without a display, or with
 * `paste`, the CLI prints the sign-in URL and accepts the redirect address
 * pasted back, since the browser can't reach its localhost callback.
 */
export function signIn(
  baseUrl: string,
  apiUrl: string,
  { paste = isHeadlessSession() }: { paste?: boolean } = {},
) {
  // A command's spinner would otherwise swallow the pasted address.
  return withoutSpinner(() => loginWithBrowser(baseUrl, apiUrl, { paste }));
}

let pendingToken: Promise<string> | undefined;

/**
 * Return a usable access token for the configured base URL:
 * 1. an explicit API key,
 * 2. the stored access token while it is not about to expire,
 * 3. a token obtained with the stored refresh token,
 * 4. a fresh sign-in (interactive terminals only; see `signIn`).
 *
 * `forceRefresh` skips step 2, for use after the API rejected the token.
 * Concurrent callers share one refresh/sign-in.
 */
export function getAccessToken({ forceRefresh = false } = {}) {
  const { token, isApiKey } = authStore.getToken(
    configStore.getConfig("baseUrl"),
  );
  if (isApiKey && token) return Promise.resolve(token);

  if (!pendingToken) {
    pendingToken = resolveAccessToken(forceRefresh).finally(() => {
      pendingToken = undefined;
    });
  }
  return pendingToken;
}

const origin = (url: string) => {
  try {
    return new URL(url).origin;
  } catch {
    return url;
  }
};

/**
 * Personal tokens only go to the API the user signed in for. A project that
 * points `apiUrl` elsewhere needs its own sign-in.
 */
function assertSameApi(
  stored: StoredCredentials,
  baseUrl: string,
  apiUrl: string,
) {
  // Logins from CLI 2.0.x didn't record their API: trust only the default
  // API of the base URL they were saved for.
  const signedInFor = origin(stored.apiUrl ?? baseUrl);
  if (signedInFor !== origin(apiUrl)) {
    throw new Error(
      `Your login is for ${signedInFor}, but this project uses the API at ${origin(apiUrl)}. Run \`reflag login --force\` to sign in for it.`,
    );
  }
}

class LoginChangedError extends Error {
  constructor() {
    super(
      "You logged in or out while this command ran. Run it again to use the current login.",
    );
  }
}

class SessionRenewedError extends Error {
  constructor() {
    super(
      "Your Reflag session was renewed by another command while this one ran. Run it again.",
    );
  }
}

async function resolveAccessToken(forceRefresh: boolean): Promise<string> {
  const { baseUrl, apiUrl } = configStore.getConfig();
  let stored = authStore.getCredentials(baseUrl);
  if (stored) assertSameApi(stored, baseUrl, apiUrl);

  if (stored && !forceRefresh && !isExpiring(stored)) {
    return stored.accessToken;
  }

  // Two attempts: the second uses a session another process rotated in.
  let rejected: StoredCredentials | undefined;
  for (
    let attempt = 0;
    stored && canRefresh(stored) && attempt < 2;
    attempt++
  ) {
    const attempted: StoredCredentials = stored;
    try {
      const refreshed = await refreshCredentials(attempted);
      // Save only if the stored session is still the one refreshed, checked
      // under the credentials lock: a long-paused command must not save its
      // old session over a login, logout or newer refresh done meanwhile in
      // another terminal.
      if (
        await authStore.setCredentials(baseUrl, refreshed, {
          expect: attempted,
        })
      ) {
        return refreshed.accessToken;
      }
      const current = authStore.getCredentials(baseUrl);
      // Never let a paused command continue as whoever logged in meanwhile.
      if (!current || current.clientId !== attempted.clientId) {
        throw new LoginChangedError();
      }
      // Client IDs are per OAuth server: the same ID doesn't make a session
      // saved meanwhile valid for this project's API.
      assertSameApi(current, baseUrl, apiUrl);
      // Another process renewed the same login meanwhile: keep its session.
      // The token just issued to this command is valid too.
      return isExpiring(current) ? refreshed.accessToken : current.accessToken;
    } catch (error) {
      // Only a rejected session means signing in again. Network errors,
      // rate limits and server errors surface and keep the session.
      if (!isSessionRejected(error)) throw error;
      rejected = attempted;
      // Another CLI process may have rotated the refresh token meanwhile.
      const current = await authStore.reload(baseUrl);
      if (!current || current.refreshToken === attempted.refreshToken) break;
      assertSameApi(current, baseUrl, apiUrl);
      // Rotation keeps the OAuth client; a new sign-in registers a new one.
      // Never let a paused command continue as whoever logged in meanwhile.
      if (current.clientId !== attempted.clientId) {
        throw new LoginChangedError();
      }
      if (!isExpiring(current)) return current.accessToken;
      stored = current;
    }
  }

  if (rejected && stored !== rejected) {
    // Other processes keep rotating the session: it's still valid, so keep
    // it rather than delete a login we never tried.
    throw new SessionRenewedError();
  }
  // Remove the rejected session, unless another process replaced it meanwhile.
  if (
    stored &&
    !(await authStore.setCredentials(baseUrl, null, { expect: stored }))
  ) {
    if (authStore.getCredentials(baseUrl)?.clientId === stored.clientId) {
      throw new SessionRenewedError();
    }
    throw new LoginChangedError();
  }
  if (!canPromptLogin()) throw new NotLoggedInError();

  const credentials = await signIn(baseUrl, apiUrl);
  await authStore.setCredentials(baseUrl, credentials);
  return credentials.accessToken;
}

export function clientVersionHeaders(): Record<string, string> {
  return {
    [CLIENT_VERSION_HEADER_NAME]: CLIENT_VERSION_HEADER_VALUE(
      configStore.getClientVersion() ?? "unknown",
    ),
  };
}

/**
 * Fetch with the CLI's credentials. On a 401 with personal credentials the
 * token is refreshed (or the user signs in again) and the request is retried once.
 */
export async function authFetch(
  input: string | URL,
  init: RequestInit = {},
): Promise<Response> {
  const send = (token: string) =>
    fetch(input, {
      ...init,
      headers: {
        ...(init.headers as Record<string, string> | undefined),
        ...clientVersionHeaders(),
        Authorization: `Bearer ${token}`,
      },
    }).catch((error: unknown) => {
      const message = error instanceof Error ? error.message : "unknown";
      throw new Error(`Failed to connect to "${input}". Error: ${message}`);
    });

  const response = await send(await getAccessToken());
  if (response.status !== 401) return response;

  if (authStore.isUsingApiKey()) {
    throw new Error(`The provided API key is not valid for "${input}".`);
  }
  return send(await getAccessToken({ forceRefresh: true }));
}

/**
 * Call a Reflag API endpoint that the management SDK doesn't cover
 * (organization discovery, multivariate variant values) and parse the JSON body.
 */
export async function authRequest<T = Record<string, unknown>>(
  url: string,
  options?: RequestInit & {
    params?: Record<string, ParamType | ParamType[] | null | undefined>;
  },
): Promise<T> {
  const { apiUrl } = configStore.getConfig();
  const { params, ...init } = options ?? {};
  const resolvedUrl = new URL(`${apiUrl}/${url.replace(/^\//, "")}`);

  for (const [key, value] of Object.entries(params ?? {})) {
    if (value === null || value === undefined) continue;
    for (const v of Array.isArray(value) ? value : [value]) {
      resolvedUrl.searchParams.append(key, String(v));
    }
  }

  const response = await authFetch(resolvedUrl, init);

  if (!response.ok) {
    let data: ConstructorParameters<typeof ResponseError>[0] = {};
    try {
      data = await response.json();
    } catch {
      data = { error: { message: `Request failed with ${response.status}` } };
    }
    throw new ResponseError(data);
  }

  return response.json() as Promise<T>;
}
