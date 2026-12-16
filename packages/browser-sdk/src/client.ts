import { deepEqual } from "fast-equals";

import { BulkEvent, BulkQueue } from "./bulkQueue";
import { API_BASE_URL, APP_BASE_URL, IS_SERVER, SDK_VERSION } from "./config";
import { copyContext, ReflagContext, ReflagDeprecatedContext } from "./context";
import { FEEDBACK_SUBMIT_ERROR } from "./feedback/constants";
import {
  AutoFeedback,
  Feedback,
  feedback,
  FeedbackOptions,
  readScoreResponse,
  RequestFeedbackData,
  RequestFeedbackOptions,
} from "./feedback/feedback";
import * as feedbackLib from "./feedback/ui";
import { isValidBootstrapSnapshot } from "./flag/bootstrap";
import {
  type BootstrappedState,
  CheckEvent,
  FlagsClient,
  OptInFlag,
  RawFlags,
} from "./flag/flags";
import { isValidFlagStateVersion } from "./flag/flagStateVersion";
import {
  copyJSON,
  FlagDefaultValue,
  FlagValue,
  FlagValueFromDefault,
  flagValueType,
  resolveFlagValue,
} from "./flag/values";
import { HookArgs, HooksManager, State } from "./hooksManager";
import { HttpClient } from "./httpClient";
import { Logger, loggerWithPrefix, quietConsoleLogger } from "./logger";
import {
  AblySSEChannel,
  EventSourceFactory,
  openAblySSEChannel,
  PubSubMessage,
} from "./sse";
import { StorageAdapter } from "./storage";
import { showToolbarToggle } from "./toolbar";
import { ToolbarPosition } from "./ui/types";
import { logResponseError } from "./utils/responseError";

const isMobile = typeof window !== "undefined" && window.innerWidth < 768;
const hasId = (id: unknown) => id !== undefined && id !== null && id !== "";
const isNode = typeof document === "undefined"; // deno supports "window" but not "document" according to https://remix.run/docs/en/main/guides/gotchas

function normalizeContext({
  otherContext,
  ...context
}: ReflagDeprecatedContext): ReflagContext {
  return copyContext({
    user: hasId(context.user?.id) ? context.user : undefined,
    company: hasId(context.company?.id) ? context.company : undefined,
    other: { ...otherContext, ...context.other },
  });
}

/**
 * (Internal) User context.
 *
 * @internal
 */
export type User = {
  /**
   * Identifier of the user.
   */
  userId: string;

  /**
   * User attributes.
   */
  attributes?: {
    /**
     * Name of the user.
     */
    name?: string;

    /**
     * Email of the user.
     */
    email?: string;

    /**
     * Avatar URL of the user.
     */
    avatar?: string;

    /**
     * Custom attributes of the user.
     */
    [key: string]: any;
  };

  /**
   * Custom context of the user.
   */
  context?: PayloadContext;
};

/**
 * (Internal) Company context.
 *
 * @internal
 */
export type Company = {
  /**
   * User identifier.
   */
  userId: string;

  /**
   * Company identifier.
   */
  companyId: string;

  /**
   * Company attributes.
   */
  attributes?: {
    /**
     * Name of the company.
     */
    name?: string;

    /**
     * Custom attributes of the company.
     */
    [key: string]: any;
  };

  context?: PayloadContext;
};

/**
 * Tracked event.
 */
export type TrackedEvent = {
  /**
   * Event name.
   */
  event: string;

  /**
   * User identifier.
   */
  userId: string;

  /**
   * Company identifier.
   */
  companyId?: string;

  /**
   * Event attributes.
   */
  attributes?: Record<string, any>;

  /**
   * Custom context of the event.
   */
  context?: PayloadContext;
};

/**
 * (Internal) Custom context of the event.
 *
 * @internal
 */
export type PayloadContext = {
  /**
   * Whether the company and user associated with the event are active.
   */
  active?: boolean;
};

/**
 * ReflagClient configuration.
 */
export interface Config {
  /**
   * Base URL of Reflag servers.
   */
  apiBaseUrl: string;

  /**
   * Base URL of the Reflag web app.
   */
  appBaseUrl: string;

  /**
   * Base URL used for pubsub SSE connections.
   * Defaults to `apiBaseUrl`.
   */
  sseBaseUrl: string;

  /**
   * Whether to enable tracking.
   */
  enableTracking: boolean;

  /**
   * Whether to enable offline mode.
   */
  offline: boolean;

  /**
   * Whether the client is bootstrapped.
   */
  bootstrapped: boolean;
}

/**
 * Toolbar options.
 */
export type ToolbarOptions =
  | boolean
  | {
      show?: boolean;
      position?: ToolbarPosition;
    };

/**
 * Flag definitions.
 */
export type FlagDefinitions = Readonly<Array<string>>;

export type { BootstrappedState } from "./flag/flags";

/**
 * ReflagClient initialization options.
 */
