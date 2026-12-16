import { deepEqual } from "fast-equals";

import type { BulkEvent } from "../bulkQueue";
import { FLAG_EVENTS_PER_MIN, FLAGS_EXPIRE_MS } from "../config";
import {
  canonicalContextJSONStringify,
  copyContext,
  ReflagContext,
} from "../context";
import { HttpClient } from "../httpClient";
import { Logger, loggerWithPrefix } from "../logger";
import RateLimiter from "../rateLimiter";
import { getDefaultStorageAdapter, StorageAdapter } from "../storage";
import { createAbortController } from "../utils/abortController";
import { createEventTarget } from "../utils/eventTarget";
import { logResponseError, parseResponseError } from "../utils/responseError";
import { retryOnThrow } from "../utils/retry";
import { isValidBootstrapSnapshot } from "./bootstrap";
import { FlagCache, isObject, parseAPIFlagsResponse } from "./flagCache";
import { isValidFlagStateVersion } from "./flagStateVersion";
import { copyJSON, FlagValue, isFlagValue } from "./values";

const INITIAL_FETCH_RETRY_DELAYS_MS = [0, 5000];

export type RawFlagOptIn = {
  /**
   * Whether the current user has opted into the flag.
   */
  userOptedIn: boolean;

  /**
   * Whether the current company has opted into the flag.
   */
  companyOptedIn: boolean;

  /**
   * Whether either the current user or company has opted into the flag.
   */
  isOptedIn: boolean;

  /**
   * Display name of the opt-in flag.
   */
  name: string;

  /**
   * SDK-facing opt-in description.
   */
  description: string | null;
};

export type OptInFlag = RawFlagOptIn & {
  /**
   * Flag key.
   */
  key: string;

  /**
   * Whether the flag is on for the current context. Opt-in flags are always Boolean.
   */
  value: boolean;
};

export type EvaluationError = {
  code: string;
  message: string;
  field?: string;
  operator?: string;
  source?: { type: "flag" | "segment"; key: string };
};
export type RuleEvaluationResult = {
  ruleId: string;
  matched: boolean;
  allocationIndex?: number;
  destination?: { type: "nextRule" } | { type: "variant"; variantKey: string };
};
/** Evaluated diagnostics for v2 transport/bootstrap, not a flag wrapper. */
export type RawFlag = {
  value: FlagValue | undefined;
  resolved: boolean;
  variantKey?: string;
  sourceVersionId?: string;
  matchedRuleId?: string;
  allocationIndex?: number;
  /** @deprecated Browser results no longer include a rule trace. This array is always empty. */
  ruleResults: RuleEvaluationResult[];
  errors: EvaluationError[];
  /** Absent in Node bootstrap/older snapshots; null optIn means unavailable. */
  optInEnabled?: boolean;
  optIn?: RawFlagOptIn | null;
};
export type RawFlags = Record<string, RawFlag>;
export type FlagValues = Record<string, FlagValue | undefined>;

/** An initial flag, a change to its effective JSON value, or a removal. */
export type FlagUpdatedEvent = {
  readonly key: string;
  /** The evaluated result including overrides, or undefined on removal. */
  readonly flag: RawFlag | undefined;
};

// Compare validated flag data by its own keys. `constructor` is ordinary JSON,
// not a reliable way to identify an object's type.
function equalFlagData(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a)) {
    return (
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((value, index) => equalFlagData(value, b[index]))
    );
  }
  if (!isObject(a) || !isObject(b)) return false;
  // The initial empty map and the first evaluated snapshot have distinct prototypes.
  if (Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false;
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every(
      (key) =>
        Object.prototype.hasOwnProperty.call(b, key) &&
        equalFlagData(a[key], b[key]),
    )
  );
}

type Config = {
  timeoutMs: number;
  staleTimeMs: number;
  staleWhileRevalidate: boolean;
  expireTimeMs: number;
  offline: boolean;
};

export const DEFAULT_FLAGS_CONFIG: Config = {
  timeoutMs: 5000,
  staleTimeMs: 0,
  staleWhileRevalidate: false,
  expireTimeMs: FLAGS_EXPIRE_MS,
  offline: false,
};

export type FetchedFlagsResult = {
  flags: RawFlags;
  flagStateVersion?: number;
};

export type FlagsFetchResult = FetchedFlagsResult & {
  success: true;
  flagStateVersion: number;
};

export function validateFlagsResponse(
  response: any,
): FlagsFetchResult | undefined {
  if (!isObject(response)) {
    return;
  }

  if (
    response.success !== true ||
    response.protocolVersion !== 2 ||
    !isValidFlagStateVersion(response.flagStateVersion)
  ) {
    return;
  }

  const flags = parseAPIFlagsResponse(response.flags);

  if (!flags) {
    return;
  }

  return {
    success: response.success,
    flags,
    flagStateVersion: response.flagStateVersion,
  };
}

