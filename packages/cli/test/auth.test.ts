import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  authStore,
  parseAuthFile,
  serializeAuthFile,
  type StoredCredentials,
} from "../stores/auth.js";
import {
  __test,
  OAuthError,
  refreshCredentials,
  revokeCredentials,
} from "../utils/oauth.js";

const store = new Map<string, StoredCredentials>();
/** What another process left in the auth file, if different from `store`. */
let onDisk: StoredCredentials | undefined;
let apiKey: string | undefined;
let configApiUrl = "https://app.example.com/api";

vi.mock("../stores/auth.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../stores/auth.js")>()),
  authStore: {
    getToken: (baseUrl: string) => ({
      token: apiKey ?? store.get(baseUrl)?.accessToken,
      isApiKey: !!apiKey,
    }),
    getCredentials: (baseUrl: string) => store.get(baseUrl),
    setCredentials: vi.fn(
      async (baseUrl: string, creds: StoredCredentials | null) => {
        if (creds) store.set(baseUrl, creds);
        else store.delete(baseUrl);
      },
    ),
    isUsingApiKey: () => !!apiKey,
    reload: async (baseUrl: string) => {
      if (onDisk) store.set(baseUrl, onDisk);
      return store.get(baseUrl);
    },
  },
}));

vi.mock("../stores/config.js", () => ({
  configStore: {
    getConfig: (key?: string) => {
      const config = {
        baseUrl: "https://app.example.com",
        apiUrl: configApiUrl,
      };
      return key ? config[key as keyof typeof config] : config;
    },
    getClientVersion: () => "9.9.9",
  },
}));

vi.mock("../utils/oauth.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../utils/oauth.js")>();
  return {
    ...actual,
    refreshCredentials: vi.fn(),
    loginWithBrowser: vi.fn(),
  };
});

const baseUrl = "https://app.example.com";
const now = Date.now();
const fresh: StoredCredentials = {
  accessToken: "fresh",
  expiresAt: now + 3_600_000,
  refreshToken: "refresh-1",
  clientId: "client",
  tokenEndpoint: "https://auth.example.com/oauth/token",
};
const expired: StoredCredentials = {
  ...fresh,
  accessToken: "old",
  expiresAt: now - 1,
};

const fetchMock = vi.fn();
let isTTY: boolean | undefined;

beforeEach(async () => {
  store.clear();
  onDisk = undefined;
  apiKey = undefined;
  configApiUrl = "https://app.example.com/api";
  vi.clearAllMocks();
  vi.stubGlobal("fetch", fetchMock);
  isTTY = process.stdin.isTTY;
  process.stdin.isTTY = false;
  vi.stubEnv("CI", "");
});

