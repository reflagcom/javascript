import { ProviderStatus } from "@openfeature/server-sdk";
import { beforeEach, describe, expect, it, Mock, vi } from "vitest";

import { ReflagClient } from "@reflag/node-sdk";

import { defaultContextTranslator, ReflagNodeProvider } from "./index";

vi.mock("@reflag/node-sdk", () => {
  const actualModule = vi.importActual("@reflag/node-sdk");

  return {
    __esModule: true,
    ...actualModule,
    ReflagClient: vi.fn(),
  };
});

const reflagClientMock = {
  getFlag: vi.fn(),
  getFlags: vi.fn().mockReturnValue({}),
  getFlagDefinitions: vi.fn().mockReturnValue({ flags: [], segments: [] }),
  initialize: vi.fn().mockResolvedValue({}),
  flush: vi.fn(),
  track: vi.fn(),
};

const secretKey = "sec_fakeSecretKey______"; // must be 23 characters long

const context = {
  targetingKey: "abc",
  name: "John Doe",
  email: "john@acme.inc",
};

const reflagContext = {
  user: { id: "42" },
  company: { id: "99" },
};

const testFlagKey = "a-key";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("ReflagNodeProvider", () => {
  let provider: ReflagNodeProvider;

  const mockReflagClient = vi.mocked(ReflagClient);
  mockReflagClient.mockImplementation(
    class {
      constructor() {
        return reflagClientMock;
      }
    } as unknown as typeof ReflagClient,
  );

  let mockTranslatorFn: Mock;

  function mockFlag(value: unknown, flagKey = testFlagKey) {
    reflagClientMock.getFlagDefinitions = vi
      .fn()
      .mockReturnValue({ flags: [{ key: flagKey }], segments: [] });
    reflagClientMock.getFlags = vi.fn().mockReturnValue({ [flagKey]: value });
    // Mirrors the SDK: the default is used when the flag has no value or a
    // different JSON type. A null default accepts any value.
    reflagClientMock.getFlag = vi.fn(
      (_context: unknown, _key: string, def: unknown) => {
        const type = (v: unknown) =>
          v === null ? "null" : Array.isArray(v) ? "array" : typeof v;
        return value === undefined ||
          (def !== null && type(value) !== type(def))
          ? def
          : value;
      },
    );
  }

  beforeEach(async () => {
    mockTranslatorFn = vi.fn().mockReturnValue(reflagContext);

    provider = new ReflagNodeProvider({
      secretKey,
      contextTranslator: mockTranslatorFn,
    });

    await provider.initialize();
  });

  describe("contextTranslator", () => {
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

  describe("lifecycle", () => {
    it("calls the constructor of ReflagClient", () => {
      mockReflagClient.mockClear();

      provider = new ReflagNodeProvider({
        secretKey,
        contextTranslator: mockTranslatorFn,
      });

      expect(mockReflagClient).toHaveBeenCalledTimes(1);
      expect(mockReflagClient).toHaveBeenCalledWith({ secretKey });
    });

    it("should set the status to READY if initialization succeeds", async () => {
      provider = new ReflagNodeProvider({
        secretKey,
        contextTranslator: mockTranslatorFn,
      });

      await provider.initialize();

      expect(provider.status).toBe(ProviderStatus.READY);
    });

    it("should keep the status as READY after closing", async () => {
      provider = new ReflagNodeProvider({
        secretKey: "invalid",
        contextTranslator: mockTranslatorFn,
      });

      await provider.initialize();
      await provider.onClose();

      expect(provider.status).toBe(ProviderStatus.READY);
    });

    it("calls flush when provider is closed", async () => {
      await provider.onClose();
      expect(reflagClientMock.flush).toHaveBeenCalledTimes(1);
    });

    it("uses the contextTranslator function", async () => {
      mockFlag(true);

      await provider.resolveBooleanEvaluation(testFlagKey, false, context);

      expect(mockTranslatorFn).toHaveBeenCalledTimes(1);
      expect(mockTranslatorFn).toHaveBeenCalledWith(context);

      expect(reflagClientMock.getFlagDefinitions).toHaveBeenCalledTimes(1);
      expect(reflagClientMock.getFlag).toHaveBeenCalledWith(
        reflagContext,
        testFlagKey,
        false,
      );
    });
  });

  describe("resolving flags", () => {
    beforeEach(async () => {
      await provider.initialize();
    });

    it("returns error if provider is not initialized", async () => {
      provider = new ReflagNodeProvider({
        secretKey: "invalid",
        contextTranslator: mockTranslatorFn,
      });

      const val = await provider.resolveBooleanEvaluation(
        testFlagKey,
        true,
        context,
      );

      expect(val).toMatchObject({
        reason: "ERROR",
        errorCode: "PROVIDER_NOT_READY",
        value: true,
      });
    });

    it("returns error if flag is not found", async () => {
      mockFlag(true);
      const val = await provider.resolveBooleanEvaluation(
        "missing-key",
        true,
        context,
      );

      expect(val).toMatchObject({
        reason: "ERROR",
        errorCode: "FLAG_NOT_FOUND",
        value: true,
      });
      expect(reflagClientMock.getFlag).not.toHaveBeenCalled();
    });

    it("records exactly one check per evaluation", async () => {
      mockFlag(true);

      expect(
        await provider.resolveBooleanEvaluation(testFlagKey, false, context),
      ).toMatchObject({ reason: "TARGETING_MATCH", value: true });

      expect(reflagClientMock.getFlags).toHaveBeenCalledExactlyOnceWith({
        ...reflagContext,
        enableTracking: false,
      });
      expect(reflagClientMock.getFlag).toHaveBeenCalledExactlyOnceWith(
        reflagContext,
        testFlagKey,
        false,
      );
    });

    it("should return error when context is missing user ID", async () => {
      mockTranslatorFn.mockReturnValue({ user: {} });

      expect(
        await provider.resolveBooleanEvaluation(testFlagKey, true, context),
      ).toMatchObject({
        reason: "ERROR",
        errorCode: "INVALID_CONTEXT",
        value: true,
      });
    });

    it("returns the default when the flag has no value", async () => {
      mockFlag(undefined);

      expect(
        await provider.resolveStringEvaluation(testFlagKey, "default", context),
      ).toMatchObject({ reason: "DEFAULT", value: "default" });
    });

    it("returns the default when the flag has no value and the default is null", async () => {
      mockFlag(undefined);

      expect(
        await provider.resolveObjectEvaluation(testFlagKey, null, context),
      ).toMatchObject({ reason: "DEFAULT", value: null });
    });

    it.each([
      [
        "boolean",
        true,
        (p: ReflagNodeProvider) =>
          p.resolveBooleanEvaluation(testFlagKey, false, context),
      ],
      [
        "string",
        "quick",
        (p: ReflagNodeProvider) =>
          p.resolveStringEvaluation(testFlagKey, "default", context),
      ],
      [
        "number",
        15,
        (p: ReflagNodeProvider) =>
          p.resolveNumberEvaluation(testFlagKey, 10, context),
      ],
      [
        "object",
        { model: "quick" },
        (p: ReflagNodeProvider) =>
          p.resolveObjectEvaluation(testFlagKey, { model: "default" }, context),
      ],
      [
        "array",
        [1, 2],
        (p: ReflagNodeProvider) =>
          p.resolveObjectEvaluation(testFlagKey, [], context),
      ],
      [
        "JSON null",
        null,
        (p: ReflagNodeProvider) =>
          p.resolveObjectEvaluation(testFlagKey, null, context),
      ],
    ])("resolves a %s value", async (_type, value, read) => {
      mockFlag(value);

      expect(await read(provider)).toMatchObject({
        reason: "TARGETING_MATCH",
        value,
      });
    });

    it.each([
      [
        "boolean read of a string",
        "quick",
        (p: ReflagNodeProvider) =>
          p.resolveBooleanEvaluation(testFlagKey, true, context),
        true,
      ],
      [
        "string read of a boolean",
        true,
        (p: ReflagNodeProvider) =>
          p.resolveStringEvaluation(testFlagKey, "default", context),
        "default",
      ],
      [
        "number read of a string",
        "15",
        (p: ReflagNodeProvider) =>
          p.resolveNumberEvaluation(testFlagKey, 10, context),
        10,
      ],
      [
        "string read of JSON null",
        null,
        (p: ReflagNodeProvider) =>
          p.resolveStringEvaluation(testFlagKey, "default", context),
        "default",
      ],
      [
        "object read of an array",
        [1],
        (p: ReflagNodeProvider) =>
          p.resolveObjectEvaluation(testFlagKey, { a: 1 }, context),
        { a: 1 },
      ],
    ])(
      "returns TYPE_MISMATCH for a %s",
      async (_name, value, read, expected) => {
        mockFlag(value);

        expect(await read(provider)).toMatchObject({
          reason: "ERROR",
          errorCode: "TYPE_MISMATCH",
          value: expected,
        });
      },
    );

    it("accepts any JSON value with a null object default", async () => {
      mockFlag({ a: 1 });

      expect(
        await provider.resolveObjectEvaluation(testFlagKey, null, context),
      ).toMatchObject({ reason: "TARGETING_MATCH", value: { a: 1 } });
    });
  });

  describe("track", () => {
    it("should track", async () => {
      expect(mockTranslatorFn).toHaveBeenCalledTimes(0);
      provider.track("event", context, {
        action: "click",
      });

      expect(mockTranslatorFn).toHaveBeenCalledTimes(1);
      expect(mockTranslatorFn).toHaveBeenCalledWith(context);
      expect(reflagClientMock.track).toHaveBeenCalledTimes(1);
      expect(reflagClientMock.track).toHaveBeenCalledWith("42", "event", {
        attributes: { action: "click" },
        companyId: reflagContext.company.id,
      });
    });
  });
});