export function flattenJSON(obj: Record<string, any>): Record<string, any> {
  const result: Record<string, any> = {};
  for (const key in obj) {
    if (typeof obj[key] === "object") {
      const flat = flattenJSON(obj[key]);
      for (const flatKey in flat) {
        result[`${key}.${flatKey}`] = flat[flatKey];
      }
    } else if (typeof obj[key] !== "undefined") {
      result[key] = obj[key];
    }
  }
  return result;
}

/** A root read records selection identity, never its JSON payload. */
export interface CheckEvent {
  action: "check";
  key: string;
  evalResult?: string;
  sourceVersionId?: string;
  flagStateVersion?: number;
  evalContext?: ReflagContext;
  /** @deprecated Browser checks no longer include rule match results. */
  evalRuleResults?: boolean[];
  evalMissingFields?: string[];
  evalErrors?: EvaluationError[];
}

const storageOverridesKey = `__reflag_overrides_v2`;
const REFRESH_LIMIT_COUNT = 20;
const REFRESH_LIMIT_WINDOW_MS = 60 * 1000;

export type FlagOverrides = Record<string, FlagValue | undefined>;

/** Pre-fetched evaluated state used to bootstrap the client. */
export type BootstrappedState = {
  protocolVersion: 2;
  context: ReflagContext;
  flags: Record<
    string,
    Omit<RawFlag, "value" | "ruleResults"> &
      Partial<Pick<RawFlag, "value" | "ruleResults">>
  >;
  flagStateVersion?: number;
};

type FlagUpdateBatch = {
  changes: FlagUpdatedEvent[];
  raw?: RawFlags;
};

type FlagsClientOptions = Partial<Config> & {
  bootstrappedState?: Omit<BootstrappedState, "context">;
  cache?: FlagCache;
  onFlagUpdated?: (event: FlagUpdatedEvent) => void;
  rateLimiter?: RateLimiter;
  storage?: StorageAdapter;
  enqueueBulkEvent?: (event: BulkEvent) => Promise<void>;
};

/**
 * @internal
 */
export class FlagsClient {
  private initialized = false;
  private stopped = false;
  private bootstrapped = false;
  private initializationComplete = false;
  private flagStateAvailable = false;

  private rateLimiter: RateLimiter;
  private readonly logger: Logger;

  private cache: FlagCache;
  private fetchedFlags: RawFlags = {};
  private fetchedFlagStateVersion: number | undefined;
  private fetchedFlagsContextVersion = 0;
  private flagOverrides: FlagOverrides = {};
  private pendingOverrideKeys?: Set<string> = new Set();
  private overrideReadFailed = false;
  private readonly overrideWrites: string[] = [];
  private flags: RawFlags = {};
  private optInFlagsRevision = 0;
  private readonly flagValueTokens = new Map<string, object>();
  private readonly onFlagUpdated?: (event: FlagUpdatedEvent) => void;
  private readonly updatedListeners = new Set<(flags: RawFlags) => void>();
  private pendingFlagUpdates?: FlagUpdateBatch[];
  private publishedDuringInitialization?: Set<object>;
  private contextFetchVersion = 0;
  private optInMetadata: Record<string, RawFlagOptIn> = Object.create(null);
  private lastUpdatedOptInMetadata: Record<string, RawFlagOptIn> =
    Object.create(null);
  private optInMetadataContextVersion = -1;
  private optInMetadataFlagStateVersion: number | undefined;
  private optInMetadataFetchVersion = 0;
  private optInFlagsRequested = false;
  private optInFlagsLoading = false;
  private optInFlagsLoadingGeneration = 0;
  private optInMetadataRefreshAttemptContextVersion: number | undefined;
  private optInMetadataRefresh:
    | {
        contextVersion: number;
        promise: Promise<void>;
      }
    | undefined;
  private storage: StorageAdapter;
  private refreshEvents: number[] = [];
  private enqueueBulkEvent?: (event: BulkEvent) => Promise<void>;

  private config: Config = DEFAULT_FLAGS_CONFIG;

  private eventTarget = createEventTarget();
  private abortController = createAbortController();