export type InitOptions = ReflagDeprecatedContext & {
  /**
   * Publishable key for authentication
   */
  publishableKey: string;

  /**
   * You can provide a logger to see the logs of the network calls.
   * This is undefined by default.
   * For debugging purposes you can just set the browser console to this property:
   * ```javascript
   * options.logger = window.console;
   * ```
   */
  logger?: Logger;

  /**
   * Base URL of Reflag servers. You can override this to use your mocked server.
   */
  apiBaseUrl?: string;

  /**
   * Base URL of the Reflag web app. Links open ín this app by default.
   */
  appBaseUrl?: string;

  /**
   * Whether to enable offline mode. Defaults to `false`.
   */
  offline?: boolean;

  /**
   * Timeout in milliseconds when fetching flags
   */
  timeoutMs?: number;

  /**
   * If set to true stale flags will be returned while refetching flags
   */
  staleWhileRevalidate?: boolean;

  /**
   * If set, flags will be cached between page loads for this duration
   */
  expireTimeMs?: number;

  /**
   * Stale flags will be returned if staleWhileRevalidate is true if no new flags can be fetched
   */
  staleTimeMs?: number;

  /**
   * When proxying requests, you may want to include credentials like cookies
   * so you can authorize the request in the proxy.
   * This option controls the `credentials` option of the fetch API.
   */
  credentials?: "include" | "same-origin" | "omit";

  /**
   * @deprecated SSE now uses the same origin as `apiBaseUrl` by default.
   * Override only if you need a separate pubsub host temporarily.
   */
  sseBaseUrl?: string;

  /**
   * AutoFeedback specific configuration
   */
  feedback?: FeedbackOptions;

  /**
   * Version of the SDK
   */
  sdkVersion?: string;

  /**
   * Whether to enable tracking. Defaults to `true`.
   */
  enableTracking?: boolean;

  /**
   * Whether to enable live flag updates.
   *
   * When enabled, the SDK opens a Server-Sent Events (SSE) connection and
   * refreshes flag definitions automatically whenever they change on the
   * server, without relying on context changes or manual refreshes.
   *
   * Defaults to `false` in the browser SDK.
   */
  enableLiveFlagUpdates?: boolean;

  /**
   * Optional factory used to create SSE connections.
   *
   * By default the SDK uses the global `EventSource` implementation available
   * in browsers. This option is intended for alternative runtimes where you
   * need to provide an EventSource-compatible transport manually. The React
   * Native wrapper already injects a transport automatically.
   */
  eventSourceFactory?: EventSourceFactory;

  /**
   * Toolbar configuration
   */
  toolbar?: ToolbarOptions;

  /**
   * Pre-fetched evaluated state used for the initial flag state.
   * The client fetches opt-in metadata on demand when opt-in flags are requested.
   */
  bootstrappedState?: BootstrappedState;

  /**
   * Optional storage adapter used for caching flags and overrides.
   * Useful for React Native (AsyncStorage).
   */
  storage?: StorageAdapter;

  /**
   * Queue settings for tracking updates sent to `/bulk`.
   * Applies to user/company updates, check events, and prompt events.
   * Events are buffered in memory and flushed in the background.
   */
  trackingQueue?: {
    /**
     * Delay in milliseconds before flushing queued events.
     * Lower values send sooner; slightly higher values batch better.
     * Defaults to 200ms.
     */
    flushDelayMs?: number;

    /**
     * Maximum number of queued events retained locally.
     * Oldest events are dropped when the cap is exceeded.
     * Defaults to 100.
     */
    maxSize?: number;

    /**
     * Deprecated: retries are no longer performed for bulk delivery.
     */
    retryBaseDelayMs?: number;

    /**
     * Deprecated: retries are no longer performed for bulk delivery.
     */
    retryMaxDelayMs?: number;
  };
};

const defaultConfig: Config = {
  apiBaseUrl: API_BASE_URL,
  appBaseUrl: APP_BASE_URL,
  sseBaseUrl: API_BASE_URL,
  enableTracking: true,
  offline: false,
  bootstrapped: false,
};

const CLIENT_NOT_INITIALIZED_EVALUATION_ERROR = {
  code: "CLIENT_NOT_INITIALIZED",
  field: "",
  message:
    "ReflagClient was not initialized before this flag was evaluated. Call initialize() before evaluating flags.",
} as const;

/**
 * Options for changing the current user or company's opt-in membership.
 */
export type SetOptInOptions = {
  /**
   * Whether the scoped subject has opted in.
   */
  optedIn: boolean;

  /**
   * Whether to update the current user or current company. Defaults to `user`.
   */
  scope?: "user" | "company";
};

function shouldShowToolbar(opts: InitOptions) {
  const toolbarOpts = opts.toolbar;
  if (typeof window === "undefined" || typeof window.location === "undefined") {
    return false;
  }
  if (typeof toolbarOpts === "boolean") return toolbarOpts;
  if (typeof toolbarOpts?.show === "boolean") return toolbarOpts.show;
  return window.location.hostname === "localhost";
}

/**
 * ReflagClient lets you interact with the Reflag API.
 */
export class ReflagClient {
  private state: State = "idle";
  private contextUpdate?: ReflagContext;
  private initialLoadComplete = false;
  private resumeInitialization?: () => void;
  private readonly publishableKey: string;
  private context: ReflagContext;
  private config: Config;
  private requestFeedbackOptions: Partial<RequestFeedbackOptions>;
  private readonly httpClient: HttpClient;

  private autoFeedback: AutoFeedback | undefined;
  private readonly feedbackOptions: FeedbackOptions | undefined;
  private autoFeedbackInit: Promise<void> | undefined;
  private readonly enableLiveFlagUpdates: boolean;
  private readonly eventSourceFactory: EventSourceFactory | undefined;
  private readonly credentials: RequestCredentials | undefined;
  private readonly sdkVersion: string;
  private pubSubChannel: AblySSEChannel | undefined;
  private pubSubInit: Promise<void> | undefined;
  private latestFlagStateVersionSeen: number | undefined;
  private readonly flagsClient: FlagsClient;
  private readonly bulkQueue: BulkQueue | undefined;
  private readonly handleBeforeUnload?: () => void;

  public readonly logger: Logger;

  private readonly hooks = new HooksManager();

  private toolbarToggleShown = false;

