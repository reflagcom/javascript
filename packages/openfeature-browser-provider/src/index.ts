import {
  ErrorCode,
  EvaluationContext,
  JsonValue,
  OpenFeatureEventEmitter,
  Provider,
  ProviderMetadata,
  ProviderStatus,
  ResolutionDetails,
  StandardResolutionReasons,
  TrackingEventDetails,
} from "@openfeature/web-sdk";

import { InitOptions, ReflagClient } from "@reflag/browser-sdk";

function jsonType(value: JsonValue): string {
  return value === null
    ? "null"
    : Array.isArray(value)
      ? "array"
      : typeof value;
}

// A `null` default accepts any JSON value, as in the Reflag SDKs.
function hasId(id: unknown) {
  return id !== undefined && id !== null && id !== "";
}

function isTypeMismatch(value: JsonValue, defaultValue: JsonValue) {
  return defaultValue !== null && jsonType(value) !== jsonType(defaultValue);
}

export type ContextTranslationFn = (
  context?: EvaluationContext,
) => Record<string, any>;

export function defaultContextTranslator(
  context?: EvaluationContext,
): Record<string, any> {
  if (!context) return {};
  return {
    user: {
      id: context.targetingKey ?? context["userId"]?.toString(),
      email: context["email"]?.toString(),
      name: context["name"]?.toString(),
      avatar: context["avatar"]?.toString(),
      country: context["country"]?.toString(),
    },
    company: {
      id: context["companyId"]?.toString(),
      name: context["companyName"]?.toString(),
      plan: context["companyPlan"]?.toString(),
      avatar: context["companyAvatar"]?.toString(),
    },
  };
}

export class ReflagBrowserSDKProvider implements Provider {
  readonly metadata: ProviderMetadata = {
    name: "reflag-browser-provider",
  };

  private _client?: ReflagClient;

  private readonly _clientOptions: InitOptions;
  private readonly _contextTranslator: ContextTranslationFn;

  public events = new OpenFeatureEventEmitter();

  private _status: ProviderStatus = ProviderStatus.NOT_READY;

  set status(status: ProviderStatus) {
    this._status = status;
  }

  get status() {
    return this._status;
  }

  get client() {
    return this._client;
  }

  constructor({
    contextTranslator,
    ...opts
  }: InitOptions & { contextTranslator?: ContextTranslationFn }) {
    this._clientOptions = opts;
    this._contextTranslator = contextTranslator || defaultContextTranslator;
  }

  async initialize(context?: EvaluationContext): Promise<void> {
    await this.startClient(this._clientOptions, context);
  }

  private async startClient(
    options: InitOptions,
    context?: EvaluationContext,
  ): Promise<void> {
    const client = new ReflagClient({
      ...options,
      ...this._contextTranslator(context),
    });

    try {
      await client.initialize();
      this.status = ProviderStatus.READY;
      this._client = client;
    } catch {
      this.status = ProviderStatus.ERROR;
    }
  }

  onClose(): Promise<void> {
    if (this._client) {
      return this._client?.stop();
    }
    return Promise.resolve();
  }

  async onContextChange(
    _oldContext: EvaluationContext,
    newContext: EvaluationContext,
  ): Promise<void> {
    // Match initialize(): context from the provider options, overridden by
    // the translated OpenFeature context.
    const { user, company, other, otherContext } = this._clientOptions;
    const context = {
      user,
      company,
      other,
      otherContext,
      ...this._contextTranslator(newContext),
    };
    const client = this._client;
    if (!client) {
      await this.initialize(newContext);
      return;
    }
    // The Browser SDK sets up automatic feedback only when the client starts
    // with a user, so start a new client when the first user ID arrives.
    if (!hasId(client.getContext().user?.id) && hasId(context.user?.id)) {
      this._client = undefined;
      await client.stop();
      // Bootstrapped data belongs to the anonymous context, and the SDK would
      // prefer its context and skip fetching, so start without it.
      const { bootstrappedState: _bootstrap, ...options } = this._clientOptions;
      await this.startClient(options, newContext);
      return;
    }
    await client.setContext(context);
  }

  private resolveFlag<T extends JsonValue>(
    flagKey: string,
    defaultValue: T,
  ): ResolutionDetails<T> {
    if (!this._client) {
      return {
        value: defaultValue,
        reason: StandardResolutionReasons.DEFAULT,
        errorCode: ErrorCode.PROVIDER_NOT_READY,
        errorMessage: "Reflag client not initialized",
      } satisfies ResolutionDetails<T>;
    }

    const result = this._client.getFlagResults()[flagKey];
    if (!result) {
      return {
        value: defaultValue,
        reason: StandardResolutionReasons.ERROR,
        errorCode: ErrorCode.FLAG_NOT_FOUND,
        errorMessage: `Flag ${flagKey} not found`,
      };
    }

    // Records a check. Returns the default if the flag has no value or a
    // different JSON type.
    const value = this._client.getFlag(flagKey, defaultValue) as unknown as T;

    if (result.value === undefined) {
      return { value: defaultValue, reason: StandardResolutionReasons.DEFAULT };
    }

    if (isTypeMismatch(result.value, defaultValue)) {
      return {
        value: defaultValue,
        reason: StandardResolutionReasons.ERROR,
        errorCode: ErrorCode.TYPE_MISMATCH,
        errorMessage: `Expected a value of type \`${jsonType(defaultValue)}\` but got \`${jsonType(result.value)}\`.`,
      };
    }

    return {
      value,
      variant: result.variantKey,
      reason: StandardResolutionReasons.TARGETING_MATCH,
    };
  }

  resolveBooleanEvaluation(flagKey: string, defaultValue: boolean) {
    return this.resolveFlag(flagKey, defaultValue);
  }

  resolveNumberEvaluation(flagKey: string, defaultValue: number) {
    return this.resolveFlag(flagKey, defaultValue);
  }

  resolveStringEvaluation(flagKey: string, defaultValue: string) {
    return this.resolveFlag(flagKey, defaultValue);
  }

  resolveObjectEvaluation<T extends JsonValue>(
    flagKey: string,
    defaultValue: T,
  ) {
    return this.resolveFlag(flagKey, defaultValue);
  }

  track(
    trackingEventName: string,
    _context?: EvaluationContext,
    trackingEventDetails?: TrackingEventDetails,
  ): void {
    if (!this._client) {
      this._clientOptions.logger?.error("client not initialized");
    }

    this._client
      ?.track(trackingEventName, trackingEventDetails)
      .catch((e: any) => {
        this._clientOptions.logger?.error("error tracking event", e);
      });
  }
}