  constructor(
    private httpClient: HttpClient,
    private context: ReflagContext,
    logger: Logger,
    {
      bootstrappedState,
      cache,
      onFlagUpdated,
      rateLimiter,
      storage,
      enqueueBulkEvent,
      ...config
    }: FlagsClientOptions = {},
  ) {
    this.context = copyContext(context);
    this.config = {
      ...this.config,
      ...Object.fromEntries(
        Object.entries(config).filter(([, value]) => value !== undefined),
      ),
    };

    this.logger = loggerWithPrefix(logger, "[Flags]");
    this.rateLimiter =
      rateLimiter ?? new RateLimiter(FLAG_EVENTS_PER_MIN, this.logger);
    this.enqueueBulkEvent = enqueueBulkEvent;
    this.onFlagUpdated = onFlagUpdated;
    this.storage =
      (cache ? undefined : storage) ??
      getDefaultStorageAdapter(storageOverridesKey);
    this.cache =
      cache ??
      this.setupCache(this.config.staleTimeMs, this.config.expireTimeMs);

    if (bootstrappedState) {
      if (!isValidBootstrapSnapshot(bootstrappedState)) {
        throw new Error(
          "Expected a protocol-v2 bootstrap snapshot; v1 bootstrap is incompatible",
        );
      }
      this.bootstrapped = true;
      this.setFetchedFlags(
        bootstrappedState.flags,
        false,
        bootstrappedState.flagStateVersion,
      );
    }
  }

  async initialize(onInitializing?: () => void) {
    if (this.initialized) {
      this.logger.warn("flags client already initialized");
      return;
    }
    this.initialized = true;

    let initializationSucceeded = false;
    try {
      // State listeners can set overrides synchronously, before storage starts.
      // Remember the published value identities, not just their keys.
      const published = new Set<object>();
      this.publishedDuringInitialization = published;
      onInitializing?.();
      await this.loadOverrides();

      if (!this.bootstrapped) {
        const version = this.contextFetchVersion;
        const result = await this.maybeFetchFlags(version);
        if (
          this.shouldApplyFetchedFlagsResult(result.flagStateVersion, version)
        )
          this.storeFetchedFlags(result.flags, result.flagStateVersion);
      }
      // Bootstrap, preloaded contexts and existing overrides can all make a
      // value readable before initialization. Include those in the same batch.
      this.updateFlags(true, published);
      initializationSucceeded = true;
    } finally {
      this.publishedDuringInitialization = undefined;
      this.initializationComplete = true;

      if (this.optInFlagsRequested) {
        if (initializationSucceeded) {
          void this.refreshOptInMetadataIfNeeded();
        } else {
          this.finishOptInFlagsLoading(this.optInFlagsLoadingGeneration);
        }
      }
    }
  }

  /**
   * Stop the client.
   */
  public stop() {
    // The final loading notification can synchronously re-read opt-in flags.
    this.stopped = true;
    this.optInFlagsRequested = false;
    this.supersedeOptInFlagsLoading(false);
    this.contextFetchVersion++;
    this.abortController.abort();
    this.updatedListeners.clear();
    if (this.pendingFlagUpdates) this.pendingFlagUpdates.length = 0;
  }

  getFlagValueToken(key: string) {
    return this.flagValueTokens.get(key);
  }

  getFlag(key: string): RawFlag | undefined {
    return Object.prototype.hasOwnProperty.call(this.flags, key)
      ? copyJSON(this.flags[key])
      : undefined;
  }

  getFlags(): RawFlags {
    return copyJSON(this.flags);
  }

  getFetchedFlags(): RawFlags {
    return copyJSON(this.fetchedFlags);
  }

  hasFlagState(): boolean {
    return this.flagStateAvailable;
  }

  getOptInMetadata(): Record<string, RawFlagOptIn> {
    return copyJSON(this.optInMetadata);
  }

  requestOptInFlags() {
    if (this.stopped) return;
    this.optInFlagsRequested = true;

    if (
      !this.initializationComplete ||
      this.fetchedFlagsContextVersion !== this.contextFetchVersion
    ) {
      if (!this.hasOptInMetadataForCurrentContext()) {
        this.ensureOptInFlagsLoading();
      }
      return;
    }

    void this.refreshOptInMetadataIfNeeded();
  }

  getIsLoadingOptInFlags() {
    return this.optInFlagsLoading;
  }

  getOptInFlagsRevision() {
    return this.optInFlagsRevision;
  }

  onOptInFlagsLoadingUpdated(callback: (isLoading: boolean) => void) {
    const listener = () => callback(this.optInFlagsLoading);
    this.eventTarget.addEventListener("optInFlagsLoadingUpdated", listener, {
      signal: this.abortController.signal,
    });
  }

  resetOptInMetadataRefresh() {
    this.optInMetadataRefreshAttemptContextVersion = undefined;
  }

