import { input, select } from "@inquirer/prompts";
import { beforeEach, expect, it, vi } from "vitest";

import { getApi } from "../services/api.js";
import { authStore } from "../stores/auth.js";
import { configStore } from "../stores/config.js";
import { authRequest } from "../utils/auth.js";

vi.mock("../utils/auth.js", () => ({ authRequest: vi.fn() }));
vi.mock("@inquirer/prompts", () => ({ input: vi.fn(), select: vi.fn() }));
vi.mock("../services/api.js", () => ({ getApi: vi.fn() }));
vi.mock("../stores/auth.js", () => ({
  authStore: { isUsingApiKey: vi.fn() },
}));
vi.mock("../stores/config.js", () => ({
  configStore: {
    getConfig: vi.fn(),
    getConfigPath: vi.fn(),
    setConfig: vi.fn(),
    saveConfigFile: vi.fn(),
  },
}));

const orgs = [
  {
    id: "org-1",
    name: "First",
    featureKeyFormat: "kebabCaseLower",
    apps: [app("app-1")],
  },
  {
    id: "org-2",
    name: "Second",
    featureKeyFormat: "camelCase",
    apps: [app("app-2"), app("app-3")],
  },
  {
    id: "org-3",
    name: "Third",
    featureKeyFormat: "kebabCaseLower",
    apps: [app("app-4")],
  },
];

function app(id: string) {
  return {
    id,
    name: "App",
    demo: false,
    environments: [
      { id: `${id}-prod`, name: "Production", isProduction: true },
    ],
  };
}

const request = vi.mocked(authRequest);
const api = { getApp: vi.fn(), listApps: vi.fn() };

/** What the management API's getApp returns for an app in `orgs`. */
function fullApp(id: string) {
  const org = orgs.find(({ apps }) => apps.some((a) => a.id === id));
  if (!org) {
    return Promise.reject(
      Object.assign(new Error("Not found"), { status: 404 }),
    );
  }
  const { featureKeyFormat, apps, ...orgHeader } = org;
  return Promise.resolve({
    ...apps.find((a) => a.id === id)!,
    org: orgHeader,
    flagKeyFormat: featureKeyFormat,
    stages: [],
    segments: [],
  });
}
const choose = vi.mocked(select);
let orgId: string | undefined;

beforeEach(() => {
  vi.resetModules();
  vi.resetAllMocks();
  orgId = undefined;
  vi.mocked(authStore.isUsingApiKey).mockReturnValue(false);
  vi.mocked(getApi).mockReturnValue(api as never);
  api.getApp.mockImplementation(({ appId }) => fullApp(appId));
  vi.mocked(configStore.getConfig).mockImplementation((key) =>
    key === "orgId" ? orgId : "https://example.com",
  );
  request.mockResolvedValue({ data: orgs });
});

it("discovers apps across memberships", async () => {
  const { listApps } = await import("../services/apps.js");

  expect(
    (await listApps()).map(({ name, id, org }) => [name, id, org.name]),
  ).toEqual([
    ["App", "app-1", "First"],
    ["App", "app-2", "Second"],
    ["App", "app-3", "Second"],
    ["App", "app-4", "Third"],
  ]);
  expect(request).toHaveBeenCalledExactlyOnceWith("/orgs");
});

it("resolves one app with a single getApp call instead of listing organizations", async () => {
  const { getApp } = await import("../services/apps.js");

  await expect(getApp("app-2")).resolves.toMatchObject({
    org: { id: "org-2" },
    flagKeyFormat: "camelCase",
    environments: [{ id: "app-2-prod" }],
  });
  await getApp("app-2");
  expect(api.getApp).toHaveBeenCalledExactlyOnceWith({ appId: "app-2" });
  expect(request).not.toHaveBeenCalled();
  await expect(getApp("missing")).rejects.toThrow(
    "App 'missing' was not found or is not accessible.",
  );
});

