import type { CompanyContext, UserContext } from "./context";
import type { CheckEvent, FlagUpdatedEvent, RawFlags } from "./flag/flags";

/**
 * State of the client.
 */
export type State = "idle" | "initializing" | "initialized" | "stopped";

export interface HookArgs {
  stateUpdated: State;
  check: CheckEvent;
  flagsUpdated: RawFlags;
  /**
   * Initial values are published during initialization, including bootstrapped flags.
   * Subsequent events report changes to the effective JSON value or flag presence.
   * Use `flagsUpdated` for changes to selection, diagnostics or opt-in metadata.
   */
  flagUpdated: FlagUpdatedEvent;
  optInFlagsLoadingUpdated: boolean;

  /**
   * @deprecated Use `flagsUpdated` instead.
   */
  featuresUpdated: RawFlags;
  user: UserContext;
  company: CompanyContext;
  track: TrackEvent;
}

export type TrackEvent = {
  user: UserContext;
  company?: CompanyContext;
  eventName: string;
  attributes?: Record<string, any> | null;
};

/**
 * Hooks manager.
 * @internal
 */
export class HooksManager {
  private hooks: {
    [K in Exclude<keyof HookArgs, "featuresUpdated">]: Array<
      (arg: HookArgs[K]) => void
    >;
  } = {
    stateUpdated: [],
    check: [],
    flagsUpdated: [],
    flagUpdated: [],
    optInFlagsLoadingUpdated: [],
    user: [],
    company: [],
    track: [],
  };

  private _adjustEvent(event: keyof HookArgs) {
    return event === "featuresUpdated" ? "flagsUpdated" : event;
  }

  hasListeners(event: keyof HookArgs) {
    return this.hooks[this._adjustEvent(event)].length > 0;
  }

  addHook<THookType extends keyof HookArgs>(
    event: THookType,
    cb: (arg0: HookArgs[THookType]) => void,
  ): () => void {
    (this.hooks[this._adjustEvent(event)] as any[]).push(cb);
    return () => {
      this.removeHook(event, cb);
    };
  }

  removeHook<THookType extends keyof HookArgs>(
    event: THookType,
    cb: (arg0: HookArgs[THookType]) => void,
  ): void {
    this.hooks[this._adjustEvent(event)] = this.hooks[
      this._adjustEvent(event)
    ].filter((hook) => hook !== cb) as any;
  }

  trigger<THookType extends keyof HookArgs>(
    event: THookType,
    arg: HookArgs[THookType],
    onError?: (error: unknown) => void,
  ): void {
    const hooks = this.hooks[this._adjustEvent(event)] as Array<
      (value: HookArgs[THookType]) => unknown
    >;
    hooks.forEach((hook) => {
      try {
        const result = hook(arg);
        if (onError && result !== undefined)
          void Promise.resolve(result).catch(onError);
      } catch (error) {
        if (!onError) throw error;
        onError(error);
      }
    });
  }
}
