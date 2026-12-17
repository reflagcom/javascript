import { runInNewContext } from "node:vm";

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import {
  type BootstrappedState,
  type FlagUpdatedEvent,
  type InitOptions,
  ReflagClient,
  type StorageAdapter,
} from "../src";
import { type FlagsFetchResult, FlagsClient } from "../src/flag/flags";
import * as sse from "../src/sse";
import { deferred } from "./deferred";
import { flagsResult, selectedFlag } from "./mocks/handlers";

const overridesKey = "__reflag_overrides_v2";
const clients: ReflagClient[] = [];
function create(
  flags?: BootstrappedState["flags"],
  options?: Pick<
    InitOptions,
    "storage" | "enableLiveFlagUpdates" | "enableTracking"
  >,
) {
  const client = new ReflagClient({
    publishableKey: "test-key-flag-updated",
    user: { id: "alice" },
    bootstrappedState: flags && {
      protocolVersion: 2,
      flags,
      context: { user: { id: "alice" } },
      flagStateVersion: 1,
    },
    ...options,
    toolbar: false,
    feedback: { enableAutoFeedback: false },
  });
  clients.push(client);
  return client;
}

function watchUpdates(client: ReflagClient) {
  const updated = vi.fn<(event: FlagUpdatedEvent) => void>();
  const raw = vi.fn();
  client.on("flagUpdated", updated);
  client.on("flagsUpdated", raw);
  return { updated, raw };
}

beforeEach(() => localStorage.clear());
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(clients.splice(0).map((client) => client.stop()));
});