it("filters both app discovery and explicit app IDs to the selected org", async () => {
  orgId = "org-2";
  const { getApp, listApps } = await import("../services/apps.js");

  expect((await listApps()).map(({ id }) => id)).toEqual(["app-2", "app-3"]);
  await expect(getApp("app-1")).rejects.toThrow("in organization 'org-2'");
  await expect(getApp("app-2")).resolves.toMatchObject({ id: "app-2" });
});

it("lists only member organizations unless one is pinned", async () => {
  request.mockResolvedValue({
    data: [
      { ...orgs[0], userIsMember: true },
      { ...orgs[1], userIsMember: false },
    ],
  });
  const { listApps, listOrganizations } = await import("../services/apps.js");

  expect((await listApps()).map(({ id }) => id)).toEqual(["app-1"]);
  orgId = "org-2";
  expect((await listOrganizations()).map(({ id }) => id)).toEqual(["org-2"]);
});

it("rejects an unknown or inaccessible org without falling back", async () => {
  orgId = "unavailable-org";
  const { listApps } = await import("../services/apps.js");
  await expect(listApps()).rejects.toThrow(
    "Organization 'unavailable-org' was not found or is not accessible",
  );
  expect(request).toHaveBeenCalledExactlyOnceWith("/orgs");
});

it("lists only an API key's own app through the management API", async () => {
  vi.mocked(authStore.isUsingApiKey).mockReturnValue(true);
  api.listApps.mockResolvedValue({ data: [await fullApp("app-3")] });
  const { listApps } = await import("../services/apps.js");

  expect(
    (await listApps()).map(({ id, org }) => [id, org.id, org.featureKeyFormat]),
  ).toEqual([["app-3", "org-2", "camelCase"]]);
  orgId = "org-1";
  await expect(listApps()).rejects.toThrow(
    "Organization 'org-1' was not found or is not accessible",
  );
  expect(api.listApps).toHaveBeenCalledExactlyOnceWith();
  expect(request).not.toHaveBeenCalled();
});

function mockConfigCreation() {
  vi.mocked(configStore.saveConfigFile).mockImplementation(async () => {
    vi.mocked(configStore.getConfigPath).mockReturnValue("reflag.config.json");
  });
  vi.mocked(input).mockResolvedValue("gen/flags.d.ts");
}

it("prompts for an org and then shows only its apps during init", async () => {
  mockConfigCreation();
  choose
    .mockResolvedValueOnce(orgs[1])
    .mockResolvedValueOnce("app-3")
    .mockResolvedValueOnce("react");
  const { initAction } = await import("../commands/init.js");

  await initAction();

  expect(choose).toHaveBeenNthCalledWith(
    1,
    expect.objectContaining({
      message: "Select an organization",
      choices: orgs.map((org) => ({
        name: `${org.name} (${org.id})`,
        value: org,
      })),
    }),
  );
  expect(choose).toHaveBeenNthCalledWith(
    2,
    expect.objectContaining({
      message: "Select an app in Second",
      choices: [
        { name: "App (app-2)", value: "app-2" },
        { name: "App (app-3)", value: "app-3" },
      ],
    }),
  );
  expect(configStore.setConfig).toHaveBeenCalledWith({
    appId: "app-3",
    typesOutput: [{ path: "gen/flags.d.ts", format: "react" }],
  });
});

it.each([false, true])(
  "skips the org prompt in a one-org scope (pinned: %s)",
  async (pinned) => {
    mockConfigCreation();
    if (pinned) orgId = "org-2";
    else request.mockResolvedValue({ data: [orgs[1]] });
    choose.mockResolvedValueOnce("app-2").mockResolvedValueOnce("react");
    const { initAction } = await import("../commands/init.js");

    await initAction();

    expect(choose).toHaveBeenCalledTimes(2);
    expect(choose).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ message: "Select an app in Second" }),
    );
  },
);

it("accepts an explicit app ID at init without either picker", async () => {
  mockConfigCreation();
  choose.mockResolvedValueOnce("react");
  const { initAction } = await import("../commands/init.js");

  await initAction({ appId: "app-4" });

  expect(choose).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      message: "What is the output format?",
    }),
  );
  expect(configStore.setConfig).toHaveBeenCalledWith(
    expect.objectContaining({ appId: "app-4" }),
  );
});
