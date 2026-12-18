import { authStore } from "../stores/auth.js";
import { configStore } from "../stores/config.js";
import {
  CLIENT_VERSION_HEADER_NAME,
  CLIENT_VERSION_HEADER_VALUE,
} from "./constants.js";
import { ResponseError } from "./errors.js";
import {
  canRefresh,
  isExpiring,
  loginWithBrowser,
  OAuthError,
  refreshCredentials,
} from "./oauth.js";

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

let pendingToken: Promise<string> | undefined;

/**
 * Return a usable access token for the configured base URL:
 * 1. an explicit API key,
 * 2. the stored access token while it is not about to expire,
 * 3. a token obtained with the stored refresh token,
 * 4. a fresh browser sign-in (interactive terminals only).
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

async function resolveAccessToken(forceRefresh: boolean): Promise<string> {
  const { baseUrl, apiUrl } = configStore.getConfig();
  const stored = authStore.getCredentials(baseUrl);

  if (stored && !forceRefresh && !isExpiring(stored)) {
    return stored.accessToken;
  }

  if (stored && canRefresh(stored)) {
    try {
      const refreshed = await refreshCredentials(stored);
      await authStore.setCredentials(baseUrl, refreshed);
      return refreshed.accessToken;
    } catch (error) {
      // A rejected refresh token means the session is over: sign in again.
      // Anything else (network, 5xx) should surface rather than prompt.
      if (!(error instanceof OAuthError && error.code)) throw error;
    }
  }

  if (stored) await authStore.setCredentials(baseUrl, null);
  if (!canPromptLogin()) throw new NotLoggedInError();

  const credentials = await loginWithBrowser(baseUrl, apiUrl);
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
