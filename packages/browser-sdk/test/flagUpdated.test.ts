import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import {
  type BootstrappedState,
  type FlagUpdatedEvent,
  ReflagClient,
} from "../src";
import { FlagsClient } from "../src/flag/flags";
import { flagsResult, selectedFlag } from "./mocks/handlers";

const clients: ReflagClient[] = [];
function create(flags?: BootstrappedState["flags"]) {
  const client = new ReflagClient({
    publishableKey: "test-key-flag-updated",
    user: { id: "alice" },
    bootstrappedState: flags && {
      protocolVersion: 2,
      flags,
      context: { user: { id: "alice" } },
      flagStateVersion: 1,
    },
    toolbar: false,
    feedback: { enableAutoFeedback: false },
  });
  clients.push(client);
  return client;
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
      const updated = vi.fn();
      const raw = vi.fn();
      const fetch = vi.spyOn(FlagsClient.prototype, "fetchFlags");
      const check = vi.spyOn(FlagsClient.prototype, "sendCheckEvent");
      client.on("flagUpdated", updated);
      client.on("flagsUpdated", raw);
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

  test("applies cached overrides before the initial bootstrap batch", async () => {
    localStorage.setItem(
      "__reflag_overrides_v2",
      JSON.stringify({ flagA: false, extra: null }),
    );
    const client = create(flagsResult);
    const updated = vi.fn();
    const raw = vi.fn();
    client.on("flagUpdated", updated);
    client.on("flagsUpdated", raw);
    await client.initialize();
    expect(
      updated.mock.calls.map(([{ key, flag }]) => [key, flag.value]),
    ).toEqual([
      ["flagA", false],
      ["flagB", flagsResult.flagB.value],
      ["extra", null],
    ]);
    expect(raw).toHaveBeenCalledOnce();
    expect(raw).toHaveBeenCalledWith(client.getFlagResults());
  });

  test("keeps metadata updates on flagsUpdated and its alias, not flagUpdated", () => {
    const client = create(flagsResult);
    const updated = vi.fn();
    const raw = vi.fn();
    const alias = vi.fn();
    client.on("flagUpdated", updated);
    client.on("flagsUpdated", raw);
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
    const updated = vi.fn();
    const raw = vi.fn();
    client.on("flagUpdated", updated);
    client.on("flagsUpdated", raw);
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

  test("resets the queue after an exception and respects unsubscribe and stop", async () => {
    const client = create({});
    const off = client.on("flagUpdated", () => {
      client.setFlagOverride("a", true);
      throw new Error("listener failed");
    });
    const updated = vi.fn();
    client.on("flagUpdated", updated);
    expect(() => client.updateFlags({ a: selectedFlag(false) })).toThrow(
      "listener failed",
    );
    off();
    client.setFlagOverride("a", undefined);
    await client.stop();
    client.updateFlags({});
    expect(updated.mock.calls).toEqual([
      [{ key: "a", flag: selectedFlag(false) }],
    ]);
  });
});
