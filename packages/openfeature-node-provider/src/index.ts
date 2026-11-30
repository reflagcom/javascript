import {
  ErrorCode,
  EvaluationContext,
  JsonValue,
  OpenFeatureEventEmitter,
  Paradigm,
  Provider,
  ResolutionDetails,
  ServerProviderStatus,
  StandardResolutionReasons,
  TrackingEventDetails,
} from "@openfeature/server-sdk";

import {
  ClientOptions,
  Context as ReflagContext,
  ReflagClient,
} from "@reflag/node-sdk";

function jsonType(value: JsonValue): string {
  return value === null
    ? "null"
    : Array.isArray(value)
      ? "array"
      : typeof value;
}

// A `null` default accepts any JSON value, as in the Reflag SDKs.
function isTypeMismatch(value: JsonValue, defaultValue: JsonValue) {
  return defaultValue !== null && jsonType(value) !== jsonType(defaultValue);
}

type ProviderOptions = ClientOptions & {
  contextTranslator?: (context: EvaluationContext) => ReflagContext;
};

export const defaultContextTranslator = (
  context: EvaluationContext,
): ReflagContext => {
  const user = {
    id: context.targetingKey ?? context["userId"]?.toString(),
    name: context["name"]?.toString(),
    email: context["email"]?.toString(),
    avatar: context["avatar"]?.toString(),
    country: context["country"]?.toString(),
  };

  const company = {
    id: context["companyId"]?.toString(),
    name: context["companyName"]?.toString(),
    avatar: context["companyAvatar"]?.toString(),
    plan: context["companyPlan"]?.toString(),
  };

  return {
    user,
    company,
  };
};

export class ReflagNodeProvider implements Provider {
  public readonly events = new OpenFeatureEventEmitter();

  private _client: ReflagClient;

  private contextTranslator: (context: EvaluationContext) => ReflagContext;

  public runsOn: Paradigm = "server";

  public status: ServerProviderStatus = ServerProviderStatus.NOT_READY;

  public metadata = {
    name: "reflag-node",
  };

  get client() {
    return this._client;
  }

  constructor({ contextTranslator, ...opts }: ProviderOptions) {
    this._client = new ReflagClient(opts);
    this.contextTranslator = contextTranslator ?? defaultContextTranslator;
  }

  public async initialize(): Promise<void> {
    await this._client.initialize();
    this.status = ServerProviderStatus.READY;
  }

  private resolveFlag<T extends JsonValue>(
    flagKey: string,
    defaultValue: T,
    evaluationContext: EvaluationContext,
  ): Promise<ResolutionDetails<T>> {
    if (this.status !== ServerProviderStatus.READY) {
      return Promise.resolve({
        value: defaultValue,
        reason: StandardResolutionReasons.ERROR,
        errorCode: ErrorCode.PROVIDER_NOT_READY,
        errorMessage: "Reflag client not initialized",
      });
    }

    const context = this.contextTranslator(evaluationContext);
    if (!context.user?.id) {
      return Promise.resolve({
        value: defaultValue,
        reason: StandardResolutionReasons.ERROR,
        errorCode: ErrorCode.INVALID_CONTEXT,
        errorMessage: "At least a user ID is required",
      });
    }

    const exists = this._client
      .getFlagDefinitions()
      .flags.some(({ key }) => key === flagKey);
    if (!exists) {
      return Promise.resolve({
        value: defaultValue,
        reason: StandardResolutionReasons.ERROR,
        errorCode: ErrorCode.FLAG_NOT_FOUND,
        errorMessage: `Flag ${flagKey} not found`,
      });
    }

    // Read the raw value without recording a check. getFlags() keeps a missing
    // value (undefined) apart from an explicit JSON null. Then read again with
    // the default so the SDK records one check for the value we return.
    const raw = (
      this._client.getFlags({ ...context, enableTracking: false }) as Record<
        string,
        JsonValue | undefined
      >
    )[flagKey];
    const value = this._client.getFlag(
      context,
      flagKey,
      defaultValue,
    ) as unknown as T;

    if (raw === undefined) {
      return Promise.resolve({
        value: defaultValue,
        reason: StandardResolutionReasons.DEFAULT,
      });
    }

    if (isTypeMismatch(raw, defaultValue)) {
      return Promise.resolve({
        value: defaultValue,
        reason: StandardResolutionReasons.ERROR,
        errorCode: ErrorCode.TYPE_MISMATCH,
        errorMessage: `Expected a value of type \`${jsonType(defaultValue)}\` but got \`${jsonType(raw)}\`.`,
      });
    }

    return Promise.resolve({
      value,
      reason: StandardResolutionReasons.TARGETING_MATCH,
    });
  }

  resolveBooleanEvaluation(
    flagKey: string,
    defaultValue: boolean,
    context: EvaluationContext,
  ): Promise<ResolutionDetails<boolean>> {
    return this.resolveFlag(flagKey, defaultValue, context);
  }

  resolveStringEvaluation(
    flagKey: string,
    defaultValue: string,
    context: EvaluationContext,
  ): Promise<ResolutionDetails<string>> {
    return this.resolveFlag(flagKey, defaultValue, context);
  }

  resolveNumberEvaluation(
    flagKey: string,
    defaultValue: number,
    context: EvaluationContext,
  ): Promise<ResolutionDetails<number>> {
    return this.resolveFlag(flagKey, defaultValue, context);
  }

  resolveObjectEvaluation<T extends JsonValue>(
    flagKey: string,
    defaultValue: T,
    context: EvaluationContext,
  ): Promise<ResolutionDetails<T>> {
    return this.resolveFlag(flagKey, defaultValue, context);
  }

  track(
    trackingEventName: string,
    context?: EvaluationContext,
    trackingEventDetails?: TrackingEventDetails,
  ): void {
    const translatedContext = context
      ? this.contextTranslator(context)
      : undefined;

    const userId = translatedContext?.user?.id;
    if (!userId) {
      this._client.logger?.warn("No user ID provided for tracking event");
      return;
    }

    void this._client.track(String(userId), trackingEventName, {
      attributes: trackingEventDetails,
      companyId: translatedContext?.company?.id?.toString(),
    });
  }

  public async onClose(): Promise<void> {
    await this._client.flush();
  }
}