  markBootstrappedStateApplied() {
    this.bootstrapped = true;
    if (!this.optInFlagsRequested) return;

    if (this.hasOptInMetadataForCurrentContext()) {
      this.finishOptInFlagsLoading(this.optInFlagsLoadingGeneration);
      return;
    }

    this.ensureOptInFlagsLoading();
    if (this.initializationComplete) {
      void this.refreshOptInMetadataIfNeeded();
    }
  }

  async refreshOptInMetadataIfNeeded(): Promise<void> {
    if (!this.optInFlagsRequested) return;

    if (
      !this.initializationComplete ||
      this.fetchedFlagsContextVersion !== this.contextFetchVersion
    ) {
      this.ensureOptInFlagsLoading();
      return;
    }

    if (this.hasOptInMetadataForCurrentContext()) {
      this.finishOptInFlagsLoading(this.optInFlagsLoadingGeneration);
      return;
    }

    const contextVersion = this.contextFetchVersion;
    const pendingRefresh = this.optInMetadataRefresh;
    if (pendingRefresh?.contextVersion === contextVersion) {
      return pendingRefresh.promise;
    }

    if (
      this.config.offline ||
      this.optInMetadataRefreshAttemptContextVersion === contextVersion
    ) {
      this.finishOptInFlagsLoading(this.optInFlagsLoadingGeneration);
      return;
    }

    // Loading listeners can synchronously read the snapshot and request metadata
    // again. They must see the pending refresh before the first notification.
    this.optInMetadataRefreshAttemptContextVersion = contextVersion;
    let resolve!: () => void;
    const promise = new Promise<void>((done) => {
      resolve = done;
    });
    this.optInMetadataRefresh = { contextVersion, promise };
    const loadingGeneration = this.ensureOptInFlagsLoading();
    try {
      if (contextVersion === this.contextFetchVersion) {
        await this.fetchOptInMetadata(
          this.fetchedFlagStateVersion,
          contextVersion,
        );
      }
    } catch (error) {
      this.logger.error("error refreshing opt-in flag metadata", error);
    } finally {
      if (this.optInMetadataRefresh?.promise === promise) {
        this.optInMetadataRefresh = undefined;
      }
      resolve();
      this.finishOptInFlagsLoading(loadingGeneration);
    }
  }

  setContextWithoutFetch(
    context: ReflagContext,
    invalidatePendingFetches = false,
  ) {
    const newContext = copyContext(context);
    const contextChanged = !deepEqual(this.context, newContext);
    if (contextChanged || invalidatePendingFetches) {
      const metadataWasCurrent = this.hasOptInMetadataForCurrentContext();
      this.contextFetchVersion += 1;
      if (contextChanged) {
        this.clearOptInMetadata();
      } else if (metadataWasCurrent) {
        // Invalidating requests must not roll back same-context membership.
        this.optInMetadataContextVersion = this.contextFetchVersion;
      }
      if (this.optInFlagsRequested) {
        this.startOptInFlagsLoading();
      }
    }
    this.context = newContext;
  }

  setFetchedFlags(
    fetchedFlags: BootstrappedState["flags"],
    triggerEvent = true,
    flagStateVersion?: number,
  ) {
    this.storeFetchedFlags(fetchedFlags, flagStateVersion);
    this.updateFlags(triggerEvent);
  }

  private storeFetchedFlags(
    fetchedFlags: BootstrappedState["flags"],
    flagStateVersion?: number,
  ) {
    const validated = parseAPIFlagsResponse(fetchedFlags, true);
    if (
      !validated ||
      (flagStateVersion !== undefined &&
        !isValidFlagStateVersion(flagStateVersion))
    )
      throw new Error("Invalid protocol-v2 evaluated flags");
    // State is available before update listeners can read flags during initialization.
    this.flagStateAvailable = true;
    this.fetchedFlags = validated;
    this.fetchedFlagStateVersion = flagStateVersion;
    this.fetchedFlagsContextVersion = this.contextFetchVersion;
    // A newly accepted snapshot supersedes any metadata-only request in flight.
    this.optInMetadataFetchVersion++;
    this.setOptInMetadata(validated, flagStateVersion);
    this.warnMissingFlagContextFields(validated);
  }

  private shouldApplyFetchedFlagsResult(
    flagStateVersion: number | undefined,
    requestContextVersion: number,
  ) {
    if (requestContextVersion !== this.contextFetchVersion) {
      return false;
    }

    // A result for the current context must replace flags that still belong to
    // the previous context, even when the result is unversioned.
    if (this.fetchedFlagsContextVersion !== requestContextVersion) {
      return true;
    }

    if (flagStateVersion === undefined) {
      return this.fetchedFlagStateVersion === undefined;
    }

    return (
      this.fetchedFlagStateVersion === undefined ||
      flagStateVersion >= this.fetchedFlagStateVersion
    );
  }

