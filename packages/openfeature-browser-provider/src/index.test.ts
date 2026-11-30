import { Client, OpenFeature } from "@openfeature/web-sdk";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ReflagClient } from "@reflag/browser-sdk";

import { defaultContextTranslator, ReflagBrowserSDKProvider } from ".";

vi.mock("@reflag/browser-sdk", () => {
  const actualModule = vi.importActual("@reflag/browser-sdk");

  return {
    __esModule: true,
    ...actualModule,
    ReflagClient: vi.fn(),
  };
});

const testFlagKey = "a-key";

const publishableKey = "your-publishable-key";

describe("ReflagBrowserSDKProvider", () => {
  let provider: ReflagBrowserSDKProvider;
  let ofClient: Client;
  const reflagClientMock = {
    getFlagResults: vi.fn(),
    getFlag: vi.fn(),
    setContext: vi.fn().mockResolvedValue(undefined),
    getContext: vi.fn().mockReturnValue({ user: { id: "user-1" } }),
    initialize: vi.fn().mockResolvedValue({}),
    track: vi.fn(),
    stop: vi.fn(),
  };

  const mockReflagClient = vi.mocked(ReflagClient);
  mockReflagClient.mockImplementation(
    class {
      constructor() {
        return reflagClientMock;
      }
    } as unknown as typeof ReflagClient,
  );

  beforeEach(async () => {
    await OpenFeature.clearProviders();

    provider = new ReflagBrowserSDKProvider({ publishableKey });
    OpenFeature.setProvider(provider);
    ofClient = OpenFeature.getClient();
  });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  const contextTranslatorFn = vi.fn();

  describe("lifecycle", () => {
    it("should call initialize function with correct arguments", async () => {
      await provider.initialize();
      expect(ReflagClient).toHaveBeenCalledTimes(1);
      expect(ReflagClient).toHaveBeenCalledWith({
        publishableKey,
      });
      expect(reflagClientMock.initialize).toHaveBeenCalledTimes(1);
    });

    it("should set the status to READY if initialization succeeds", async () => {
      reflagClientMock.initialize.mockReturnValue(Promise.resolve());
      await provider.initialize();
      expect(reflagClientMock.initialize).toHaveBeenCalledTimes(1);
      expect(provider.status).toBe("READY");
    });

    it("should call stop function when provider is closed", async () => {
      await OpenFeature.clearProviders();
      expect(reflagClientMock.stop).toHaveBeenCalledTimes(1);
    });

    it("onContextChange initializes the client if needed", async () => {
      const p = new ReflagBrowserSDKProvider({ publishableKey });
      expect(p["_client"]).toBeUndefined();
      expect(mockReflagClient).toHaveBeenCalledTimes(0);

      await p.onContextChange({}, {});
      expect(mockReflagClient).toHaveBeenCalledTimes(1);
      expect(p["_client"]).toBeDefined();
    });

    it("onContextChange updates the existing client's context", async () => {
      await provider.initialize();
      vi.clearAllMocks();

      await provider.onContextChange({}, { targetingKey: "user-2" });
      expect(mockReflagClient).not.toHaveBeenCalled();
      expect(reflagClientMock.setContext).toHaveBeenCalledWith(
        defaultContextTranslator({ targetingKey: "user-2" }),
      );
    });

    it("onContextChange drops bootstrapped data when the first user ID arrives", async () => {
      const bootstrappedState = {
        protocolVersion: 2 as const,
        context: {},
        flags: {},
      };
      const p = new ReflagBrowserSDKProvider({
        publishableKey,
        bootstrappedState,
      });
      await p.initialize();
      reflagClientMock.getContext.mockReturnValueOnce({});
      vi.clearAllMocks();

      await p.onContextChange({}, { targetingKey: "user-2" });
      expect(mockReflagClient).toHaveBeenCalledWith({
        publishableKey,
        ...defaultContextTranslator({ targetingKey: "user-2" }),
      });
    });

    it("onContextChange keeps context from the provider options", async () => {
      const p = new ReflagBrowserSDKProvider({
        publishableKey,
        other: { environment: "production" },
      });
      await p.initialize({ targetingKey: "user-1" });
      vi.clearAllMocks();

      await p.onContextChange({}, { targetingKey: "user-2" });
      expect(reflagClientMock.setContext).toHaveBeenCalledWith({
        other: { environment: "production" },
        ...defaultContextTranslator({ targetingKey: "user-2" }),
      });
    });

    it("onContextChange starts a new client when the first user ID arrives", async () => {
      await provider.initialize();
      reflagClientMock.getContext.mockReturnValueOnce({});
      vi.clearAllMocks();

      await provider.onContextChange({}, { targetingKey: "user-2" });
      expect(reflagClientMock.stop).toHaveBeenCalledTimes(1);
      expect(mockReflagClient).toHaveBeenCalledWith({
        publishableKey,
        ...defaultContextTranslator({ targetingKey: "user-2" }),
      });
      expect(reflagClientMock.setContext).not.toHaveBeenCalled();
      expect(provider.status).toBe("READY");
    });
  });

  describe("contextTranslator", () => {
    it("uses contextTranslatorFn if provided", async () => {
      const ofContext = {
        userId: "123",
        email: "ron@reflag.co",
        avatar: "https://reflag.com/avatar.png",
        groupId: "456",
        groupName: "reflag",
        groupAvatar: "https://reflag.com/group-avatar.png",
        groupPlan: "pro",
      };

      const reflagContext = {
        user: {
          id: "123",
          name: "John Doe",
          email: "john@acme.com",
          avatar: "https://acme.com/avatar.png",
        },
        company: {
          id: "456",
          name: "Acme, Inc.",
          plan: "pro",
          avatar: "https://acme.com/company-avatar.png",
        },
      };

      contextTranslatorFn.mockReturnValue(reflagContext);
      provider = new ReflagBrowserSDKProvider({
        publishableKey,
        contextTranslator: contextTranslatorFn,
      });

      await provider.initialize(ofContext);

      expect(contextTranslatorFn).toHaveBeenCalledWith(ofContext);
      expect(mockReflagClient).toHaveBeenCalledWith({
        publishableKey,
        ...reflagContext,
      });
    });

    it("defaultContextTranslator provides the correct context", async () => {
      expect(
        defaultContextTranslator({
          userId: 123,
          name: "John Doe",
          email: "ron@reflag.co",
          avatar: "https://reflag.com/avatar.png",
          companyId: "456",
          companyName: "Acme, Inc.",
          companyAvatar: "https://acme.com/company-avatar.png",
          companyPlan: "pro",
        }),
      ).toEqual({
        user: {
          id: "123",
          name: "John Doe",
          email: "ron@reflag.co",
          avatar: "https://reflag.com/avatar.png",
        },
        company: {
          id: "456",
          name: "Acme, Inc.",
          plan: "pro",
          avatar: "https://acme.com/company-avatar.png",
        },
      });
    });

    it("defaultContextTranslator uses targetingKey if provided", async () => {
      expect(
        defaultContextTranslator({
          targetingKey: "123",
        }),
      ).toMatchObject({
        user: {
          id: "123",
        },
        company: {
          id: undefined,
        },
      });
    });
  });

  describe("resolving flags", () => {
    beforeEach(async () => {
      await provider.initialize();
    });

    function mockFlag(value: unknown, variantKey?: string) {
      reflagClientMock.getFlagResults = vi.fn().mockReturnValue({
        [testFlagKey]: { value, variantKey, resolved: value !== undefined },
      });
      // Mirrors the SDK: the default is used when the flag has no value or a
      // different JSON type.
      reflagClientMock.getFlag = vi.fn((_key: string, def: unknown) => {
        const type = (v: unknown) =>
          v === null ? "null" : Array.isArray(v) ? "array" : typeof v;
        return value === undefined ||
          (def !== null && type(value) !== type(def))
          ? def
          : value;
      });
    }

    it("returns error if provider is not initialized", async () => {
      await OpenFeature.clearProviders();

      const val = ofClient.getBooleanDetails(testFlagKey, true);

      expect(val).toMatchObject({
        flagKey: testFlagKey,
        flagMetadata: {},
        reason: "ERROR",
        errorCode: "PROVIDER_NOT_READY",
        value: true,
      });
    });

    it("returns error if flag is not found", async () => {
      mockFlag(true, "on");
      const val = ofClient.getBooleanDetails("missing-key", true);

      expect(val).toMatchObject({
        flagKey: "missing-key",
        flagMetadata: {},
        reason: "ERROR",
        errorCode: "FLAG_NOT_FOUND",
        value: true,
      });
      expect(reflagClientMock.getFlag).not.toHaveBeenCalled();
    });

    it("reads the flag through getFlag so a check is recorded", async () => {
      mockFlag(true, "on");

      const val = ofClient.getBooleanDetails(testFlagKey, false);

      expect(val).toMatchObject({
        flagKey: testFlagKey,
        flagMetadata: {},
        reason: "TARGETING_MATCH",
        variant: "on",
        value: true,
      });
      expect(reflagClientMock.getFlag).toHaveBeenCalledWith(testFlagKey, false);
    });

    it("returns the default when the flag has no value", async () => {
      mockFlag(undefined);

      expect(ofClient.getStringDetails(testFlagKey, "default")).toMatchObject({
        reason: "DEFAULT",
        value: "default",
      });
    });

    it.each([
      ["boolean", true, () => ofClient.getBooleanDetails(testFlagKey, false)],
      [
        "string",
        "quick",
        () => ofClient.getStringDetails(testFlagKey, "default"),
      ],
      ["number", 15, () => ofClient.getNumberDetails(testFlagKey, 10)],
      [
        "object",
        { model: "quick" },
        () => ofClient.getObjectDetails(testFlagKey, { model: "default" }),
      ],
      ["array", [1, 2], () => ofClient.getObjectDetails(testFlagKey, [])],
    ])("resolves a %s value with its variant", (_type, value, read) => {
      mockFlag(value, "variant-1");

      expect(read()).toMatchObject({
        flagKey: testFlagKey,
        reason: "TARGETING_MATCH",
        variant: "variant-1",
        value,
      });
    });

    it.each([
      [
        "boolean read of a string",
        "quick",
        () => ofClient.getBooleanDetails(testFlagKey, true),
        true,
      ],
      [
        "string read of a boolean",
        true,
        () => ofClient.getStringDetails(testFlagKey, "default"),
        "default",
      ],
      [
        "number read of a string",
        "15",
        () => ofClient.getNumberDetails(testFlagKey, 10),
        10,
      ],
      [
        "object read of an array",
        [1],
        () => ofClient.getObjectDetails(testFlagKey, { a: 1 }),
        { a: 1 },
      ],
    ])("returns TYPE_MISMATCH for a %s", (_name, value, read, expected) => {
      mockFlag(value, "variant-1");

      expect(read()).toMatchObject({
        reason: "ERROR",
        errorCode: "TYPE_MISMATCH",
        value: expected,
      });
    });

    it("accepts any JSON value with a null object default", async () => {
      mockFlag({ a: 1 }, "variant-1");

      expect(ofClient.getObjectDetails(testFlagKey, null)).toMatchObject({
        reason: "TARGETING_MATCH",
        value: { a: 1 },
      });
    });
  });

  describe("track", () => {
    it("calls the client correctly for track calls", async () => {
      const testEvent = "testEvent";
      await provider.initialize();

      ofClient.track(testEvent, { key: "value" });
      expect(reflagClientMock.track).toHaveBeenCalled();
      expect(reflagClientMock.track).toHaveBeenCalledWith(testEvent, {
        key: "value",
      });
    });
  });
});
