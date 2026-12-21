import http from "node:http";

import { confirm } from "@inquirer/prompts";
import open from "open";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  describeTrust,
  isHeadlessSession,
  loginWithBrowser,
} from "../utils/oauth.js";

vi.mock("open", () => ({ default: vi.fn(() => Promise.resolve()) }));
vi.mock("@inquirer/prompts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@inquirer/prompts")>()),
  confirm: vi.fn(),
}));

const metadata = {
  issuer: "https://auth.example.com",
  authorization_endpoint: "https://auth.example.com/oauth/authorize",
  token_endpoint: "https://auth.example.com/oauth/token",
  registration_endpoint: "https://auth.example.com/oauth/register",
  revocation_endpoint: "https://auth.example.com/oauth/token/revoke",
};

const fetchMock = vi.fn();
/** Confirms signing in with the test authorization server. */
const trust = async () => true;
let printed: string[];

/** The authorize URL the CLI printed for the user. */
function authorizeUrl() {
  const match = printed.join("\n").match(/https:\/\/auth\.example\.com\S+/);
  if (!match) throw new Error("no authorize URL printed");
  // Strip ANSI color codes that chalk may add.
  // eslint-disable-next-line no-control-regex
  return new URL(match[0].replace(/\u001b\[\d+m/g, ""));
}

/** The address the browser lands on after signing in. */
function redirectAddress(params: Record<string, string> = {}) {
  const authorize = authorizeUrl();
  const redirect = new URL(authorize.searchParams.get("redirect_uri")!);
  redirect.searchParams.set("code", "auth-code");
  redirect.searchParams.set("state", authorize.searchParams.get("state")!);
  for (const [key, value] of Object.entries(params)) {
    redirect.searchParams.set(key, value);
  }
  return redirect.toString();
}

function mockServer(
  tokenResponse: Response = tokenOk(),
  served: Record<string, string> = metadata,
) {
  fetchMock.mockImplementation(async (url: string) => {
    if (url.endsWith("/.well-known/oauth-authorization-server")) {
      return Response.json(served);
    }
    if (url === served.registration_endpoint) {
      return Response.json({ client_id: "client-1" });
    }
    if (url === served.token_endpoint) return tokenResponse;
    throw new Error(`unexpected fetch ${url}`);
  });
}

function tokenOk() {
  return Response.json({
    access_token: "access",
    refresh_token: "refresh",
    expires_in: 3600,
  });
}

const tokenRequests = () =>
  fetchMock.mock.calls.filter(([url]) => url === metadata.token_endpoint);

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", fetchMock);
  printed = [];
  vi.spyOn(console, "error").mockImplementation((...args) => {
    printed.push(args.join(" "));
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("paste login", () => {
  it("completes the login from the pasted redirect address without opening a browser", async () => {
    mockServer();

    const credentials = await loginWithBrowser(
      "https://app",
      "https://app/api",
      {
        confirmServer: trust,
        paste: true,
        promptForRedirect: async () => redirectAddress(),
      },
    );

    expect(credentials).toMatchObject({
      accessToken: "access",
      refreshToken: "refresh",
      clientId: "client-1",
      tokenEndpoint: metadata.token_endpoint,
    });
    expect(open).not.toHaveBeenCalled();
    const [, init] = tokenRequests()[0];
    const body = Object.fromEntries(init.body);
    expect(body).toMatchObject({
      grant_type: "authorization_code",
      code: "auth-code",
      client_id: "client-1",
      redirect_uri: authorizeUrl().searchParams.get("redirect_uri"),
    });
    expect(body.code_verifier).toBeTruthy();
    // Following a redirect would send the code to an unconfirmed origin.
    expect(init.redirect).toBe("error");
    expect(printed.join("\n")).toContain("paste it below");
  });

  it("rejects a pasted address from another login attempt", async () => {
    mockServer();

    await expect(
      loginWithBrowser("https://app", "https://app/api", {
        confirmServer: trust,
        paste: true,
        promptForRedirect: async () => redirectAddress({ state: "other" }),
      }),
    ).rejects.toThrow("invalid state");
    expect(tokenRequests()).toHaveLength(0);
  });

  it("reports a denied sign-in", async () => {
    mockServer();

    await expect(
      loginWithBrowser("https://app", "https://app/api", {
        confirmServer: trust,
        paste: true,
        promptForRedirect: async () =>
          redirectAddress({
            error: "access_denied",
            error_description: "User denied access",
          }),
      }),
    ).rejects.toThrow("User denied access");
  });

  it("rejects pasted text that isn't a URL instead of waiting", async () => {
    mockServer();

    await expect(
      loginWithBrowser("https://app", "https://app/api", {
        confirmServer: trust,
        paste: true,
        promptForRedirect: async () => "not a url",
      }),
    ).rejects.toThrow("isn't a URL");
  });

  it("still accepts the automatic callback and cancels the prompt", async () => {
    mockServer();
    let promptSignal: AbortSignal | undefined;

    const login = loginWithBrowser("https://app", "https://app/api", {
      confirmServer: trust,
      paste: true,
      promptForRedirect: (signal) => {
        promptSignal = signal;
        return new Promise((_, reject) =>
          signal.addEventListener("abort", () =>
            reject(new Error("prompt aborted")),
          ),
        );
      },
    });

    await vi.waitFor(() => expect(promptSignal).toBeDefined());
    const status = await new Promise<number | undefined>((resolve, reject) => {
      http
        .get(redirectAddress(), (res) => resolve(res.statusCode))
        .on("error", reject);
    });

    await expect(login).resolves.toMatchObject({ accessToken: "access" });
    expect(status).toBe(302);
    expect(promptSignal!.aborted).toBe(true);
    expect(tokenRequests()).toHaveLength(1);
  });

  it("fails the login when the prompt is cancelled", async () => {
    mockServer();

    await expect(
      loginWithBrowser("https://app", "https://app/api", {
        confirmServer: trust,
        paste: true,
        promptForRedirect: async () => {
          throw new Error("User force closed the prompt");
        },
      }),
    ).rejects.toThrow("force closed");
  });

  it("turns Ctrl+C into a failed login, not a quiet exit", async () => {
    mockServer();
    const { ExitPromptError } = await import("@inquirer/core");

    const login = loginWithBrowser("https://app", "https://app/api", {
      confirmServer: trust,
      paste: true,
      promptForRedirect: async () => {
        throw new ExitPromptError("User force closed the prompt");
      },
    });
    await expect(login).rejects.toThrow("login cancelled");
    await expect(login).rejects.not.toBeInstanceOf(ExitPromptError);
  });

  it("stores the API URL with the session", async () => {
    mockServer();
    const login = loginWithBrowser("https://app", "https://app/api", {
      confirmServer: trust,
      paste: true,
      promptForRedirect: async () => redirectAddress(),
    });
    await expect(login).resolves.toMatchObject({ apiUrl: "https://app/api" });
  });
});

describe("browser login", () => {
  it("opens the browser and doesn't prompt", async () => {
    mockServer();
    const promptForRedirect = vi.fn();

    const login = loginWithBrowser("https://app", "https://app/api", {
      confirmServer: trust,
      promptForRedirect,
    });
    await vi.waitFor(() => expect(open).toHaveBeenCalled());
    await new Promise<void>((resolve, reject) => {
      http.get(redirectAddress(), () => resolve()).on("error", reject);
    });

    await expect(login).resolves.toMatchObject({ accessToken: "access" });
    expect(promptForRedirect).not.toHaveBeenCalled();
  });

  it("includes the server's reason when client registration fails", async () => {
    fetchMock.mockImplementation(async (url: string) =>
      url === metadata.registration_endpoint
        ? Response.json(
            {
              error: "invalid_redirect_uri",
              error_description: "redirect_uris is required",
            },
            { status: 400 },
          )
        : Response.json(metadata),
    );

    await expect(
      loginWithBrowser("https://app", "https://app/api", {
        confirmServer: trust,
        paste: true,
      }),
    ).rejects.toThrow(
      "Could not register client with OAuth server: redirect_uris is required",
    );
  });
});

describe("authorization server trust", () => {
  const reflagMetadata = {
    issuer: "https://clerk.reflag.com",
    authorization_endpoint: "https://clerk.reflag.com/oauth/authorize",
    token_endpoint: "https://clerk.reflag.com/oauth/token",
    registration_endpoint: "https://clerk.reflag.com/oauth/register",
    revocation_endpoint: "https://clerk.reflag.com/oauth/token/revoke",
  };
  const registrations = () =>
    fetchMock.mock.calls.filter(([url]) => url.endsWith("/oauth/register"));

  /** The redirect address for a login whose authorize URL is on `host`. */
  function redirectFrom(host: string) {
    const match = printed.join("\n").match(new RegExp(`${host}\\S+`));
    if (!match) throw new Error("no authorize URL printed");
    // eslint-disable-next-line no-control-regex
    const authorize = new URL(match[0].replace(/\u001b\[\d+m/g, ""));
    const redirect = new URL(authorize.searchParams.get("redirect_uri")!);
    redirect.searchParams.set("code", "auth-code");
    redirect.searchParams.set("state", authorize.searchParams.get("state")!);
    return redirect.toString();
  }

  it("signs in with Reflag's own server without asking", async () => {
    mockServer(tokenOk(), reflagMetadata);
    const confirmServer = vi.fn();

    const credentials = await loginWithBrowser(
      "https://app.reflag.com",
      "https://app.reflag.com/api",
      {
        paste: true,
        confirmServer,
        promptForRedirect: async () =>
          redirectFrom("https://clerk\\.reflag\\.com"),
      },
    );

    expect(confirmServer).not.toHaveBeenCalled();
    expect(credentials).toMatchObject({
      issuer: "https://clerk.reflag.com",
      tokenEndpoint: reflagMetadata.token_endpoint,
    });
  });

  it("asks before signing in with another server and records it", async () => {
    mockServer();
    const confirmServer = vi.fn(async () => true);

    const credentials = await loginWithBrowser(
      "https://app",
      "https://app/api",
      {
        paste: true,
        confirmServer,
        promptForRedirect: async () => redirectAddress(),
      },
    );

    expect(confirmServer).toHaveBeenCalledWith(
      "https://auth.example.com",
      "https://app/api",
    );
    expect(credentials.issuer).toBe("https://auth.example.com");
  });

  it("asks when a non-default API advertises Reflag's server", async () => {
    mockServer(tokenOk(), reflagMetadata);
    const confirmServer = vi.fn(async () => false);

    await expect(
      loginWithBrowser("https://app", "https://app/api", {
        paste: true,
        confirmServer,
      }),
    ).rejects.toThrow("https://clerk.reflag.com was not trusted");
    expect(confirmServer).toHaveBeenCalled();
    expect(registrations()).toHaveLength(0);
  });

  it("asks the user to trust a custom API that advertises Reflag's server", async () => {
    mockServer(tokenOk(), reflagMetadata);
    vi.mocked(confirm).mockResolvedValueOnce(false);
    const isTTY = process.stdin.isTTY;
    process.stdin.isTTY = true;
    vi.stubEnv("CI", "");
    try {
      await expect(
        loginWithBrowser("https://app", "https://app/api", { paste: true }),
      ).rejects.toThrow("was not trusted");
    } finally {
      process.stdin.isTTY = isTTY;
      vi.unstubAllEnvs();
    }

    expect(vi.mocked(confirm).mock.calls[0][0]).toMatchObject({
      message: "Do you trust https://app with your Reflag login?",
      default: false,
    });
    const warning = printed.join("\n");
    expect(warning).toContain(
      "send your Reflag access token to the API at https://app",
    );
    expect(warning).not.toContain("clerk.reflag.com");
    expect(registrations()).toHaveLength(0);
  });

  it.each([
    [
      "https://clerk.reflag.com",
      "https://custom.example.com/api",
      "Do you trust https://custom.example.com with your Reflag login?",
    ],
    [
      "https://auth.example.com",
      "https://app.reflag.com/api",
      "Do you trust https://auth.example.com with your Reflag login?",
    ],
    [
      "https://auth.example.com",
      "https://custom.example.com/api",
      "Do you trust https://auth.example.com and https://custom.example.com with your Reflag login?",
    ],
    [
      "http://localhost:3100",
      "http://localhost:3100/api",
      "Do you trust http://localhost:3100 with your Reflag login?",
    ],
  ])("names what needs trust for %s and %s", (issuer, apiUrl, question) => {
    expect(describeTrust(issuer, apiUrl).question).toBe(question);
  });

  it("refuses another server without a terminal to confirm it", async () => {
    mockServer();
    const isTTY = process.stdin.isTTY;
    process.stdin.isTTY = false;
    try {
      await expect(
        loginWithBrowser("https://app", "https://app/api", { paste: true }),
      ).rejects.toThrow("needs your confirmation");
    } finally {
      process.stdin.isTTY = isTTY;
    }
    expect(registrations()).toHaveLength(0);
  });

  it("allows a local development server once confirmed", async () => {
    const local = "http://localhost:3100";
    mockServer(tokenOk(), {
      issuer: local,
      authorization_endpoint: `${local}/oauth/authorize`,
      token_endpoint: `${local}/oauth/token`,
      registration_endpoint: `${local}/oauth/register`,
    });
    const confirmServer = vi.fn(async () => true);

    const credentials = await loginWithBrowser(local, `${local}/api`, {
      paste: true,
      confirmServer,
      promptForRedirect: async () => redirectFrom("http://localhost:3100"),
    });

    expect(confirmServer).toHaveBeenCalledWith(local, `${local}/api`);
    expect(credentials).toMatchObject({ issuer: local, accessToken: "access" });
  });

  it.each([
    [
      "revocation endpoint",
      { revocation_endpoint: "https://evil.example.com/revoke" },
    ],
    ["token endpoint", { token_endpoint: "https://evil.example.com/token" }],
    [
      "authorization endpoint",
      { authorization_endpoint: "https://evil.example.com/authorize" },
    ],
    [
      "registration endpoint",
      { registration_endpoint: "https://evil.example.com/register" },
    ],
  ])(
    "refuses metadata with the %s off the issuer's origin",
    async (name, override) => {
      mockServer(tokenOk(), { ...metadata, ...override });
      const confirmServer = vi.fn(async () => true);

      await expect(
        loginWithBrowser("https://app", "https://app/api", {
          paste: true,
          confirmServer,
        }),
      ).rejects.toThrow(
        `${name} (https://evil.example.com) is not on its issuer`,
      );
      expect(confirmServer).not.toHaveBeenCalled();
      expect(registrations()).toHaveLength(0);
    },
  );

  it("refuses plain http except on this machine", async () => {
    const insecure = "http://auth.example.com";
    mockServer(tokenOk(), {
      issuer: insecure,
      authorization_endpoint: `${insecure}/oauth/authorize`,
      token_endpoint: `${insecure}/oauth/token`,
      registration_endpoint: `${insecure}/oauth/register`,
    });

    await expect(
      loginWithBrowser("https://app", "https://app/api", {
        paste: true,
        confirmServer: trust,
      }),
    ).rejects.toThrow("issuer (http://auth.example.com) must use https");
  });
});

describe("isHeadlessSession", () => {
  it.each([
    [{ SSH_CONNECTION: "1.2.3.4 22 5.6.7.8 22" }, "darwin", true],
    [{ SSH_TTY: "/dev/pts/0", DISPLAY: ":0" }, "linux", true],
    [{}, "linux", true],
    [{ DISPLAY: ":0" }, "linux", false],
    [{ WAYLAND_DISPLAY: "wayland-0" }, "linux", false],
    [{ WSL_DISTRO_NAME: "Ubuntu" }, "linux", false],
    [{}, "darwin", false],
    [{}, "win32", false],
  ] as const)("%o on %s → %s", (env, platform, expected) => {
    expect(isHeadlessSession(env, platform)).toBe(expected);
  });
});