  private applyFetchedFlagsResult(
    result: FetchedFlagsResult,
    triggerEvent = true,
    requestContextVersion = this.contextFetchVersion,
  ) {
    if (
      !this.shouldApplyFetchedFlagsResult(
        result.flagStateVersion,
        requestContextVersion,
      )
    ) {
      return false;
    }

    this.setFetchedFlags(result.flags, triggerEvent, result.flagStateVersion);
    return true;
  }

  async setContext(context: ReflagContext) {
    this.context = copyContext(context);
    const requestVersion = ++this.contextFetchVersion;
    this.fetchedFlags = Object.create(null);
    this.fetchedFlagStateVersion = undefined;
    this.clearOptInMetadata();
    this.updateFlags();
    this.resetOptInMetadataRefresh();
    const loadingGeneration = this.optInFlagsRequested
      ? this.startOptInFlagsLoading()
      : undefined;

    try {
      const fetchedFlags = await this.maybeFetchFlags(requestVersion);

      if (requestVersion !== this.contextFetchVersion) {
        return false;
      }

      this.applyFetchedFlagsResult(fetchedFlags, true, requestVersion);
      if (this.optInFlagsRequested) await this.refreshOptInMetadataIfNeeded();
      return true;
    } finally {
      if (loadingGeneration !== undefined) {
        this.finishOptInFlagsLoading(loadingGeneration);
      }
    }
  }

  updateFlags(triggerEvent = true, initiallyPublished?: ReadonlySet<object>) {
    const updatedFlags = this.mergeFlags(this.fetchedFlags, this.flagOverrides);
    // Overrides hide fetched metadata, but opt-in subscribers still need updates.
    const rawChanged =
      !equalFlagData(this.flags, updatedFlags) ||
      !equalFlagData(this.lastUpdatedOptInMetadata, this.optInMetadata);
    if (!rawChanged && !initiallyPublished) return;
    const previous = this.flags;
    this.flags = updatedFlags;
    this.lastUpdatedOptInMetadata = this.optInMetadata;
    if (rawChanged) this.optInFlagsRevision++;

    // Presence matters even for unresolved flags with an undefined value.
    // Silent updates advance the snapshot without notifying listeners.
    const changes: FlagUpdatedEvent[] = [];
    for (const key of new Set([
      ...Object.keys(previous),
      ...Object.keys(updatedFlags),
    ])) {
      const flag = updatedFlags[key];
      if (
        flag &&
        Object.prototype.hasOwnProperty.call(previous, key) &&
        equalFlagData(previous[key].value, flag.value)
      ) {
        if (
          initiallyPublished &&
          !initiallyPublished.has(this.flagValueTokens.get(key)!)
        )
          changes.push({ key, flag });
        continue;
      }
      if (flag) {
        const token = {};
        this.flagValueTokens.set(key, token);
        if (triggerEvent) this.publishedDuringInitialization?.add(token);
      } else {
        this.flagValueTokens.delete(key);
      }
      if (triggerEvent) changes.push({ key, flag });
    }
    if (triggerEvent)
      this.publishFlagUpdates({
        changes,
        raw: rawChanged ? updatedFlags : undefined,
      });
  }

  setFlagOverride(key: string, value: FlagValue | undefined) {
    if (value !== undefined && !isFlagValue(value))
      throw new Error("setFlagOverride: value must be JSON or undefined");
    if (value === undefined) {
      delete this.flagOverrides[key];
    } else {
      Object.defineProperty(this.flagOverrides, key, {
        value: copyJSON(value),
        enumerable: true,
        configurable: true,
        writable: true,
      });
    }
    // Do not replace the persisted map until its other entries are known.
    if (this.pendingOverrideKeys) {
      this.pendingOverrideKeys.add(key);
      if (this.overrideReadFailed)
        void this.loadOverrides().then(() => this.updateFlags());
    } else {
      void this.persistOverrides();
    }

    this.updateFlags();
  }

  getFlagOverride(key: string): FlagValue | undefined {
    const value = Object.prototype.hasOwnProperty.call(this.flagOverrides, key)
      ? this.flagOverrides[key]
      : undefined;
    return value === undefined ? undefined : copyJSON(value);
  }

  /** Receive the result snapshot for each update, including metadata changes. */
  onUpdated(callback: (flags: RawFlags) => void) {
    if (!this.abortController.signal.aborted)
      this.updatedListeners.add(callback);
  }