afterEach(() => {
  process.stdin.isTTY = isTTY as boolean;
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("auth file", () => {
  it("reads the legacy baseUrl|token format", () => {
    expect(
      parseAuthFile("https://a.example|tok1\nhttps://b.example|tok2\n"),
    ).toEqual(
      new Map([
        ["https://a.example", { accessToken: "tok1" }],
        ["https://b.example", { accessToken: "tok2" }],
      ]),
    );
  });

  it("round-trips refreshable credentials as JSON", () => {
    const credentials = new Map([[baseUrl, fresh]]);
    expect(parseAuthFile(serializeAuthFile(credentials))).toEqual(credentials);
  });

  it("treats an empty file as signed out", () => {
    expect(parseAuthFile("\n")).toEqual(new Map());
  });
});

describe("getAccessToken", () => {
  it("uses a stored token that is not about to expire", async () => {
    store.set(baseUrl, fresh);
    const { getAccessToken } = await import("../utils/auth.js");

    await expect(getAccessToken()).resolves.toBe("fresh");
    expect(refreshCredentials).not.toHaveBeenCalled();
  });

  it("refreshes an expired token without a browser sign-in and saves the result", async () => {
    store.set(baseUrl, expired);
    vi.mocked(refreshCredentials).mockResolvedValueOnce({
      ...fresh,
      accessToken: "renewed",
      refreshToken: "refresh-2",
    });
    const { getAccessToken } = await import("../utils/auth.js");
    const { loginWithBrowser } = await import("../utils/oauth.js");

    await expect(getAccessToken()).resolves.toBe("renewed");
    expect(store.get(baseUrl)?.refreshToken).toBe("refresh-2");
    expect(loginWithBrowser).not.toHaveBeenCalled();
  });

  it("shares one refresh between concurrent requests", async () => {
    store.set(baseUrl, expired);
    vi.mocked(refreshCredentials).mockResolvedValueOnce({
      ...fresh,
      accessToken: "renewed",
    });
    const { getAccessToken } = await import("../utils/auth.js");

    await expect(
      Promise.all([getAccessToken(), getAccessToken()]),
    ).resolves.toEqual(["renewed", "renewed"]);
    expect(refreshCredentials).toHaveBeenCalledTimes(1);
  });

  it("clears a rejected session and fails fast without a terminal", async () => {
    store.set(baseUrl, expired);
    vi.mocked(refreshCredentials).mockRejectedValueOnce(
      new OAuthError("expired", "invalid_grant"),
    );
    const { getAccessToken, NotLoggedInError } =
      await import("../utils/auth.js");

    await expect(getAccessToken()).rejects.toBeInstanceOf(NotLoggedInError);
    expect(store.has(baseUrl)).toBe(false);
  });

  it("keeps the session when the OAuth server reports a temporary error", async () => {
    store.set(baseUrl, expired);
    vi.mocked(refreshCredentials).mockRejectedValueOnce(
      new OAuthError("try later", "temporarily_unavailable"),
    );
    const { getAccessToken } = await import("../utils/auth.js");

    await expect(getAccessToken()).rejects.toThrow("try later");
    expect(store.get(baseUrl)).toEqual(expired);
  });

  it("uses a session another process renewed instead of clearing it", async () => {
    store.set(baseUrl, expired);
    onDisk = {
      ...fresh,
      accessToken: "from-other-process",
      refreshToken: "r2",
    };
    vi.mocked(refreshCredentials).mockRejectedValueOnce(
      new OAuthError("reused", "invalid_grant"),
    );
    const { getAccessToken } = await import("../utils/auth.js");

    await expect(getAccessToken()).resolves.toBe("from-other-process");
    expect(store.get(baseUrl)).toEqual(onDisk);
  });

  it("refreshes a rotated-in session whose access token is expiring", async () => {
    store.set(baseUrl, expired);
    onDisk = { ...expired, accessToken: "other-old", refreshToken: "r2" };
    vi.mocked(refreshCredentials)
      .mockRejectedValueOnce(new OAuthError("reused", "invalid_grant"))
      .mockResolvedValueOnce({ ...fresh, accessToken: "renewed" });
    const { getAccessToken } = await import("../utils/auth.js");

    await expect(getAccessToken()).resolves.toBe("renewed");
    expect(refreshCredentials).toHaveBeenLastCalledWith(onDisk);
    expect(store.get(baseUrl)?.accessToken).toBe("renewed");
  });

  it("keeps a session that was rotated twice while refreshing", async () => {
    store.set(baseUrl, expired);
    const second = { ...expired, accessToken: "b", refreshToken: "r2" };
    const third = { ...expired, accessToken: "c", refreshToken: "r3" };
    const rotateTo = (next: StoredCredentials) => async () => {
      onDisk = next;
      throw new OAuthError("reused", "invalid_grant");
    };
    vi.mocked(refreshCredentials)
      .mockImplementationOnce(rotateTo(second))
      .mockImplementationOnce(rotateTo(third));
    const { getAccessToken } = await import("../utils/auth.js");

    await expect(getAccessToken()).rejects.toThrow("Run it again");
    expect(store.get(baseUrl)).toEqual(third);
  });

  it("doesn't continue as a different login saved meanwhile", async () => {
    store.set(baseUrl, expired);
    onDisk = {
      ...fresh,
      accessToken: "someone-else",
      refreshToken: "r-other",
      clientId: "other",
    };
    vi.mocked(refreshCredentials).mockRejectedValueOnce(
      new OAuthError("reused", "invalid_grant"),
    );
    const { getAccessToken } = await import("../utils/auth.js");

    await expect(getAccessToken()).rejects.toThrow("logged in or out");
    expect(store.get(baseUrl)).toEqual(onDisk);
  });

  it("doesn't save a refresh over a login made meanwhile", async () => {
    store.set(baseUrl, expired);
    onDisk = { ...fresh, accessToken: "new-account", clientId: "other" };
    vi.mocked(refreshCredentials).mockResolvedValueOnce({
      ...fresh,
      accessToken: "old-account",
    });
    const { getAccessToken } = await import("../utils/auth.js");

    await expect(getAccessToken()).rejects.toThrow("logged in or out");
    expect(store.get(baseUrl)).toEqual(onDisk);
    expect(authStore.setCredentials).not.toHaveBeenCalled();
  });

  it("uses a non-refreshable token until it actually expires", async () => {
    const shortLived = { accessToken: "short", expiresAt: Date.now() + 30_000 };
    store.set(baseUrl, shortLived);
    const { getAccessToken } = await import("../utils/auth.js");

    await expect(getAccessToken()).resolves.toBe("short");
    await expect(getAccessToken()).resolves.toBe("short");
    expect(store.get(baseUrl)).toEqual(shortLived);
  });

  it("doesn't use or renew a login for a different API", async () => {
    store.set(baseUrl, { ...expired, apiUrl: "https://other.example.com/api" });
    const { getAccessToken } = await import("../utils/auth.js");

    await expect(getAccessToken()).rejects.toThrow("reflag login --force");
    expect(refreshCredentials).not.toHaveBeenCalled();
  });

  it("sends a 2.0 login only to its base URL's API", async () => {
    store.set(baseUrl, { accessToken: "legacy" });
    const { getAccessToken } = await import("../utils/auth.js");
    await expect(getAccessToken()).resolves.toBe("legacy");

    configApiUrl = "https://proxy.example.net/api";
    await expect(getAccessToken()).rejects.toThrow("reflag login --force");
  });

  it("keeps the session when the refresh fails for a transient reason", async () => {
    store.set(baseUrl, expired);
    vi.mocked(refreshCredentials).mockRejectedValueOnce(
      new Error("network down"),
    );
    const { getAccessToken } = await import("../utils/auth.js");

    await expect(getAccessToken()).rejects.toThrow("network down");
    expect(store.get(baseUrl)).toEqual(expired);
  });

  it("signs in through the browser in an interactive terminal", async () => {
    process.stdin.isTTY = true;
    const { getAccessToken } = await import("../utils/auth.js");
    const { loginWithBrowser } = await import("../utils/oauth.js");
    vi.mocked(loginWithBrowser).mockResolvedValueOnce(fresh);

    await expect(getAccessToken()).resolves.toBe("fresh");
    expect(store.get(baseUrl)).toEqual(fresh);
  });

  it("prefers an API key over stored credentials", async () => {
    store.set(baseUrl, expired);
    apiKey = "api-key";
    const { getAccessToken } = await import("../utils/auth.js");

    await expect(getAccessToken()).resolves.toBe("api-key");
    expect(refreshCredentials).not.toHaveBeenCalled();
  });
});

describe("authFetch", () => {
  it("refreshes and retries once after a 401", async () => {
    store.set(baseUrl, fresh);
    vi.mocked(refreshCredentials).mockResolvedValueOnce({
      ...fresh,
      accessToken: "renewed",
    });
    fetchMock
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(new Response("{}", { status: 200 }));
    const { authFetch } = await import("../utils/auth.js");

    const response = await authFetch("https://app.example.com/api/apps");

    expect(response.status).toBe(200);
    expect(
      fetchMock.mock.calls.map(([, init]) => init.headers.Authorization),
    ).toEqual(["Bearer fresh", "Bearer renewed"]);
    expect(fetchMock.mock.calls[0][1].headers["reflag-sdk-version"]).toBe(
      "cli/9.9.9",
    );
  });

  it("does not retry an invalid API key", async () => {
    apiKey = "bad-key";
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 401 }));
    const { authFetch } = await import("../utils/auth.js");

    await expect(authFetch("https://app.example.com/api/apps")).rejects.toThrow(
      "The provided API key is not valid",
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("OAuth token handling", () => {
  it("keeps the previous refresh token when the server doesn't rotate it", () => {
    expect(
      __test.toCredentials(
        { access_token: "a", expires_in: 60 },
        { clientId: "c", tokenEndpoint: "t" },
        "kept",
        1_000,
      ),
    ).toEqual({
      accessToken: "a",
      expiresAt: 61_000,
      refreshToken: "kept",
      clientId: "c",
      tokenEndpoint: "t",
      revocationEndpoint: undefined,
    });
  });

  it("sends a refresh_token grant to the stored token endpoint", async () => {
    const { refreshCredentials: realRefresh } =
      await vi.importActual<typeof import("../utils/oauth.js")>(
        "../utils/oauth.js",
      );
    fetchMock.mockResolvedValueOnce(
      Response.json({ access_token: "renewed", expires_in: 3600 }),
    );

    const result = await realRefresh(fresh);

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(fresh.tokenEndpoint);
    expect(Object.fromEntries(init.body)).toEqual({
      grant_type: "refresh_token",
      refresh_token: "refresh-1",
      client_id: "client",
    });
    expect(result).toMatchObject({
      accessToken: "renewed",
      refreshToken: "refresh-1",
    });
  });

  it("reports the OAuth error code when a refresh is rejected", async () => {
    const { refreshCredentials: realRefresh } =
      await vi.importActual<typeof import("../utils/oauth.js")>(
        "../utils/oauth.js",
      );
    fetchMock.mockResolvedValueOnce(
      Response.json({ error: "invalid_grant" }, { status: 400 }),
    );

    await expect(realRefresh(fresh)).rejects.toMatchObject({
      code: "invalid_grant",
    });
  });
});

describe("revokeCredentials", () => {
  const revocable: StoredCredentials = {
    ...fresh,
    revocationEndpoint: "https://auth.example.com/oauth/revoke",
  };

  it("confirms a revoked refresh token", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 200 }));
    await expect(revokeCredentials(revocable)).resolves.toBe(true);
  });

  it("reports when revocation fails or isn't possible", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 500 }));
    await expect(revokeCredentials(revocable)).resolves.toBe(false);
    fetchMock.mockRejectedValue(new Error("offline"));
    await expect(revokeCredentials(revocable)).resolves.toBe(false);
    await expect(revokeCredentials(fresh)).resolves.toBe(false);
  });

  it("has nothing to revoke without a refresh token", async () => {
    await expect(revokeCredentials({ accessToken: "a" })).resolves.toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("loginAction", () => {
  let errors: string[];

  beforeEach(() => {
    errors = [];
    vi.spyOn(console, "error").mockImplementation((...args) => {
      errors.push(args.join(" "));
    });
    vi.spyOn(process, "exit").mockImplementation((code) => {
      throw new Error(`exit ${code}`);
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const loginCases = [
    ["without a terminal", false, ""],
    ["in CI", true, "true"],
  ] as const;

  describe.each(loginCases)("%s", (_case, tty, ci) => {
    beforeEach(() => {
      process.stdin.isTTY = tty;
      vi.stubEnv("CI", ci);
    });

    it.each([
      ["login", {}, undefined],
      ["login --force", { force: true }, fresh],
      ["login --no-browser", { browser: false }, undefined],
    ] as const)(
      "%s fails before starting a sign-in",
      async (_, options, stored) => {
        if (stored) store.set(baseUrl, stored);
        const { loginAction } = await import("../commands/auth.js");
        const { loginWithBrowser } = await import("../utils/oauth.js");

        await expect(loginAction(options)).rejects.toThrow("exit 1");
        expect(loginWithBrowser).not.toHaveBeenCalled();
        expect(fetchMock).not.toHaveBeenCalled();
        expect(errors.join("\n")).toContain("needs an interactive terminal");
        expect(errors.join("\n")).toContain("REFLAG_API_KEY");
        expect(store.get(baseUrl)).toEqual(stored);
      },
    );

    it("still reports an existing login", async () => {
      store.set(baseUrl, fresh);
      const { loginAction } = await import("../commands/auth.js");
      const { loginWithBrowser } = await import("../utils/oauth.js");

      await expect(loginAction()).resolves.toBeUndefined();
      expect(loginWithBrowser).not.toHaveBeenCalled();
      expect(errors.join("\n")).toContain("Already logged in");
    });
  });

  it.each([
    ["login", {}],
    ["login --force", { force: true }],
  ] as const)(
    "%s signs in from an interactive terminal",
    async (_, options) => {
      process.stdin.isTTY = true;
      if ("force" in options) store.set(baseUrl, expired);
      const { loginAction } = await import("../commands/auth.js");
      const { loginWithBrowser } = await import("../utils/oauth.js");
      vi.mocked(loginWithBrowser).mockResolvedValueOnce(fresh);

      await expect(loginAction(options)).resolves.toBeUndefined();
      expect(loginWithBrowser).toHaveBeenCalledOnce();
      expect(store.get(baseUrl)).toEqual(fresh);
    },
  );
});
