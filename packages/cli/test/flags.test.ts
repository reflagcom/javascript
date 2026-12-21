import { beforeEach, describe, expect, it, vi } from "vitest";

import { getApi } from "../services/api.js";
import {
  createFlag,
  getFlag,
  listFlags,
  listFlagValues,
  updateFlag,
} from "../services/flags.js";
import { authRequest } from "../utils/auth.js";
import { genTypes } from "../utils/gen.js";

vi.mock("../utils/auth.js", () => ({ authRequest: vi.fn() }));
vi.mock("../services/api.js", () => ({ getApi: vi.fn() }));
const request = vi.mocked(authRequest);
const api = {
  listFlags: vi.fn(),
  createFlag: vi.fn(),
  updateFlag: vi.fn(),
};
vi.mocked(getApi).mockReturnValue(api as never);
const enabled = {
  id: "enabled-id",
  key: "enabled",
  name: "Enabled",
  flagType: "boolean",
};
const settings = {
  id: "settings-id",
  key: "settings",
  name: "Settings",
  flagType: "multivariate",
};
function list(data: unknown[] = [enabled, settings]) {
  return {
    data,
    totalCount: data.length,
    pageIndex: 0,
    pageSize: data.length,
    sortBy: "key",
    sortOrder: "asc",
  };
}
function version(
  variants: Record<string, unknown>,
  environmentId = "production",
  currentVersion = true,
) {
  return { environment: { id: environmentId }, currentVersion, variants };
}
function targeting(...versions: ReturnType<typeof version>[]) {
  return { flagId: settings.id, flagType: settings.flagType, versions };
}

beforeEach(() => {
  request.mockReset();
  for (const fn of Object.values(api)) fn.mockReset();
});