  /**
   * Create a new ReflagClient instance.
   */
  constructor(opts: InitOptions) {
    if ("bootstrappedFlags" in opts)
      throw new Error(
        "Use a protocol-v2 bootstrappedState; v1 bootstrap is incompatible",
      );
    if (
      opts.bootstrappedState &&
      !isValidBootstrapSnapshot(opts.bootstrappedState)
    )
      throw new Error(
        "Expected a protocol-v2 bootstrap snapshot; v1 bootstrap is incompatible",
      );
    this.publishableKey = opts.publishableKey;
    this.logger =
      opts?.logger ?? loggerWithPrefix(quietConsoleLogger, "[Reflag]");

    // Create the context object making sure to clone the user and company objects
    this.context = normalizeContext(
      opts?.bootstrappedState?.context ?? {
        user: opts?.user,
        company: opts?.company,
        otherContext: opts?.otherContext,
        other: opts?.other,
      },
    );

    const apiBaseUrl = opts?.apiBaseUrl ?? defaultConfig.apiBaseUrl;

    this.config = {
      apiBaseUrl,
      appBaseUrl: opts?.appBaseUrl ?? defaultConfig.appBaseUrl,
      sseBaseUrl: opts?.sseBaseUrl ?? apiBaseUrl,
      enableTracking: opts?.enableTracking ?? defaultConfig.enableTracking,
      offline: opts?.offline ?? defaultConfig.offline,
      bootstrapped: !!opts?.bootstrappedState,
    };

    const requestedEnableLiveFlagUpdates = opts?.enableLiveFlagUpdates ?? false;
    const hasBootstrappedFlagStateVersion = isValidFlagStateVersion(
      opts?.bootstrappedState?.flagStateVersion,
    );
    const bootstrappedWithoutFlagStateVersion =
      !!opts?.bootstrappedState && !hasBootstrappedFlagStateVersion;

    if (requestedEnableLiveFlagUpdates && bootstrappedWithoutFlagStateVersion) {
      this.logger.warn(
        "Live flag updates require `flagStateVersion` when bootstrapping flags. Disabling live flag updates for this client. Upgrade your server SDK (for example `@reflag/node-sdk`) so the bootstrap payload includes `flagStateVersion`, or set `enableLiveFlagUpdates` to `false` when using unversioned bootstrap data.",
      );
    }

    this.enableLiveFlagUpdates =
      requestedEnableLiveFlagUpdates && !bootstrappedWithoutFlagStateVersion;
    this.eventSourceFactory = opts?.eventSourceFactory;
    this.credentials = opts?.credentials;
    this.sdkVersion = opts?.sdkVersion ?? SDK_VERSION;

    this.requestFeedbackOptions = {
      position: opts?.feedback?.ui?.position,
      translations: opts?.feedback?.ui?.translations,
    };

    this.httpClient = new HttpClient(this.publishableKey, {
      baseUrl: this.config.apiBaseUrl,
      sdkVersion: this.sdkVersion,
      credentials: opts?.credentials,
    });
    if (!this.config.offline && this.config.enableTracking) {
      this.bulkQueue = new BulkQueue(
        (events) =>
          this.httpClient.post({
            path: "/bulk",
            body: events,
            keepalive: true,
          }),
        {
          flushDelayMs: opts.trackingQueue?.flushDelayMs,
          maxSize: opts.trackingQueue?.maxSize,
          logger: this.logger,
        },
      );
    }
    if (this.bulkQueue && !IS_SERVER) {
      this.handleBeforeUnload = () => {
        void this.bulkQueue?.flush();
      };
      window.addEventListener("beforeunload", this.handleBeforeUnload, {
        capture: true,
      });
    }

    const bulkQueue = this.bulkQueue;

    this.flagsClient = new FlagsClient(
      this.httpClient,
      this.context,
      this.logger,
      {
        bootstrappedState: opts.bootstrappedState
          ? {
              protocolVersion: 2,
              flags: opts.bootstrappedState.flags,
              flagStateVersion: opts.bootstrappedState.flagStateVersion,
            }
          : undefined,
        expireTimeMs: opts.expireTimeMs,
        staleTimeMs: opts.staleTimeMs,
        staleWhileRevalidate: opts.staleWhileRevalidate,
        timeoutMs: opts.timeoutMs,
        offline: this.config.offline,
        storage: opts.storage,
        onFlagUpdated: ({ key, flag }) => {
          if (this.hooks.hasListeners("flagUpdated")) {
            this.hooks.trigger(
              "flagUpdated",
              // All listeners share the envelope. Keep the routing key stable.
              Object.freeze({ key, flag: flag && copyJSON(flag) }),
              (error) =>
                this.logger.error("error in flagUpdated listener", error),
            );
          }
        },
        enqueueBulkEvent: bulkQueue
          ? (event) => bulkQueue.enqueue(event)
          : undefined,
      },
    );

    this.feedbackOptions = opts?.feedback;
    this.autoFeedback = this.createAutoFeedback();

    if (shouldShowToolbar(opts)) {
      const position =
        typeof opts.toolbar === "object" ? opts.toolbar.position : undefined;
      this.showToolbarToggle(position);
    }

    // Register hooks
    this.flagsClient.onUpdated((flags) => {
      if (this.hooks.hasListeners("flagsUpdated")) {
        this.hooks.trigger("flagsUpdated", copyJSON(flags), (error) =>
          this.logger.error("error in flagsUpdated listener", error),
        );
      }
    });
    this.flagsClient.onOptInFlagsLoadingUpdated((isLoading) => {
      this.hooks.trigger("optInFlagsLoadingUpdated", isLoading);
    });
  }

  /**
   * Initialize the Reflag SDK.
   *
   * Must be called before calling other SDK methods.
   */
  async initialize() {
    if (this.state === "initializing" || this.state === "initialized") {
      this.logger.warn(`"Reflag client already ${this.state}`);
      return;
    }
    const start = Date.now();
    const flagsReady = this.flagsClient.initialize(() =>
      this.setState("initializing"),
    );
    const wantsPubSub = this.wantsPubSub();
    const hasPubSubTransport = this.hasPubSubTransport();

    if (!this.config.offline && wantsPubSub && !hasPubSubTransport) {
      this.logger.debug(
        "skipping pubsub initialization because this runtime has no browser EventSource transport",
      );
    }

    await flagsReady;
    if (this.getState() === "stopped") return;

    // Open SSE after the initial flag load. The pubsub server replays the
    // latest flag-update message, including `flagStateVersion`, so
    // `reconcileFlagsWithLatestPubSubVersion()` below can catch up if an update
    // lands between the fetch and the SSE subscription.
    // Check again: automatic feedback may have started while flags loaded.
    if (!this.config.offline && this.wantsPubSub() && hasPubSubTransport) {
      // do not block on pubsub initialization
      this.logger.debug("initializing pubsub");
      this.pubSubInit = this.initializePubSub().catch((e) => {
        this.logger.error("error initializing pubsub", e);
      });
    }
    if (!this.config.bootstrapped) {
      if (this.context.user && this.config.enableTracking) {
        this.user().catch((e) => {
          this.logger.error("error sending user", e);
        });
      }

      if (this.context.company && this.config.enableTracking) {
        this.company().catch((e) => {
          this.logger.error("error sending company", e);
        });
      }
    }

    // A listener can switch contexts while the initial flags are published.
    // Wait for the latest context, not a superseded request that may be slow.
    while (this.contextUpdate) {
      await new Promise<void>((resolve) => {
        this.resumeInitialization = resolve;
      });
    }
    if (this.getState() === "stopped") return;
    this.initialLoadComplete = true;
    this.reconcileFlagsWithLatestPubSubVersion();
    this.logger.info(
      "Reflag initialized in " +
        Math.round(Date.now() - start) +
        "ms" +
        (this.config.offline ? " (offline mode)" : ""),
    );
    this.setState("initialized");
  }