  /**
   * Send a flag "check" event.
   *
   *
   * @param checkEvent - The flag to send the event for.
   * @param cb - Callback to call after the event is sent. Might be skipped if the event was rate limited.
   */
  async sendCheckEvent(checkEvent: CheckEvent, cb: () => void) {
    if (this.config.offline) {
      return;
    }

    const context = copyContext(this.context);
    const rateLimitKey = JSON.stringify([
      this.fetchParams().toString(),
      checkEvent.key,
      checkEvent.sourceVersionId,
      checkEvent.flagStateVersion,
      checkEvent.evalResult,
    ]);
    await this.rateLimiter.rateLimited(rateLimitKey, async () => {
      const payload = copyJSON({ ...checkEvent, evalContext: context });

      if (this.enqueueBulkEvent) {
        this.enqueueBulkEvent({
          type: "feature-flag-event",
          ...payload,
        }).catch((e: any) => {
          this.logger.warn(`failed to enqueue flag check event`, e);
        });
      } else {
        this.httpClient
          .post({
            path: "features/events",
            body: payload,
          })
          .then(async (res) => {
            if (res.ok) {
              return;
            }

            await logResponseError({
              logger: this.logger,
              level: "warn",
              res,
              message: "failed to send flag check event",
            });
          })
          .catch((e: any) => {
            this.logger.warn(`failed to send flag check event`, e);
          });
      }

      this.logger.debug(`sent flag event`, payload);
      cb();
    });

    return checkEvent.evalResult;
  }

  getFlagStateVersion(): number | undefined {
    return this.fetchedFlagStateVersion;
  }

  async fetchFlags(
    waitForVersion?: number,
  ): Promise<FlagsFetchResult | undefined> {
    const params = this.fetchParams();
    if (
      waitForVersion !== undefined &&
      Number.isInteger(waitForVersion) &&
      waitForVersion >= 0
    ) {
      params.set("waitForVersion", String(waitForVersion));
    }
    try {
      return await retryOnThrow(INITIAL_FETCH_RETRY_DELAYS_MS, async () => {
        const res = await this.httpClient.get({
          path: "/flags/evaluated",
          timeoutMs: this.config.timeoutMs,
          params,
        });

        if (!res.ok) {
          let errorSummary = "";
          let fallbackBody = "";
          try {
            const { errorDetails, errorSummary: parsedSummary } =
              await parseResponseError(res);
            errorSummary = parsedSummary ?? "";
            fallbackBody = errorDetails.responseBody
              ? ` - ${errorDetails.responseBody}`
              : "";
          } catch {
            // Best-effort response parsing only; the response itself is enough to fail.
          }

          this.logger.error(
            "error fetching flags:",
            new Error(
              `unexpected response code: ${res.status}${
                errorSummary ? ` - ${errorSummary}` : fallbackBody
              }`,
            ),
          );
          return;
        }

        const typeRes = validateFlagsResponse(await res.json());
        if (!typeRes) {
          this.logger.error(
            "error fetching flags:",
            new Error("unable to validate response"),
          );
          return;
        }

        if (
          waitForVersion !== undefined &&
          typeRes.flagStateVersion < waitForVersion
        ) {
          this.logger.warn(
            "ignoring stale flag response for requested flag state version.",
            {
              requestedFlagStateVersion: waitForVersion,
              responseFlagStateVersion: typeRes.flagStateVersion,
            },
          );
          return;
        }

        return typeRes;
      });
    } catch (e) {
      this.logger.error("error fetching flags:", e);
      return;
    }
  }

  /**
   * Force refresh flags from the API, bypassing cache.
   */
  async refreshFlags(waitForVersion?: number): Promise<RawFlags | undefined> {
    if (this.config.offline) {
      return;
    }

    // rate limit refreshes to prevent accidental abuse
    const now = Date.now();
    this.refreshEvents = this.refreshEvents.filter(
      (timestamp) => now - timestamp < REFRESH_LIMIT_WINDOW_MS,
    );
    if (this.refreshEvents.length >= REFRESH_LIMIT_COUNT) {
      this.logger.warn("refresh rate limit exceeded");
      return;
    }
    this.refreshEvents.push(now);

    const requestContextVersion = this.contextFetchVersion;
    // Update listeners may change context while the result is being applied.
    const cacheKey = this.fetchParams().toString();
    const result = await this.fetchFlags(waitForVersion);
    if (
      !result ||
      !this.applyFetchedFlagsResult(result, true, requestContextVersion)
    ) {
      return;
    }
    await this.persistSnapshot(cacheKey, result);
    return this.getFetchedFlags();
  }

  private async persistSnapshot(
    cacheKey: string,
    snapshot: FetchedFlagsResult,
  ) {
    try {
      await this.cache.set(cacheKey, snapshot);
    } catch (error) {
      this.logger.warn("storing flags failed", error);
    }
  }