describe("flagUpdated", () => {
  test.each([false, true])(
    "publishes initial flags once without checks (bootstrap: %s)",
    async (bootstrap) => {
      const client = create(bootstrap ? flagsResult : undefined);
      const { updated, raw } = watchUpdates(client);
      const fetch = vi.spyOn(FlagsClient.prototype, "fetchFlags");
      const check = vi.spyOn(FlagsClient.prototype, "sendCheckEvent");
      expect(updated).not.toHaveBeenCalled();
      await client.initialize();
      const late = vi.fn();
      client.on("flagUpdated", late);
      await client.initialize();
      client.updateFlags(flagsResult);

      expect(updated.mock.calls).toEqual([
        [{ key: "flagA", flag: flagsResult.flagA }],
        [{ key: "flagB", flag: flagsResult.flagB }],
      ]);
      expect(late).not.toHaveBeenCalled();
      expect(fetch).toHaveBeenCalledTimes(bootstrap ? 0 : 1);
      expect(raw).toHaveBeenCalledTimes(bootstrap ? 0 : 1);
      expect(check).not.toHaveBeenCalled();
    },
  );

  test("an initializing listener cannot signal readiness with the previous user's flags", async () => {
    const client = create({ flagA: selectedFlag(false) });
    await client.initialize();
    vi.spyOn(client.logger, "error").mockImplementation(() => undefined);
    client.on("stateUpdated", (state) => {
      if (state === "initializing") throw new Error("listener failed");
    });
    const ready = vi.fn();
    client.on("stateUpdated", (state) => {
      if (state === "initialized") ready(client.getFlagResults());
    });
    await client.setContext({ user: { id: "bob" } });
    expect(ready).toHaveBeenCalledWith(flagsResult);
  });

  test("waits for the latest context requested by an initial value listener", async () => {
    const client = create({ flagA: selectedFlag(true) });
    const first = deferred<undefined>();
    const latest = deferred<FlagsFetchResult>();
    const fetch = vi
      .spyOn(FlagsClient.prototype, "fetchFlags")
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(latest.promise);
    let firstContext!: Promise<void>;
    client.on("flagUpdated", ({ flag }) => {
      if (flag?.value === true) {
        firstContext = client.setContext({ user: { id: "bob" } });
      }
    });
    const ready = vi.fn();
    const initializing = client.initialize().then(ready);
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce());
    expect(client.getState()).toBe("initializing");
    expect(ready).not.toHaveBeenCalled();
    const nextContext = client.setContext({ user: { id: "carol" } });
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    latest.resolve({
      success: true,
      flagStateVersion: 2,
      flags: { flagA: selectedFlag(false) },
    });
    await nextContext;
    await initializing;
    expect(client.getState()).toBe("initialized");
    expect(client.getContext().user?.id).toBe("carol");
    expect(client.getFlagResults().flagA.value).toBe(false);
    first.resolve(undefined);
    await firstContext;
    expect(ready).toHaveBeenCalledOnce();
  });

  test("explicit initialization after stop resumes live updates without replaying flags", async () => {
    const channel = vi.spyOn(sse, "openAblySSEChannel").mockReturnValue({
      close: () => undefined,
    } as ReturnType<typeof sse.openAblySSEChannel>);
    const client = create(
      { release: selectedFlag(false) },
      { enableLiveFlagUpdates: true, enableTracking: false },
    );
    await client.initialize();
    await client.stop();
    const { updated } = watchUpdates(client);
    await client.initialize();
    expect(client.getState()).toBe("initialized");
    expect(channel).toHaveBeenCalledTimes(2);
    expect(updated).not.toHaveBeenCalled();
    const release = selectedFlag(true);
    vi.spyOn(FlagsClient.prototype, "fetchFlags").mockResolvedValueOnce({
      success: true,
      flags: { release },
      flagStateVersion: 2,
    });
    channel.mock.calls[1][0].callback({
      name: "flags-updated",
      data: { flagStateVersion: 2 },
    });
    await vi.waitFor(() =>
      expect(updated).toHaveBeenCalledWith({ key: "release", flag: release }),
    );
  });

  test("reconciles live updates received while an initial listener switches context", async () => {
    const channel = vi
      .spyOn(sse, "openAblySSEChannel")
      .mockReturnValue({ close: () => undefined } as ReturnType<
        typeof sse.openAblySSEChannel
      >);
    const client = create(
      { flagA: selectedFlag(true) },
      { enableLiveFlagUpdates: true, enableTracking: false },
    );
    const fetch = deferred<FlagsFetchResult>();
    vi.spyOn(FlagsClient.prototype, "fetchFlags").mockReturnValueOnce(
      fetch.promise,
    );
    const refresh = vi
      .spyOn(FlagsClient.prototype, "refreshFlags")
      .mockResolvedValue(undefined);
    client.on("flagUpdated", ({ flag }) => {
      if (flag?.value === true) void client.setContext({ user: { id: "bob" } });
    });
    const initializing = client.initialize();
    await vi.waitFor(() => expect(channel).toHaveBeenCalled());
    channel.mock.calls
      .at(-1)![0]
      .callback({ name: "flags-updated", data: { flagStateVersion: 3 } });
    expect(refresh).not.toHaveBeenCalled();
    fetch.resolve({
      success: true,
      flagStateVersion: 2,
      flags: { flagA: selectedFlag(false) },
    });
    await initializing;
    expect(refresh).toHaveBeenCalledWith(3);
  });

  test("publishes flags fetched before initialization without a raw update", async () => {
    const client = create();
    await client.setContext({ user: { id: "bob" } });
    expect(client.getFlagResults()).toEqual(flagsResult);
    const { updated, raw } = watchUpdates(client);
    await client.initialize();
    expect(updated.mock.calls).toEqual([
      [{ key: "flagA", flag: flagsResult.flagA }],
      [{ key: "flagB", flag: flagsResult.flagB }],
    ]);
    expect(raw).not.toHaveBeenCalled();
  });

  test("includes an existing override in the initial batch before the raw event", async () => {
    const client = create();
    client.setFlagOverride("flagA", false);
    const events: unknown[] = [];
    client.on("flagUpdated", ({ key, flag }) =>
      events.push([key, flag?.value]),
    );
    client.on("flagsUpdated", () => events.push("raw"));
    await client.initialize();
    expect(events).toEqual([
      ["flagA", false],
      ["flagB", flagsResult.flagB.value],
      "raw",
    ]);
  });

  test("applies cached overrides before the initial bootstrap batch", async () => {
    localStorage.setItem(
      overridesKey,
      JSON.stringify({ flagA: false, extra: null }),
    );
    const client = create(flagsResult);
    const { updated, raw } = watchUpdates(client);
    await client.initialize();
    expect(
      updated.mock.calls.map(([{ key, flag }]) => [key, flag?.value]),
    ).toEqual([
      ["flagA", false],
      ["flagB", flagsResult.flagB.value],
      ["extra", null],
    ]);
    expect(raw).toHaveBeenCalledOnce();
    expect(raw).toHaveBeenCalledWith(client.getFlagResults());
  });

  test("merges overrides from an initializing listener without replaying them", async () => {
    localStorage.setItem(
      overridesKey,
      JSON.stringify({ flagB: "cached", extra: true }),
    );
    const client = create(flagsResult);
    const values: FlagUpdatedEvent[] = [];
    client.on("flagUpdated", (event) => values.push(event));
    client.on("stateUpdated", (state) => {
      if (state === "initializing") {
        client.setFlagOverride("flagA", false);
        client.setFlagOverride("extra", undefined);
      }
    });
    await client.initialize();
    expect(values.map(({ key, flag }) => [key, flag?.value])).toEqual([
      ["flagA", false],
      ["flagB", "cached"],
    ]);
    expect(JSON.parse(localStorage.getItem(overridesKey)!)).toEqual({
      flagA: false,
      flagB: "cached",
    });
  });

  test("a replacement bootstrap cannot publish a value masked by a pending override", async () => {
    const cache = deferred<string | null>();
    const client = create(
      {},
      {
        storage: {
          getItem: async () => cache.promise,
          setItem: async () => undefined,
        },
      },
    );
    const { updated, raw } = watchUpdates(client);
    const initializing = client.initialize();
    client.applyBootstrappedState({
      protocolVersion: 2,
      context: { user: { id: "alice" } },
      flagStateVersion: 2,
      flags: { release: selectedFlag(true), other: selectedFlag(true) },
    });
    expect(raw).toHaveBeenCalledOnce();
    expect(updated).not.toHaveBeenCalled();
    client.setFlagOverride("local", true);
    expect(updated).toHaveBeenCalledOnce();
    cache.resolve(JSON.stringify({ release: false }));
    await initializing;
    expect(
      updated.mock.calls.map(([{ key, flag }]) => [key, flag?.value]),
    ).toEqual([
      ["local", true],
      ["release", false],
      ["other", true],
    ]);
  });

  test("does not replay overrides applied while bootstrap storage is pending", async () => {
    const cache = deferred<string | null>();
    const setItem = vi.fn<StorageAdapter["setItem"]>(async () => undefined);
    const client = create(flagsResult, {
      storage: {
        getItem: async (key) => (key === overridesKey ? cache.promise : null),
        setItem,
      },
    });
    const values: FlagUpdatedEvent[] = [];
    client.on("flagUpdated", (event) => values.push(event));
    const initializing = client.initialize();
    client.setFlagOverride("flagA", false);
    expect(client.getFlagResults().flagA.value).toBe(false);
    client.setFlagOverride("extra", undefined);
    expect(setItem).not.toHaveBeenCalled();
    cache.resolve(
      JSON.stringify({ flagA: true, flagB: "cached", extra: true }),
    );
    await initializing;
    expect(setItem).toHaveBeenCalledOnce();
    const [storageKey, stored] = setItem.mock.calls[0];
    expect(storageKey).toBe(overridesKey);
    expect(JSON.parse(stored)).toEqual({ flagA: false, flagB: "cached" });
    expect(values.map(({ key, flag }) => [key, flag?.value])).toEqual([
      ["flagA", false],
      ["flagB", "cached"],
    ]);
    client.setFlagOverride("flagA", undefined);
    expect(values.at(-1)?.flag?.value).toBe(true);
  });

  test("retries denied browser storage before replacing saved overrides", async () => {
    localStorage.setItem(overridesKey, JSON.stringify({ flagB: "cached" }));
    const client = create(flagsResult);
    const read = vi
      .spyOn(Storage.prototype, "getItem")
      .mockImplementationOnce(() => {
        throw Object.assign(new Error("denied"), { name: "SecurityError" });
      });
    await client.initialize();
    expect(read).toHaveBeenCalledWith(overridesKey);
    read.mockRestore();
    client.setFlagOverride("flagA", false);
    await vi.waitFor(() =>
      expect(JSON.parse(localStorage.getItem(overridesKey)!)).toEqual({
        flagA: false,
        flagB: "cached",
      }),
    );
  });

  test("retains pending edits until saved overrides can be read", async () => {
    const stored = JSON.stringify({ flagB: "cached", extra: true });
    let unavailable = true;
    const setItem = vi.fn<StorageAdapter["setItem"]>(async () => undefined);
    const client = create(flagsResult, {
      storage: {
        getItem: async () => {
          if (unavailable) throw new Error("temporarily unavailable");
          return stored;
        },
        setItem,
      },
    });
    client.on("stateUpdated", (state) => {
      if (state !== "initializing") return;
      client.setFlagOverride("flagA", false);
      client.setFlagOverride("extra", undefined);
    });
    await client.initialize();
    expect(setItem).not.toHaveBeenCalled();
    expect(client.getFlagResults().flagA.value).toBe(false);
    unavailable = false;
    const updated = vi.fn();
    client.on("flagUpdated", updated);
    client.setFlagOverride("another", null);
    await vi.waitFor(() => expect(setItem).toHaveBeenCalledOnce());
    expect(JSON.parse(setItem.mock.calls[0][1])).toEqual({
      flagA: false,
      flagB: "cached",
      another: null,
    });
    expect(client.getFlagResults().flagB.value).toBe("cached");
    expect(updated.mock.calls.map(([event]) => event.key)).toEqual([
      "another",
      "flagB",
    ]);
  });

  test.each([true, false])(
    "serializes override writes made by initial listeners (first fails: %s)",
    async (failFirst) => {
      const firstWrite = deferred<void>();
      const writes: unknown[] = [];
      const client = create(flagsResult, {
        storage: {
          getItem: async () => JSON.stringify({ flagB: "cached" }),
          setItem: async (_key, value) => {
            writes.push(JSON.parse(value));
            if (writes.length === 1) {
              await firstWrite.promise;
              if (failFirst) throw new Error("write failed");
            }
          },
        },
      });
      client.on("stateUpdated", (state) => {
        if (state === "initializing") client.setFlagOverride("flagA", false);
      });
      client.on("flagUpdated", ({ key, flag }) => {
        if (key === "flagB" && flag?.value === "cached") {
          client.setFlagOverride("flagB", undefined);
          client.setFlagOverride("extra", true);
        }
      });
      await client.initialize();
      expect(writes).toEqual([{ flagA: false, flagB: "cached" }]);
      firstWrite.resolve();
      await vi.waitFor(() => expect(writes).toHaveLength(3));
      expect(writes.slice(1)).toEqual([
        { flagA: false },
        { flagA: false, extra: true },
      ]);
    },
  );

  test("keeps metadata updates on flagsUpdated and its alias, not flagUpdated", () => {
    const client = create(flagsResult);
    const { updated, raw } = watchUpdates(client);
    const alias = vi.fn();
    client.on("featuresUpdated", alias);
    client.updateFlags({
      flagA: {
        ...selectedFlag(true, "other", "new-source"),
        matchedRuleId: "new-rule",
        errors: [{ code: "other", message: "diagnostic" }],
        optInEnabled: true,
        optIn: {
          name: "Try it",
          description: null,
          isOptedIn: true,
          userOptedIn: true,
          companyOptedIn: false,
        },
      },
      flagB: selectedFlag({ temperature: 0.5, model: "gpt-something" }),
    });
    expect(updated).not.toHaveBeenCalled();
    expect(raw).toHaveBeenCalledOnce();
    expect(raw).toHaveBeenCalledWith(client.getFlagResults());
    expect(alias).toHaveBeenCalledWith(client.getFlagResults());
  });

  test("compares nested JSON, including null, and isolates payloads from the client", () => {
    const client = create({ settings: selectedFlag({ items: [1, null] }) });
    const observed: FlagUpdatedEvent[] = [];
    client.on("flagUpdated", (event) => observed.push(event));
    const settings = selectedFlag({ items: [1, false] });
    client.updateFlags({ settings });
    expect(observed).toEqual([{ key: "settings", flag: settings }]);
    (observed[0].flag!.value as { items: number[] }).items[0] = 100;
    expect(client.getFlagResults().settings).toEqual(settings);
    client.updateFlags({ settings });
    expect(observed).toHaveLength(1);
    client.updateFlags({ settings: selectedFlag(null) });
    expect(observed[1].flag?.value).toBeNull();
  });

  test("compares JSON properties named constructor as ordinary data", () => {
    const settings = selectedFlag({ constructor: { enabled: true }, limit: 1 });
    const client = create({ settings });
    const { updated, raw } = watchUpdates(client);
    client.updateFlags({
      settings: selectedFlag({ limit: 1, constructor: { enabled: true } }),
    });
    expect(raw).not.toHaveBeenCalled();
    client.updateFlags({ settings: { ...settings, variantKey: "other" } });
    expect(raw).toHaveBeenCalledOnce();
    expect(updated).not.toHaveBeenCalled();
    const changed = selectedFlag({ constructor: { enabled: false }, limit: 1 });
    client.updateFlags({ settings: changed });
    expect(updated.mock.calls).toEqual([[{ key: "settings", flag: changed }]]);
  });

  test("distinguishes unresolved flags from removals, including inherited names", () => {
    const client = create({});
    const updates: FlagUpdatedEvent[] = [];
    client.on("flagUpdated", (event) => updates.push(event));
    const unresolved = { resolved: false, errors: [], ruleResults: [] };
    client.updateFlags({
      constructor: unresolved,
      toString: selectedFlag(false),
    });
    client.updateFlags({});
    expect(updates).toEqual([
      { key: "constructor", flag: unresolved },
      { key: "toString", flag: selectedFlag(false) },
      { key: "constructor", flag: undefined },
      { key: "toString", flag: undefined },
    ]);
  });

  test("only reports changes to the effective value across overrides and remote updates", () => {
    const client = create(flagsResult);
    const updated = vi.fn();
    client.on("flagUpdated", updated);
    client.setFlagOverride("flagA", true);
    client.updateFlags({ ...flagsResult, flagA: selectedFlag(false) });
    expect(updated).not.toHaveBeenCalled();
    client.setFlagOverride("flagA", undefined);
    client.setFlagOverride("flagA", null);
    client.setFlagOverride("flagA", null);
    expect(updated.mock.calls.map(([{ flag }]) => flag.value)).toEqual([
      false,
      null,
    ]);
  });

  test("silent updates establish a new baseline without notifying", () => {
    const client = create(flagsResult);
    const { updated, raw } = watchUpdates(client);
    client.updateFlags({ flagA: selectedFlag(false) }, false);
    expect(raw).not.toHaveBeenCalled();
    client.updateFlags({ flagA: selectedFlag(false, "other") });
    expect(raw).toHaveBeenCalledOnce();
    expect(updated).not.toHaveBeenCalled();
  });

  test.each([false, true])(
    "finishes a batch for all listeners before nested overrides (bootstrap: %s)",
    async (bootstrap) => {
      const flags = { first: selectedFlag(true), second: selectedFlag(false) };
      const client = create(bootstrap ? flags : {});
      client.on("flagUpdated", ({ key }) => {
        if (key === "first") client.setFlagOverride("second", true);
      });
      const updated = vi.fn();
      client.on("flagUpdated", updated);
      if (bootstrap) await client.initialize();
      else client.updateFlags(flags);
      expect(
        updated.mock.calls.map(([{ key, flag }]) => [key, flag.value]),
      ).toEqual([
        ["first", true],
        ["second", false],
        ["second", true],
      ]);
    },
  );

  test("delivers the original raw selection before an override set by a value listener", () => {
    const client = create({});
    const order: string[] = [];
    const original = selectedFlag(false, "off", "v1");
    client.on("flagUpdated", ({ flag }) => {
      order.push(`value:${flag?.value}`);
      if (flag?.value === false) client.setFlagOverride("flagA", true);
    });
    const raw = vi.fn();
    const alias = vi.fn();
    client.on("flagsUpdated", (flags) => {
      order.push(`raw:${flags.flagA.value}`);
      raw(flags);
    });
    client.on("featuresUpdated", alias);
    client.updateFlags({ flagA: original });
    expect(order).toEqual([
      "value:false",
      "raw:false",
      "value:true",
      "raw:true",
    ]);
    expect(raw.mock.calls).toEqual([
      [{ flagA: original }],
      [client.getFlagResults()],
    ]);
    expect(alias.mock.calls).toEqual(raw.mock.calls);
  });

  test("keeps nested metadata-only updates in order for every raw subscriber", () => {
    const client = create({});
    const first = selectedFlag(true, "first");
    const second = selectedFlag(true, "second");
    const values = vi.fn();
    const raw = vi.fn();
    client.on("flagUpdated", values);
    client.on("flagsUpdated", ({ flagA }) => {
      if (flagA.variantKey === "first") client.updateFlags({ flagA: second });
    });
    client.on("flagsUpdated", raw);
    client.updateFlags({ flagA: first });
    expect(raw.mock.calls).toEqual([[{ flagA: first }], [{ flagA: second }]]);
    expect(values).toHaveBeenCalledOnce();
  });

  test("delivers value changes before raw subscribers can change overrides", () => {
    const client = create({});
    const updated = vi.fn();
    client.on("flagUpdated", updated);
    client.on("flagsUpdated", () => client.setFlagOverride("flagA", true));
    client.updateFlags({ flagA: selectedFlag(false) });
    expect(updated.mock.calls.map(([{ flag }]) => flag.value)).toEqual([
      false,
      true,
    ]);
  });

  test.each([false, true])(
    "reports rejected listeners without blocking bootstrap (cross-realm: %s)",
    async (crossRealm) => {
      const client = create({ flagA: selectedFlag(true) });
      const log = vi
        .spyOn(client.logger, "error")
        .mockImplementation(() => undefined);
      const failure = new Error("async listener failed");
      const ListenerPromise: PromiseConstructor = crossRealm
        ? runInNewContext("Promise")
        : Promise;
      if (crossRealm) expect(ListenerPromise).not.toBe(Promise);
      client.on("flagUpdated", () => ListenerPromise.reject(failure));
      const updated = vi.fn();
      client.on("flagUpdated", updated);
      await client.initialize();
      expect(client.getState()).toBe("initialized");
      expect(updated).toHaveBeenCalledOnce();
      await vi.waitFor(() =>
        expect(log).toHaveBeenCalledWith(
          expect.stringContaining("flagUpdated"),
          failure,
        ),
      );
    },
  );

  test("listener errors do not interrupt initialization, later keys or queued batches", async () => {
    const client = create();
    const log = vi
      .spyOn(client.logger, "error")
      .mockImplementation(() => undefined);
    const failure = new Error("listener failed");
    const off = client.on("flagUpdated", ({ key, flag }) => {
      if (key === "flagA" && flag?.value === true) {
        client.setFlagOverride(key, false);
        throw failure;
      }
    });
    const updated = vi.fn();
    const raw = vi.fn();
    client.on("flagUpdated", updated);
    client.on("flagsUpdated", () => {
      throw failure;
    });
    client.on("featuresUpdated", raw);
    await client.initialize();
    expect(client.getState()).toBe("initialized");
    expect(updated.mock.calls.map(([event]) => event.key)).toEqual([
      "flagA",
      "flagB",
      "flagA",
    ]);
    expect(raw.mock.calls).toEqual([[flagsResult], [client.getFlagResults()]]);
    expect(log).toHaveBeenCalledWith(
      expect.stringContaining("flagUpdated"),
      failure,
    );
    expect(log).toHaveBeenCalledWith(
      expect.stringContaining("flagsUpdated"),
      failure,
    );
    off();
    client.setFlagOverride("flagA", undefined);
    expect(updated).toHaveBeenCalledTimes(4);
    await client.stop();
    client.updateFlags({});
    expect(updated).toHaveBeenCalledTimes(4);
    expect(raw).toHaveBeenCalledTimes(3);
  });
});