describe("v2 flag services", () => {
  it("lists both Boolean and multivariate flags through the management SDK, sorted by key", async () => {
    api.listFlags.mockResolvedValueOnce(list([settings, enabled]));
    expect(await listFlags("app")).toEqual([enabled, settings]);
    expect(api.listFlags).toHaveBeenCalledWith({ appId: "app" });
  });

  it("finds a flag by key or ID", async () => {
    api.listFlags.mockResolvedValue(list());
    await expect(getFlag("app", "settings")).resolves.toEqual(settings);
    await expect(getFlag("app", "enabled-id")).resolves.toEqual(enabled);
    await expect(getFlag("app", "missing")).rejects.toThrow(
      "Flag 'missing' was not found",
    );
  });

  it("updates a flag by key and refuses empty updates", async () => {
    api.updateFlag.mockResolvedValueOnce({ flag: enabled });
    await expect(
      updateFlag("app", "enabled", {
        targeting: { envId: "production", mode: "everyone" },
      }),
    ).resolves.toEqual(enabled);
    expect(api.updateFlag).toHaveBeenCalledWith({
      appId: "app",
      flagKey: "enabled",
      targeting: { envId: "production", mode: "everyone" },
    });
    await expect(
      updateFlag("app", "enabled", { name: undefined }),
    ).rejects.toThrow("Nothing to update");
  });

  it("fetches current direct values only for multivariate flags in the selected environment", async () => {
    const values = {
      object: { model: "quality" },
      null: null,
      false: false,
      zero: 0,
      empty: "",
      array: [],
    };
    api.listFlags.mockResolvedValueOnce(list());
    request.mockResolvedValueOnce(targeting(version(values)));
    const result = await listFlagValues("app", ["production"]);
    expect(result).toEqual([
      { key: "enabled", flagType: "boolean" },
      {
        key: "settings",
        flagType: "multivariate",
        values: Object.values(values),
      },
    ]);
    expect(request).toHaveBeenCalledExactlyOnceWith(
      "/apps/app/flags/settings-id/targeting",
    );
  });

  it("infers one declaration from both production values, even under the same variant key", async () => {
    api.listFlags.mockResolvedValueOnce(list());
    request.mockResolvedValueOnce(
      targeting(
        version({ default: true }, "staging"),
        version({ default: "auto" }, "production-eu"),
        version({ default: 10 }),
      ),
    );
    const result = await listFlagValues("app", ["production-eu", "production"]);
    expect(result).toEqual([
      { key: "enabled", flagType: "boolean" },
      { key: "settings", flagType: "multivariate", values: [10, "auto"] },
    ]);
    expect(genTypes(result).match(/settings: .*;/g)).toEqual([
      "settings: number | string;",
    ]);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("preserves a missing current version as unknown multivariate data, not Boolean", async () => {
    api.listFlags.mockResolvedValueOnce(list([settings]));
    request.mockResolvedValueOnce(targeting());
    expect(await listFlagValues("app", ["production"])).toEqual([
      { key: "settings", flagType: "multivariate", values: [] },
    ]);
  });

  it.each([
    targeting(version({ old: 3 }, "production", false)),
    { ...targeting(version({ current: 3 })), flagId: "another-flag" },
    targeting(version({ current: 3 }), version({ other: 4 })),
  ])(
    "rejects unexpected flag/environment/version identities",
    async (response) => {
      api.listFlags.mockResolvedValueOnce(list([settings]));
      request.mockResolvedValueOnce(response);
      await expect(listFlagValues("app", ["production"])).rejects.toThrow(
        "Unexpected current-version response",
      );
    },
  );

  it("rejects incomplete lists rather than silently generating a partial registry", async () => {
    api.listFlags.mockResolvedValueOnce({ ...list(), totalCount: 3 });
    await expect(listFlagValues("app", ["production"])).rejects.toThrow(
      "incomplete flag list",
    );
    expect(request).not.toHaveBeenCalled();
  });

  it("propagates fetch failures without fabricating a Boolean schema", async () => {
    api.listFlags.mockResolvedValueOnce(list([settings]));
    request.mockRejectedValueOnce(new Error("Service unavailable"));
    await expect(
      listFlagValues("app", ["production", "production-eu"]),
    ).rejects.toThrow("Service unavailable");
  });

  it("rejects legacy remote-config variant wrappers", async () => {
    api.listFlags.mockResolvedValueOnce(list([settings]));
    request.mockResolvedValueOnce({
      flagId: "settings-id",
      flagType: "multivariate",
      versions: [
        {
          environment: { id: "production" },
          currentVersion: true,
          variants: [{ variant: { payload: { model: "quality" } } }],
        },
      ],
    });
    await expect(listFlagValues("app", ["production"])).rejects.toThrow();
  });

  it("creates Boolean flags through the management SDK", async () => {
    api.createFlag.mockResolvedValueOnce({ flag: enabled });
    expect(
      await createFlag("app", { key: "enabled", name: "Enabled" }),
    ).toEqual(enabled);
    expect(api.createFlag).toHaveBeenCalledWith({
      appId: "app",
      flagType: "boolean",
      key: "enabled",
      name: "Enabled",
    });
  });
});

describe("flags get --json", () => {
  it("doesn't print SDK keys", async () => {
    vi.resetModules();
    vi.doMock("../services/apps.js", async (importOriginal) => ({
      ...(await importOriginal<typeof import("../services/apps.js")>()),
      getApp: vi.fn().mockResolvedValue({
        id: "app",
        name: "App",
        org: { id: "org", name: "Org" },
        environments: [
          {
            id: "env-prod",
            name: "Production",
            isProduction: true,
            sdkAccess: { publishableKey: "pub", secretKey: "sec_SECRET" },
          },
        ],
      }),
    }));
    vi.doMock("../stores/config.js", () => ({
      configStore: {
        getConfig: (key?: string) => {
          const config = { appId: "app", baseUrl: "https://app.example.com" };
          return key ? config[key as keyof typeof config] : config;
        },
      },
    }));
    api.listFlags.mockResolvedValue(
      list([{ ...enabled, flagType: "multivariate" }]),
    );
    const output = await import("../utils/output.js");
    output.setJsonOutput(true);
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    try {
      const { getFlagAction } = await import("../commands/flags.js");
      await getFlagAction("enabled", {});
      const printed = log.mock.calls.map((call) => String(call[0])).join("\n");
      expect(JSON.parse(printed).environment).toEqual({
        id: "env-prod",
        name: "Production",
        isProduction: true,
      });
      expect(printed).not.toContain("sec_SECRET");
    } finally {
      output.setJsonOutput(false);
      log.mockRestore();
      vi.doUnmock("../services/apps.js");
      vi.doUnmock("../stores/config.js");
    }
  });
});