  private async persistOverrides() {
    // Capture each edit now, but let only the first caller drain the queue.
    if (this.overrideWrites.push(JSON.stringify(this.flagOverrides)) > 1)
      return;
    while (this.overrideWrites.length) {
      try {
        await this.storage.setItem(storageOverridesKey, this.overrideWrites[0]);
      } catch (error) {
        this.logger.warn(
          "storing flag overrides failed, overrides won't persist",
          error,
        );
      } finally {
        this.overrideWrites.shift();
      }
    }
  }

  private async loadOverrides() {
    this.overrideReadFailed = false;
    let stored: string | null;
    try {
      stored = await this.storage.getItem(storageOverridesKey);
    } catch (error) {
      // Keep local edits in memory and retry on the next edit. Writing now
      // would discard saved overrides we have not been able to read.
      this.overrideReadFailed = true;
      this.logger.warn("getting flag overrides failed", error);
      return;
    }

    let cached: FlagOverrides = {};
    try {
      const parsed = JSON.parse(stored || "{}");
      if (!isObject(parsed) || !isFlagValue(parsed))
        throw new Error("invalid overrides");
      cached = parsed as FlagOverrides;
    } catch (error) {
      this.logger.warn("invalid cached flag overrides", error);
    }

    // Local edits, including removals, win without overwriting unrelated keys.
    const pending = this.pendingOverrideKeys;
    this.pendingOverrideKeys = undefined;
    if (pending) for (const key of pending) delete cached[key];
    this.flagOverrides = { ...cached, ...this.flagOverrides };
    if (pending?.size) void this.persistOverrides();
  }

  private async maybeFetchFlags(
    requestContextVersion = this.contextFetchVersion,
  ): Promise<FetchedFlagsResult> {
    if (this.config.offline) return { flags: {} };

    const cacheKey = this.fetchParams().toString();
    const cachedItem = await this.cache.get(cacheKey);
    // fetchFlags reads the current context. Never pair a newer context with
    // the cache key captured before this asynchronous read.
    if (requestContextVersion !== this.contextFetchVersion)
      return { flags: {} };

    if (cachedItem) {
      if (!cachedItem.stale) return cachedItem;

      // serve successful stale cache if `staleWhileRevalidate` is enabled
      if (this.config.staleWhileRevalidate) {
        // re-fetch in the background, but immediately return last successful value
        this.fetchFlags()
          .then(async (result) => {
            if (!result) return;

            this.applyFetchedFlagsResult(result, true, requestContextVersion);
            await this.persistSnapshot(cacheKey, result);
          })
          .catch(() => {
            // we don't care about the result, we just want to re-fetch
          });
        return cachedItem;
      }
    }

    // if there's no cached item or there is a stale one but `staleWhileRevalidate` is disabled
    // try fetching a new one
    const fetchedFlags = await this.fetchFlags();

    if (fetchedFlags) {
      await this.persistSnapshot(cacheKey, fetchedFlags);
      return {
        flags: fetchedFlags.flags,
        flagStateVersion: fetchedFlags.flagStateVersion,
      };
    }

    if (cachedItem) {
      // fetch failed, return stale cache
      return cachedItem;
    }

    // Retain a known-good in-memory snapshot for the same context.
    if (
      this.fetchedFlagsContextVersion === requestContextVersion &&
      Object.keys(this.fetchedFlags).length
    )
      return {
        flags: this.fetchedFlags,
        flagStateVersion: this.fetchedFlagStateVersion,
      };
    return { flags: {} };
  }

  /** Bootstrap may omit opt-in metadata. Fetch only the missing metadata without
   * replacing server-derived values/provenance with browser-context evaluations. */
  private async fetchOptInMetadata(
    waitForVersion: number | undefined,
    contextVersion: number,
  ) {
    if (this.config.offline) return false;
    const request = ++this.optInMetadataFetchVersion;
    const result = await this.fetchFlags(waitForVersion);
    if (
      !result ||
      contextVersion !== this.contextFetchVersion ||
      request !== this.optInMetadataFetchVersion ||
      (this.fetchedFlagStateVersion !== undefined &&
        (result.flagStateVersion === undefined ||
          result.flagStateVersion < this.fetchedFlagStateVersion))
    )
      return false;
    if (!this.setOptInMetadata(result.flags, result.flagStateVersion))
      return false;
    this.updateFlags(false);
    this.publishFlagUpdates({ changes: [], raw: this.flags });
    return true;
  }

  private clearOptInMetadata() {
    this.optInMetadata = Object.create(null);
    this.optInMetadataContextVersion = -1;
    this.optInMetadataFlagStateVersion = undefined;
  }