  /**
   * Stop the SDK.
   * This will stop any automated feedback surveys.
   *
   **/
  async stop() {
    if (this.handleBeforeUnload && !IS_SERVER) {
      window.removeEventListener("beforeunload", this.handleBeforeUnload, {
        capture: true,
      });
    }

    if (this.bulkQueue) {
      await this.bulkQueue.flush();
      let remaining = await this.bulkQueue.size();
      if (remaining > 0) {
        await this.bulkQueue.flush();
        remaining = await this.bulkQueue.size();
      }
      if (remaining > 0) {
        throw new Error(
          `failed to flush all queued bulk events during stop (${remaining} remaining)`,
        );
      }
    }

    if (this.autoFeedback && this.autoFeedbackInit) {
      // ensure fully initialized before stopping
      await this.autoFeedbackInit;
      this.autoFeedback.stop();
    }

    if (this.pubSubInit) {
      // ensure fully initialized before stopping
      await this.pubSubInit;
    }
    if (this.pubSubChannel) {
      this.pubSubChannel.close();
      this.pubSubChannel = undefined;
    }

    this.flagsClient.stop();
    this.setState("stopped");
    this.finishContextUpdate(this.contextUpdate);
  }

  getState() {
    return this.state;
  }

  /** Distinguish a context change from first initialization. @internal */
  getIsUpdatingContext() {
    return this.contextUpdate !== undefined;
  }

  /**
   * Add an event listener
   *
   * @param type Type of events to listen for
   * @param handler The function to call when the event is triggered.
   * @returns A function to remove the hook.
   */
  on<THookType extends keyof HookArgs>(
    type: THookType,
    handler: (args0: HookArgs[THookType]) => void,
  ) {
    return this.hooks.addHook(type, handler);
  }

  /**
   * Remove an event listener
   *
   * @param type Type of event to remove.
   * @param handler The same function that was passed to `on`.
   *
   * @returns A function to remove the hook.
   */
  off<THookType extends keyof HookArgs>(
    type: THookType,
    handler: (args0: HookArgs[THookType]) => void,
  ) {
    this.hooks.removeHook(type, handler);
  }

  /**
   * Get the current context.
   */
  getContext() {
    return copyContext(this.context);
  }

  /**
   * Get the current configuration.
   */
  getConfig() {
    return this.config;
  }

  /**
   * Update the user context.
   * Performs a shallow merge with the existing user context.
   * It will not update the context if nothing has changed.
   *
   * @param user
   */
  async updateUser(user: { [key: string]: string | number | undefined }) {
    const newUserContext = {
      ...this.context.user,
      ...user,
      id: user.id ?? this.context.user?.id,
    };

    return this.applyContext(
      {
        user: newUserContext,
        company: this.context.company,
        other: this.context.other,
      },
      { warnOnMissingIds: false },
    );
  }

  /**
   * Update the company context.
   * Performs a shallow merge with the existing company context.
   * It will not update the context if nothing has changed.
   *
   * @param company The company details.
   */
  async updateCompany(company: { [key: string]: string | number | undefined }) {
    const newCompanyContext = {
      ...this.context.company,
      ...company,
      id: company.id ?? this.context.company?.id,
    };

    return this.applyContext(
      {
        user: this.context.user,
        company: newCompanyContext,
        other: this.context.other,
      },
      { warnOnMissingIds: false },
    );
  }

  /**
   * Update the company context.
   * Performs a shallow merge with the existing company context.
   * It will not update the context if nothing has changed.
   *
   * @param otherContext Additional context.
   */
  async updateOtherContext(otherContext: {
    [key: string]: string | number | undefined;
  }) {
    const newOtherContext = {
      ...this.context.other,
      ...otherContext,
    };

    return this.applyContext(
      {
        user: this.context.user,
        company: this.context.company,
        other: newOtherContext,
      },
      { warnOnMissingIds: false },
    );
  }

  /**
   * Update the context.
   * Replaces the existing context with a new context.
   *
   * @param context The context to update.
   */
  async setContext(context: ReflagDeprecatedContext) {
    return this.applyContext(context, { warnOnMissingIds: true });
  }

