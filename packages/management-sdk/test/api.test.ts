import { describe, expect, it, vi } from "vitest";

import { type UpdateFlagRequest, UpdateFlagRequestFromJSON } from "../src";
import { Api, createAppClient, ReflagApiError } from "../src/api";

it("sends stage and targeting in a single flag PATCH without requiring a version", async () => {
  const fetchApi = vi.fn<typeof fetch>(async () =>
    Response.json({
      flag: { id: "flag-1", key: "new-checkout", secret: false },
      flagStateVersions: { production: 42 },
    }),
  );
  const api = new Api({ basePath: "https://example.test", fetchApi });

  const result = await api.updateFlag({
    appId: "app-123",
    flagKey: "new-checkout",
    stageId: "st44aj9qbq681a",
    targeting: { envId: "production", mode: "everyone" },
  });

  expect(fetchApi).toHaveBeenCalledTimes(1);
  expect(fetchApi).toHaveBeenCalledWith(
    "https://example.test/apps/app-123/flags",
    expect.objectContaining({ method: "PATCH" }),
  );
  expect(JSON.parse(String(fetchApi.mock.calls[0]?.[1]?.body))).toEqual({
    flagKey: "new-checkout",
    stageId: "st44aj9qbq681a",
    targeting: { envId: "production", mode: "everyone" },
  });
  expect(result.flag.secret).toBe(false);
  expect(result.flagStateVersions.production).toBe(42);
});

it.each([true, false])(
  "sends and reads optInEnabled: %s without targeting",
  async (optInEnabled) => {
    const fetchApi = vi.fn<typeof fetch>(async () =>
      Response.json({
        flag: { id: "flag-1", optInEnabled, secret: false },
        flagStateVersions: {},
      }),
    );
    const api = createAppClient("app-123", { fetchApi });
    const update = { flagKey: "new-checkout", optInEnabled };
    const result = await api.updateFlag(update);

    expect(JSON.parse(String(fetchApi.mock.calls[0]?.[1]?.body))).toEqual(
      update,
    );
    expect(result.flag.optInEnabled).toBe(optInEnabled);
  },
);

it("preserves an explicit version zero and omits unchanged flag fields", async () => {
  const fetchApi = vi.fn<typeof fetch>(async () =>
    Response.json({ flag: { id: "flag-1" }, flagStateVersions: {} }),
  );
  const api = createAppClient("app-123", { fetchApi });
  const targeting = {
    envId: "production",
    mode: "none",
    expectedVersion: 0,
    changeDescription: "Pause rollout",
  } as const;
  await api.updateFlag({ flagId: "flag-1", targeting });
  expect(JSON.parse(String(fetchApi.mock.calls[0]?.[1]?.body))).toEqual({
    flagId: "flag-1",
    targeting,
  });
});

it("preserves selectors when spreading typed and deserialized updates", async () => {
  const fetchApi = vi.fn<typeof fetch>(async () =>
    Response.json({ flag: { id: "flag-1" }, flagStateVersions: {} }),
  );
  const api = new Api({ fetchApi });
  const changes: UpdateFlagRequest = { name: "Renamed" };
  const appId = "app-123";
  const flagId = "flag-1";
  await api.updateFlag({ ...changes, appId, flagId });
  await api.updateFlag({
    appId,
    flagId,
    ...UpdateFlagRequestFromJSON(changes),
  });

  expect(fetchApi).toHaveBeenCalledTimes(2);
  for (const [, init] of fetchApi.mock.calls) {
    expect(JSON.parse(String(init?.body))).toEqual({ flagId, name: "Renamed" });
  }
});

it("requires exactly one flag selector before sending a request", async () => {
  const fetchApi = vi.fn<typeof fetch>();
  const api = new Api({ fetchApi });
  const scoped = createAppClient("app-123", { fetchApi });
  await expect(
    // @ts-expect-error Missing flag selector.
    api.updateFlag({ appId: "app-123", name: "Renamed" }),
  ).rejects.toThrow("exactly one of flagId or flagKey");
  await expect(
    // @ts-expect-error An app-scoped client also rejects both identifiers.
    scoped.updateFlag({
      flagId: "flag-1",
      flagKey: "checkout",
      name: "Renamed",
    }),
  ).rejects.toThrow("exactly one of flagId or flagKey");
  expect(fetchApi).not.toHaveBeenCalled();
});

describe("Api error normalization", () => {
  it("maps JSON API errors to ReflagApiError", async () => {
    const fetchApi = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        new Response(
          JSON.stringify({
            error: {
              message: "Bad request payload",
              code: "INVALID_REQUEST",
            },
          }),
          {
            status: 400,
            headers: { "Content-Type": "application/json" },
          },
        ),
    );

    const api = new Api({
      basePath: "https://example.test",
      accessToken: "test-token",
      fetchApi,
    });

    const error = await api.listApps().catch((e) => e);
    expect(error).toBeInstanceOf(ReflagApiError);
    expect(error).toMatchObject({
      status: 400,
      message: "Bad request payload",
      code: "INVALID_REQUEST",
    });
    expect(error.details).toEqual({
      error: {
        message: "Bad request payload",
        code: "INVALID_REQUEST",
      },
    });
  });

  it("maps text errors to ReflagApiError with text details", async () => {
    const fetchApi = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        new Response("Service unavailable", {
          status: 503,
          headers: { "Content-Type": "text/plain" },
        }),
    );

    const api = new Api({
      basePath: "https://example.test",
      accessToken: "test-token",
      fetchApi,
    });

    const error = await api.listApps().catch((e) => e);
    expect(error).toBeInstanceOf(ReflagApiError);
    expect(error).toMatchObject({
      status: 503,
      message: "Request failed with 503: Service unavailable",
      code: undefined,
      details: "Service unavailable",
    });
  });

  it("handles invalid JSON error bodies safely", async () => {
    const fetchApi = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        new Response("{not-json", {
          status: 500,
          headers: { "Content-Type": "application/json" },
        }),
    );

    const api = new Api({
      basePath: "https://example.test",
      accessToken: "test-token",
      fetchApi,
    });

    const error = await api.listApps().catch((e) => e);
    expect(error).toBeInstanceOf(ReflagApiError);
    expect(error).toMatchObject({
      status: 500,
      message: "Request failed with 500",
      code: undefined,
      details: undefined,
    });
  });
});