  private setOptInMetadata(
    flags: RawFlags,
    flagStateVersion: number | undefined,
  ): boolean {
    // Metadata-only requests can advance membership beyond the value snapshot.
    if (
      this.optInMetadataContextVersion === this.contextFetchVersion &&
      this.optInMetadataFlagStateVersion !== undefined &&
      (flagStateVersion === undefined ||
        flagStateVersion < this.optInMetadataFlagStateVersion)
    )
      return false;
    this.clearOptInMetadata();
    if (Object.values(flags).some((flag) => flag.optInEnabled === undefined))
      return false;
    for (const [key, flag] of Object.entries(flags)) {
      if (flag.optInEnabled && flag.optIn) {
        this.optInMetadata[key] = copyJSON(flag.optIn);
      }
    }
    this.optInMetadataContextVersion = this.contextFetchVersion;
    this.optInMetadataFlagStateVersion = flagStateVersion;
    return true;
  }

  private hasOptInMetadataForCurrentContext() {
    return this.optInMetadataContextVersion === this.contextFetchVersion;
  }

  private ensureOptInFlagsLoading() {
    if (!this.optInFlagsLoading) return this.startOptInFlagsLoading();
    return this.optInFlagsLoadingGeneration;
  }

  private startOptInFlagsLoading() {
    const generation = ++this.optInFlagsLoadingGeneration;
    this.setOptInFlagsLoading(true);
    return generation;
  }

  private finishOptInFlagsLoading(generation: number) {
    if (generation !== this.optInFlagsLoadingGeneration) return;
    this.setOptInFlagsLoading(false);
  }

  private supersedeOptInFlagsLoading(isLoading: boolean) {
    this.optInFlagsLoadingGeneration += 1;
    this.setOptInFlagsLoading(isLoading);
  }

  private setOptInFlagsLoading(isLoading: boolean) {
    if (this.optInFlagsLoading === isLoading) return;

    this.optInFlagsLoading = isLoading;
    this.optInFlagsRevision++;
    this.eventTarget.dispatchEvent({ type: "optInFlagsLoadingUpdated" });
  }

  private mergeFlags(fetchedFlags: RawFlags, overrides: FlagOverrides) {
    const mergedFlags: RawFlags = Object.create(null);
    for (const key of new Set([
      ...Object.keys(fetchedFlags),
      ...Object.keys(overrides),
    ])) {
      const value = Object.prototype.hasOwnProperty.call(overrides, key)
        ? overrides[key]
        : undefined;
      mergedFlags[key] =
        value === undefined
          ? fetchedFlags[key]
          : {
              value: copyJSON(value),
              resolved: false,
              ruleResults: [],
              errors: [],
            };
    }
    return mergedFlags;
  }

  private publishFlagUpdates(batch: FlagUpdateBatch) {
    if (this.abortController.signal.aborted) return;
    // A listener can replace this.flags by changing an override. Finish the
    // current batch, including its raw snapshot, before delivering that change.
    if (this.pendingFlagUpdates) {
      this.pendingFlagUpdates.push(batch);
      return;
    }

    const batches = [batch];
    this.pendingFlagUpdates = batches;
    try {
      for (const { changes, raw } of batches) {
        for (const change of changes) {
          if (this.abortController.signal.aborted) return;
          this.onFlagUpdated?.(change);
        }
        if (raw) {
          for (const listener of this.updatedListeners) listener(raw);
        }
      }
    } finally {
      this.pendingFlagUpdates = undefined;
    }
  }

  private setupCache(staleTimeMs = 0, expireTimeMs = FLAGS_EXPIRE_MS) {
    return new FlagCache({
      storage: this.storage,
      staleTimeMs,
      expireTimeMs,
    });
  }

  private fetchParams() {
    const contextJson = canonicalContextJSONStringify(this.context);
    const params = new URLSearchParams(
      contextJson ? { contextJson } : undefined,
    );
    // publishableKey should be part of the cache key
    params.append("publishableKey", this.httpClient.publishableKey);

    // sort the params to ensure that the URL is the same for the same context
    params.sort();

    return params;
  }

  private warnMissingFlagContextFields(flags: RawFlags) {
    const report: Record<string, string[]> = {};
    for (const flagKey in flags) {
      const flag = flags[flagKey];
      const fields = flag?.errors.flatMap((error) =>
        error.code === "MISSING_CONTEXT_FIELD" && error.field
          ? [error.field]
          : [],
      );
      if (fields?.length) report[flagKey] = fields;
    }

    if (Object.keys(report).length > 0) {
      this.rateLimiter.rateLimited(
        `flag-missing-context-fields:${this.fetchParams().toString()}`,
        () => {
          this.logger.warn(
            `flag targeting rules might not be correctly evaluated due to missing context fields.`,
            report,
          );
        },
      );
    }
  }
}