  private async applyContext(
    context: ReflagDeprecatedContext,
    { warnOnMissingIds }: { warnOnMissingIds: boolean },
  ) {
    const previousContext = this.context;
    const newContext = normalizeContext(context);

    if (warnOnMissingIds && context.user && !hasId(context.user.id)) {
      this.logger.warn("No user Id provided in context, user will be ignored");
    }
    if (warnOnMissingIds && context.company && !hasId(context.company.id)) {
      this.logger.warn(
        "No company Id provided in context, company will be ignored",
      );
    }

    // Nothing has changed, skipping update
    if (deepEqual(previousContext, newContext)) return;

    const userChanged = !deepEqual(previousContext.user, newContext.user);
    const companyChanged = !deepEqual(
      previousContext.company,
      newContext.company,
    );
    const userIdChanged =
      hasId(newContext.user?.id) &&
      newContext.user?.id !== previousContext.user?.id;

    this.context = newContext;

    let shouldFlushIdentityUpdate = false;

    if (companyChanged) {
      void this.company();
      shouldFlushIdentityUpdate = true;
    }

    if (userChanged) {
      void this.user();
      shouldFlushIdentityUpdate = true;
      // Update the automatic feedback user if the user ID has changed
      if (userIdChanged) {
        void this.updateAutoFeedbackUser(String(newContext.user!.id));
      }
    }

    if (shouldFlushIdentityUpdate) {
      void this.bulkQueue?.flush();
    }

    try {
      if (this.state === "initialized" || this.state === "initializing") {
        const startsLoading = !this.contextUpdate;
        this.contextUpdate = newContext;
        if (startsLoading) this.setState("initializing");
        // A state listener may already have supplied a newer context or bootstrap.
        if (this.contextUpdate !== newContext) return;
      }
      await this.flagsClient.setContext(newContext);
    } finally {
      this.finishContextUpdate(newContext);
    }
  }

  applyBootstrappedState(
    bootstrappedState: BootstrappedState,
    triggerEvent = true,
  ) {
    if (!isValidBootstrapSnapshot(bootstrappedState))
      throw new Error("Invalid protocol-v2 bootstrap snapshot");
    const previousContext = this.context;
    const newContext = normalizeContext(bootstrappedState.context);

    const contextChanged = !deepEqual(previousContext, newContext);
    const userChanged = !deepEqual(previousContext.user, newContext.user);
    const companyChanged = !deepEqual(
      previousContext.company,
      newContext.company,
    );
    const userIdChanged =
      hasId(newContext.user?.id) &&
      newContext.user?.id !== previousContext.user?.id;

    const currentFlagStateVersion = this.flagsClient.getFlagStateVersion();
    const latestKnownFlagStateVersion = Math.max(
      currentFlagStateVersion ?? -1,
      this.latestFlagStateVersionSeen ?? -1,
    );
    if (latestKnownFlagStateVersion >= 0) {
      this.latestFlagStateVersionSeen = latestKnownFlagStateVersion;
    }

    const incomingFlagStateVersion = bootstrappedState.flagStateVersion;
    if (isValidFlagStateVersion(incomingFlagStateVersion)) {
      this.latestFlagStateVersionSeen = Math.max(
        this.latestFlagStateVersionSeen ?? -1,
        incomingFlagStateVersion,
      );
    }

    const shouldIgnoreIncomingFlags =
      !contextChanged &&
      latestKnownFlagStateVersion >= 0 &&
      (incomingFlagStateVersion === undefined ||
        incomingFlagStateVersion < latestKnownFlagStateVersion);

    const pendingUpdate = this.contextUpdate;
    this.context = newContext;
    this.flagsClient.setContextWithoutFetch(
      newContext,
      !shouldIgnoreIncomingFlags,
    );

    if (!shouldIgnoreIncomingFlags) {
      this.flagsClient.resetOptInMetadataRefresh();
      this.flagsClient.setFetchedFlags(
        bootstrappedState.flags,
        triggerEvent,
        incomingFlagStateVersion,
      );
      this.flagsClient.markBootstrappedStateApplied();
      // An accepted snapshot also invalidates a fetch for the same context.
      this.finishContextUpdate(pendingUpdate);
    }

    if (!contextChanged) {
      return;
    }

    if (companyChanged) {
      void this.company();
    }

    if (userChanged) {
      void this.user();
      if (userIdChanged) {
        void this.updateAutoFeedbackUser(String(newContext.user!.id));
      }
    }

    if (!pendingUpdate) this.reconcileFlagsWithLatestPubSubVersion();
  }

  /**
   * Update the flags.
   *
   * @param flags The flags to update.
   * @param triggerEvent Whether to notify `flagUpdated` and `flagsUpdated` listeners.
   */
  updateFlags(
    flags: BootstrappedState["flags"],
    triggerEvent = true,
    flagStateVersion?: number,
  ) {
    this.flagsClient.setFetchedFlags(flags, triggerEvent, flagStateVersion);
  }

  /**
   * Track an event in Reflag.
   *
   * @param eventName The name of the event.
   * @param attributes Any attributes you want to attach to the event.
   */
  async track(
    eventName: string,
    attributes?: Record<string, any> | null,
  ): Promise<Response | undefined> {
    if (!this.context.user) {
      this.logger.warn("'track' call ignored. No user context provided");
      return;
    }
    if (!this.config.enableTracking) {
      this.logger.warn("'track' call ignored. 'enableTracking' is false");
      return;
    }

    if (this.config.offline) {
      return;
    }

    const payload: TrackedEvent = {
      userId: String(this.context.user.id),
      event: eventName,
    };
    if (attributes) payload.attributes = attributes;
    if (hasId(this.context.company?.id))
      payload.companyId = String(this.context.company?.id);

    const res = await this.httpClient.post({ path: "/event", body: payload });
    if (!res.ok) {
      await logResponseError({
        logger: this.logger,
        res,
        message: "track request failed",
        extra: { event: eventName },
      });
    }
    this.logger.debug(`sent event`, payload);

    this.hooks.trigger("track", {
      eventName,
      attributes,
      user: this.context.user,
      company: this.context.company,
    });
    return res;
  }

  /**
   * Submit user feedback to Reflag. Must include either `score` or `comment`, or both.
   *
   * @param payload The feedback details to submit.
   * @returns The server response.
   */
  async feedback(payload: Feedback) {
    if (this.config.offline) {
      return;
    }

    const userId =
      payload.userId ||
      (hasId(this.context.user?.id)
        ? String(this.context.user?.id)
        : undefined);

    const companyId =
      payload.companyId ||
      (hasId(this.context.company?.id)
        ? String(this.context.company?.id)
        : undefined);

    return await feedback(this.httpClient, this.logger, {
      userId,
      companyId,
      ...payload,
    });
  }

