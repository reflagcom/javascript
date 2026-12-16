import { CompanyContext, UserContext } from "./context";
import { CheckEvent, FlagUpdatedEvent, RawFlags } from "./flag/flags";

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
    stateUpdated: ((arg0: State) => void)[];
    check: ((arg0: CheckEvent) => void)[];
    flagsUpdated: ((arg0: RawFlags) => void)[];
    flagUpdated: ((arg0: FlagUpdatedEvent) => void)[];
    optInFlagsLoadingUpdated: ((arg0: boolean) => void)[];
    user: ((arg0: UserContext) => void)[];
    company: ((arg0: CompanyContext) => void)[];
    track: ((arg0: TrackEvent) => void)[];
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
  ): void {
    const hooks = this.hooks[this._adjustEvent(event)] as Array<
      (value: HookArgs[THookType]) => void
    >;
    hooks.forEach((hook) => hook(arg));
  }
}
