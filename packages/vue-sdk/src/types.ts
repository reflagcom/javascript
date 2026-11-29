import type { ComputedRef, Ref } from "vue";

import type {
  BootstrappedState as BrowserBootstrappedState,
  CompanyContext,
  InitOptions,
  Logger,
  OptInFlag as BrowserOptInFlag,
  SetOptInOptions,
  FlagValue,
  FlagDefaultFor,
  FlagDefaultValue,
  FlagValueFromDefault,
  ReflagClient,
  ReflagContext,
  RequestFeedbackData,
  UserContext,
} from "@reflag/browser-sdk";

export type {
  FlagValue,
  FlagDefaultFor,
  FlagDefaultValue,
  FlagValueFromDefault,
};

// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface Flags {}
export type TypedFlags = keyof Flags extends never
  ? Record<string, FlagValue | undefined>
  : { [Key in keyof Flags]: Flags[Key] | undefined };
export type FlagKey = keyof Flags extends never
  ? string
  : Extract<keyof Flags, string>;

/**
 * An opt-in-enabled flag for the generated Vue SDK flag definitions.
 *
 * Includes all fields from {@link BrowserOptInFlag}: `name`, `description`,
 * `value`, `userOptedIn`, `companyOptedIn`, and `isOptedIn`.
 * Only `key` is narrowed to the generated {@link FlagKey} type.
 */
export type OptInFlag = Omit<BrowserOptInFlag, "key"> & {
  key: FlagKey;
};

export type UseOptInFlagsResult = {
  flags: ComputedRef<OptInFlag[]>;
  isLoading: ComputedRef<boolean>;
  /**
   * Sets whether the current user or company has opted into a flag.
   *
   * Check the returned Response's `ok` property and catch promise rejections.
   * HTTP failures return a non-OK Response; offline mode, invalid arguments, or
   * missing scoped context return undefined. Confirmation failures can reject
   * after the membership changed remotely.
   */
  setOptIn: (
    key: FlagKey,
    options: SetOptInOptions,
  ) => Promise<Response | undefined>;
};

export interface ProviderContextType {
  client: ReflagClient;
  isLoading: Ref<boolean>;
}

export type BootstrappedFlags = BrowserBootstrappedState;

export type RequestFlagFeedbackOptions = Omit<
  RequestFeedbackData,
  "flagKey" | "featureId"
>;

/**
 * Base init options for the ReflagProvider and ReflagBootstrappedProvider.
 * @internal
 */
export type ReflagInitOptionsBase = Omit<
  InitOptions,
  | "user"
  | "company"
  | "other"
  | "otherContext"
  | "bootstrappedFlags"
  | "bootstrappedState"
  | "logger"
>;

/**
 * Base props for the ReflagProvider and ReflagBootstrappedProvider.
 * @internal
 */
export type ReflagBaseProps = {
  /**
   * Set to `true` to show the loading component while the client is initializing.
   */
  initialLoading?: boolean;

  /**
   * A custom logger to use for SDK logs.
   * Use this for advanced control or filtering of SDK logs.
   * If both `logger` and `debug` are provided, `logger` takes precedence.
   */
  logger?: Logger;

  /**
   * Set to `true` to enable debug logging to the console.
   */
  debug?: boolean;
};

/**
 * Props for the ReflagClientProvider.
 */
export type ReflagClientProviderProps = Omit<
  ReflagBaseProps,
  "debug" | "logger"
> & {
  /**
   * A pre-initialized ReflagClient to use.
   */
  client: ReflagClient;
};

/**
 * Props for the ReflagProvider.
 */
export type ReflagProps = ReflagInitOptionsBase &
  ReflagBaseProps & {
    /**
     * The context to use for the ReflagClient containing user, company, and other context.
     */
    context?: ReflagContext;

    /**
     * Company related context. If you provide `id` Reflag will enrich the evaluation context with
     * company attributes on Reflag servers.
     * @deprecated Use `context` instead, this property will be removed in the next major version
     */
    company?: CompanyContext;

    /**
     * User related context. If you provide `id` Reflag will enrich the evaluation context with
     * user attributes on Reflag servers.
     * @deprecated Use `context` instead, this property will be removed in the next major version
     */
    user?: UserContext;

    /**
     * Context which is not related to a user or a company.
     * @deprecated Use `context` instead, this property will be removed in the next major version
     */
    otherContext?: Record<string, string | number | undefined>;
  };

/**
 * Props for the ReflagBootstrappedProvider.
 */
export type ReflagBootstrappedProps = ReflagInitOptionsBase &
  ReflagBaseProps & {
    /**
     * Pre-fetched flags used for the initial render. The browser client fetches opt-in
     * metadata on demand when opt-in flags are requested.
     */
    flags: BootstrappedFlags;
  };