  /**
   * Display the Reflag feedback form UI programmatically.
   *
   * This can be used to collect feedback from users in Reflag in cases where Automated Feedback Surveys isn't appropriate.
   *
   * @param options
   */
  requestFeedback(options: RequestFeedbackData) {
    if (!hasId(this.context.user?.id)) {
      this.logger.error(
        "`requestFeedback` call ignored. No `user` context provided at initialization",
      );
      return;
    }

    if (!options.flagKey) {
      this.logger.error(
        "`requestFeedback` call ignored. No `flagKey` provided",
      );
      return;
    }

    const feedbackData = {
      flagKey: options.flagKey,
      companyId:
        options.companyId ||
        (hasId(this.context.company?.id)
          ? String(this.context.company?.id)
          : undefined),
      source: "widget" as const,
    } satisfies Feedback;

    // Wait a tick before opening the feedback form,
    // to prevent the same click from closing it.
    setTimeout(() => {
      feedbackLib.openFeedbackForm({
        key: options.flagKey,
        title: options.title,
        position: options.position || this.requestFeedbackOptions.position,
        translations:
          options.translations || this.requestFeedbackOptions.translations,
        openWithCommentVisible: options.openWithCommentVisible,
        onClose: options.onClose,
        onDismiss: options.onDismiss,
        onAfterSubmit: options.onAfterSubmit?.bind(options),
        onScoreSubmit: this.config.offline
          ? undefined
          : async (data) => {
              const res = await this.feedback({ ...feedbackData, ...data });
              return readScoreResponse(res);
            },
        onSubmit: async (data) => {
          const res = await this.feedback({
            ...feedbackData,
            ...data,
          });
          if (!this.config.offline && !res?.ok) {
            throw new Error(FEEDBACK_SUBMIT_ERROR);
          }
        },
      });
    }, 1);
  }

  /**
   * Return direct values and register checks for these returned roots.
   * Use getFlagResults() for diagnostic/serialization access without checks.
   */
  getFlags(): Record<string, FlagValue | undefined> {
    return Object.fromEntries(
      Object.entries(this.flagsClient.getFlags()).map(([key, result]) => {
        this.registerCheck(key, result);
        return [key, result.value];
      }),
    );
  }

  /**
   * Stable identity for framework subscriptions. Checking for a missed update
   * must not copy all results or record an application read.
   * @internal
   */
  getFlagValueToken(key: string) {
    return this.flagsClient.getFlagValueToken(key);
  }

  /** Owned evaluated diagnostics; inspecting these is not an application read. */
  getFlagResults(): RawFlags {
    return this.flagsClient.getFlags();
  }

  getFlagsForBootstrap(): BootstrappedState {
    const flagStateVersion = this.flagsClient.getFlagStateVersion();
    const flags = Object.fromEntries(
      Object.entries(this.getFlagResults()).map(([key, flag]) => [
        key,
        {
          resolved: flag.resolved,
          ...(flag.value === undefined ? {} : { value: flag.value }),
          ...(flag.variantKey === undefined ||
          flag.sourceVersionId === undefined
            ? {}
            : {
                variantKey: flag.variantKey,
                sourceVersionId: flag.sourceVersionId,
              }),
          // Released v2 readers require the array, even when it is empty.
          ruleResults: [],
          errors: flag.errors,
          ...(flag.optInEnabled === undefined
            ? {}
            : { optInEnabled: flag.optInEnabled, optIn: flag.optIn }),
        },
      ]),
    );
    return {
      protocolVersion: 2,
      context: this.getContext(),
      flags,
      ...(flagStateVersion === undefined ? {} : { flagStateVersion }),
    };
  }

  /** Overrides are applied after server evaluation and never invent selections. */
  setFlagOverride(key: string, value: FlagValue | undefined) {
    this.flagsClient.setFlagOverride(key, value);
  }
  getFlagOverride(key: string) {
    return this.flagsClient.getFlagOverride(key);
  }

  /**
   * Force refresh flags from the API, bypassing cache.
   */
  refresh() {
    return this.flagsClient.refreshFlags();
  }

  /** Check-free snapshot version including metadata and loading changes. @internal */
  getOptInFlagsRevision() {
    return this.flagsClient.getOptInFlagsRevision();
  }

  /**
   * Returns opt-in-enabled flags for the current context.
   */
  getOptInFlags(): OptInFlag[] {
    this.flagsClient.requestOptInFlags();

    const flags = this.flagsClient.getFlags();
    return Object.entries(this.flagsClient.getOptInMetadata()).flatMap(
      ([key, metadata]) => {
        const flag = Object.prototype.hasOwnProperty.call(flags, key)
          ? flags[key]
          : undefined;
        return flag
          ? [
              {
                key,
                ...metadata,
                value: flag.value === true,
              } satisfies OptInFlag,
            ]
          : [];
      },
    );
  }

  /**
   * Returns whether opt-in flags are loading for the current context.
   *
   * Calling this method requests opt-in metadata if it is not already available.
   */
  getIsLoadingOptInFlags(): boolean {
    this.flagsClient.requestOptInFlags();
    return this.flagsClient.getIsLoadingOptInFlags();
  }

  /**
   * Set whether the current user or company has opted into a flag.
   *
   * A successful Response is returned after the refreshed flag state confirms
   * the membership change. HTTP failures return a readable non-OK Response
   * without refreshing flags. Offline mode, invalid arguments, or missing scoped
   * context return undefined. Network and confirmation failures reject; a
   * confirmation failure may occur after membership changed remotely.
   */
  async setOptIn(
    flagKey: string,
    options: SetOptInOptions,
  ): Promise<Response | undefined> {
    if (this.config.offline) {
      return;
    }

    if (typeof flagKey !== "string" || !flagKey) {
      this.logger.error("`setOptIn` call ignored. No `flagKey` provided");
      return;
    }

    if (!options || typeof options.optedIn !== "boolean") {
      this.logger.error("`setOptIn` call ignored. `optedIn` must be a boolean");
      return;
    }

    const scope = options.scope ?? "user";
    if (scope !== "user" && scope !== "company") {
      this.logger.error(
        '`setOptIn` call ignored. `scope` must be "user" or "company"',
      );
      return;
    }

    const scopedContext = this.context[scope];
    if (scopedContext?.id === undefined) {
      this.logger.error(
        `\`setOptIn\` call ignored. No \`${scope}\` context provided`,
      );
      return;
    }

    const failConfirmation = (message: string): never => {
      const error = new Error(message);
      this.logger.error("set opt-in confirmation failed", error);
      throw error;
    };

    const scopedContextId = String(scopedContext.id);
    const assertScopedContextUnchanged = () => {
      const currentScopedContext = this.context[scope];
      if (
        currentScopedContext?.id !== undefined &&
        String(currentScopedContext.id) === scopedContextId
      ) {
        return;
      }

      failConfirmation(
        `Opt-in changed remotely, but the ${scope} context changed before the updated state could be confirmed`,
      );
    };

    const context = {
      user: this.context.user
        ? { ...this.context.user, id: String(this.context.user.id) }
        : undefined,
      company: this.context.company
        ? { ...this.context.company, id: String(this.context.company.id) }
        : undefined,
      other: this.context.other,
    };

    const res = await this.httpClient.post({
      path: "/flags/opt-in",
      body: {
        key: flagKey,
        optedIn: options.optedIn,
        scope,
        context,
      },
    });

    if (!res.ok) {
      await logResponseError({
        logger: this.logger,
        res: res.clone(),
        message: "set opt-in request failed",
        extra: { flagKey, optedIn: options.optedIn, scope },
      });
      return res;
    }

    let flagStateVersion: number;
    try {
      const body = await res.clone().json();
      if (!isValidFlagStateVersion(body?.flagStateVersion)) {
        throw new Error("Response did not include a valid flag state version");
      }
      flagStateVersion = body.flagStateVersion;
    } catch (error) {
      this.logger.error(
        "set opt-in succeeded but its flag state version could not be read",
        error,
      );
      throw error;
    }

    assertScopedContextUnchanged();
    const refreshedFlags =
      await this.flagsClient.refreshFlags(flagStateVersion);
    assertScopedContextUnchanged();
    if (!refreshedFlags) {
      failConfirmation(
        "Opt-in changed remotely, but the updated flag state could not be confirmed",
      );
    }

    const refreshedOptIn = this.flagsClient.getOptInMetadata()[flagKey];
    const scopedOptIn =
      scope === "user"
        ? refreshedOptIn?.userOptedIn
        : refreshedOptIn?.companyOptedIn;
    const isConfirmed = scopedOptIn === options.optedIn;
    if (!isConfirmed) {
      failConfirmation(
        `Opt-in changed remotely, but the updated ${scope} membership was not reflected in the SDK`,
      );
    }

    return res;
  }

  /** Boolean-first reads; positional defaults select other top-level JSON categories. */
  getFlag(key: string, defaultValue?: undefined): boolean;
  getFlag<Default extends FlagDefaultValue | object>(
    key: string,
    defaultValue: Default,
  ): FlagValueFromDefault<Default>;
  getFlag(key: string, defaultValue: FlagDefaultValue = false): FlagValue {
    const result = this.flagsClient.getFlag(key);
    const selected = resolveFlagValue(result?.value, defaultValue);
    if (selected.typeMismatch)
      this.logger.warn(
        `flag "${key}" returned ${flagValueType(result!.value!)}; expected ${flagValueType(defaultValue as FlagValue)}. Using the default value.`,
      );
    this.registerCheck(key, result, selected.usedDefault);
    return selected.value;
  }

  private registerCheck(
    key: string,
    result?: RawFlags[string],
    usedDefault = false,
  ) {
    if (!this.config.enableTracking || this.config.offline) return;
    const selected =
      !usedDefault &&
      result?.resolved === true &&
      result.variantKey !== undefined &&
      result.sourceVersionId !== undefined;
    const event: CheckEvent = {
      action: "check",
      key,
      ...(selected
        ? {
            evalResult: result.variantKey,
            sourceVersionId: result.sourceVersionId,
          }
        : {}),
      flagStateVersion: this.flagsClient.getFlagStateVersion(),
      evalMissingFields: result?.errors.flatMap((error) =>
        error.code === "MISSING_CONTEXT_FIELD" && error.field
          ? [error.field]
          : [],
      ),
      evalErrors: this.flagsClient.hasFlagState()
        ? result?.errors
        : [...(result?.errors ?? []), CLIENT_NOT_INITIALIZED_EVALUATION_ERROR],
    };
    void this.sendCheckEvent(event).catch((error) =>
      this.logger.warn("failed to register flag check", error),
    );
  }

  showToolbarToggle(position?: ToolbarPosition) {
    if (this.toolbarToggleShown) {
      return;
    }
    this.toolbarToggleShown = true;
    this.logger.info("opening toolbar toggler");

    showToolbarToggle({
      reflagClient: this,
      position,
    });
  }

  private finishContextUpdate(update: ReflagContext | undefined) {
    if (!update || update !== this.contextUpdate) return;
    this.contextUpdate = undefined;
    this.resumeInitialization?.();
    this.resumeInitialization = undefined;
    if (this.initialLoadComplete && this.state === "initializing") {
      this.reconcileFlagsWithLatestPubSubVersion();
      this.setState("initialized");
    }
  }

  private setState(state: State) {
    this.state = state;
    this.hooks.trigger("stateUpdated", state);
  }

  private sendCheckEvent(checkEvent: CheckEvent) {
    return this.flagsClient.sendCheckEvent(checkEvent, () => {
      this.hooks.trigger("check", checkEvent);
    });
  }

  /**
   * Send attributes to Reflag for the current user
   */
  private async user() {
    if (!this.context.user) {
      this.logger.warn(
        "`user` call ignored. No user context provided at initialization",
      );
      return;
    }

    if (this.config.offline) {
      return;
    }
    if (!this.config.enableTracking) {
      return;
    }
    if (!this.bulkQueue) {
      return;
    }

    const { id, ...attributes } = this.context.user;
    const payload: BulkEvent = {
      type: "user",
      userId: String(id),
      attributes,
    };
    await this.bulkQueue.enqueue(payload);
    this.logger.debug(`queued user`, payload);

    this.hooks.trigger("user", this.context.user);
    return;
  }

  /**
   * Send attributes to Reflag for the current company.
   */
  private async company() {
    if (!this.context.user) {
      this.logger.warn(
        "`company` call ignored. No user context provided at initialization",
      );
      return;
    }

    if (!this.context.company) {
      this.logger.warn(
        "`company` call ignored. No company context provided at initialization",
      );
      return;
    }

    if (this.config.offline) {
      return;
    }
    if (!this.config.enableTracking) {
      return;
    }
    if (!this.bulkQueue) {
      return;
    }

    const { id, ...attributes } = this.context.company;
    const payload: BulkEvent = {
      type: "company",
      userId: String(this.context.user.id),
      companyId: String(id),
      attributes,
    };
    await this.bulkQueue.enqueue(payload);
    this.logger.debug(`queued company`, payload);
    this.hooks.trigger("company", this.context.company);
    return;
  }

  private wantsPubSub() {
    return this.enableLiveFlagUpdates || !!this.autoFeedback;
  }

  private hasPubSubTransport() {
    return !IS_SERVER || !!this.eventSourceFactory;
  }

  private async initializePubSub() {
    this.pubSubChannel?.close();
    this.pubSubChannel = undefined;

    this.pubSubChannel = openAblySSEChannel({
      channels: [],
      callback: (message) => this.handlePubSubMessage(message),
      logger: this.logger,
      sseBaseUrl: this.config.sseBaseUrl,
      eventSourceFactory: this.eventSourceFactory,
      publishableKey: this.publishableKey,
      sdkVersion: this.sdkVersion,
      path: "sse/client",
      context: this.context,
      credentials: this.credentials,
    });
  }

  private handlePubSubMessage(message: PubSubMessage) {
    const eventName =
      typeof message.name === "string"
        ? message.name
        : typeof message.event === "string"
          ? message.event
          : undefined;
    const payload = message.data ?? message;

    const flagStateVersion = Number((payload as any)?.flagStateVersion);
    const hasFlagStateVersion = isValidFlagStateVersion(flagStateVersion);

    if (eventName === "flags-updated" || hasFlagStateVersion) {
      if (!this.enableLiveFlagUpdates) {
        return;
      }

      if (hasFlagStateVersion) {
        this.latestFlagStateVersionSeen = Math.max(
          this.latestFlagStateVersionSeen ?? -1,
          flagStateVersion,
        );
      }

      const currentVersion = this.flagsClient.getFlagStateVersion();
      if (
        this.state === "initialized" &&
        (!hasFlagStateVersion ||
          currentVersion === undefined ||
          flagStateVersion > currentVersion)
      ) {
        void this.flagsClient
          .refreshFlags(hasFlagStateVersion ? flagStateVersion : undefined)
          .catch((e) => {
            this.logger.error("error refreshing flags after live update", e);
          });
      }
      return;
    }

    if (this.autoFeedback && hasId(this.context.user?.id)) {
      this.autoFeedback.handleFeedbackPromptRequest(
        String(this.context.user?.id),
        payload,
      );
    }
  }

  private reconcileFlagsWithLatestPubSubVersion() {
    if (!this.enableLiveFlagUpdates) {
      return;
    }

    const latestVersion = this.latestFlagStateVersionSeen;
    const currentVersion = this.flagsClient.getFlagStateVersion();

    if (
      latestVersion !== undefined &&
      (currentVersion === undefined || latestVersion > currentVersion)
    ) {
      void this.flagsClient.refreshFlags(latestVersion).catch((e) => {
        this.logger.error(
          "error refreshing flags after pubsub version reconciliation",
          e,
        );
      });
    }
  }

  /**
   * Automatic feedback needs an identified user, so it's created when the
   * client starts with one or when the first user ID arrives later.
   */
  private createAutoFeedback() {
    if (
      this.config.offline ||
      !hasId(this.context.user?.id) ||
      isNode || // do not prompt on server-side
      this.feedbackOptions?.enableAutoFeedback === false // default to on
    ) {
      return undefined;
    }
    if (isMobile) {
      this.logger.warn("Feedback prompting is not supported on mobile devices");
      return undefined;
    }
    const bulkQueue = this.bulkQueue;
    return new AutoFeedback(
      this.config.sseBaseUrl,
      this.logger,
      this.httpClient,
      this.feedbackOptions?.autoFeedbackHandler,
      String(this.context.user!.id),
      this.feedbackOptions?.ui?.position,
      this.feedbackOptions?.ui?.translations,
      bulkQueue ? (event) => bulkQueue.enqueue(event) : undefined,
      this.credentials,
    );
  }

  private async updateAutoFeedbackUser(userId: string) {
    if (!this.autoFeedback) {
      // The client started without a user. Start automatic feedback now.
      this.autoFeedback = this.createAutoFeedback();
      if (!this.autoFeedback) return;
      // Before initialize(), or after stop(), don't open a connection;
      // initialize() opens it. With live updates on, the connection already
      // exists and is reopened below.
      if (this.state === "idle" || this.state === "stopped") return;
      if (!this.pubSubInit) {
        if (!this.hasPubSubTransport()) return;
        this.pubSubInit = this.initializePubSub().catch((e) => {
          this.logger.error("error initializing pubsub", e);
        });
        await this.pubSubInit;
        return;
      }
    }

    if (this.pubSubInit) {
      await this.pubSubInit;
      this.autoFeedback.setUserId(userId);
      this.pubSubInit = this.initializePubSub().catch((e) => {
        this.logger.error("error reinitializing pubsub", e);
      });
      await this.pubSubInit;
      return;
    }

    // Ensure fully initialized before updating the user
    await this.autoFeedbackInit;
    await this.autoFeedback.setUser(userId);
  }
}
