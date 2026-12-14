# @reflag/node-sdk

## 2.0.2

### Patch Changes

- 134b9b5: Show how to reuse an ioredis client for atomic fallback snapshot writes. The default Redis setup needs no adapter.
- 37ca1e9: Prevent older flag snapshots from replacing newer ones in the file and built-in Redis fallback providers.

  The SDK-created Redis client writes atomically and can replace invalid stored snapshots. It needs `EVAL`, `GET`, and `SET` permissions. Existing custom clients with `get` and `set` still work. Supply the `eval` option to make writes atomic with a custom client.

## 2.0.1

### Patch Changes

- 954f6db: Browser and framework SDKs ignore rule-by-rule evaluation traces. The deprecated `getFlagResults().<flag>.ruleResults` array is now empty, and browser check events no longer include `evalRuleResults`. Flag values, variant and source version IDs, and evaluation errors are unchanged. Browser and Node bootstrap snapshots still include an empty `ruleResults` array for older v2 readers. Node evaluation results and check events are unchanged.
- 0dafcd5: Return smaller, JSON-safe bootstrap snapshots that remain compatible with existing v2 clients. Updated clients also accept bootstrap snapshots without `ruleResults`; flag values and exposure tracking are unchanged.

## 2.0.0

### Major Changes

- 521de2f: Adopt protocol-v2, adding support for multivariate and JSON flags.
  - `getFlag(context, key)` and bound `getFlag(key)` return direct values instead of flag wrappers. Reads without a default return Booleans, using `false` when unavailable. Replace `.isEnabled` and `.config` access with direct values.
  - Pass a positional default to read strings, numbers, arrays, or objects. TypeScript infers the return type from the default without generated declarations. Missing values or values of a different top-level type use the default. Pass `null` to accept any JSON value, including null. Nested payload schemas are not validated at runtime.
  - With optional `Flags` registration, TypeScript checks non-null defaults against each flag's value type for local, remote, and bound reads. Named-interface and readonly defaults are supported.
  - Flag reads automatically record checks. Replace flag-level `.track()` calls with the client's separate `track()` API.
  - `getFlags()` and `getFlagsRemote()` return records of direct values; unavailable flags may be `undefined`.
  - `getFlagRemote(key, defaultValue, userId?, companyId?, context?)` now takes the default second, shifting existing user/company arguments one position to the right. Pass `undefined` for a Boolean read with explicit IDs. Bound clients use `getFlagRemote(key, defaultValue?)`.
  - `getFlagDefinitions()` returns `{ flags, segments }` instead of an array.
  - Saved fallback snapshots use a new format; v1 snapshots are not migrated automatically. Regenerate saved snapshots when upgrading. Built-in storage keeps v1 and v2 snapshots separate.
  - `getFlagsForBootstrap()` produces protocol-v2 state. Upgrade Browser/framework consumers to compatible v2 SDKs before using this state; v1 bootstrap consumers are incompatible.
  - Existing synchronization modes, bound contexts, and local overrides remain supported. Overrides and static fallbacks accept direct JSON values.

  Legacy remote configuration is not automatically converted into multivariate flag values.

- 7e5d5a8: Remove the `fallbackFlags` option. Pass a default to each flag read instead, for example `useFlag("huddles", true)` or `getFlag("model", "quick")`; it's returned whenever the flag has no value. On the server, use a fallback provider to keep evaluating flags when Reflag can't be reached.

### Patch Changes

- 49355be: Keep secret flags out of browser data returned by `getFlagsForBootstrap()`, including bound clients. Server-side reads still work, including public flags that depend on secret flags. Remove dependency names from error details sent to the browser.
- 9654308: Replace workspace-only dependency ranges with registry-compatible versions so the published SDKs can be installed outside the monorepo. Keep local workspace linking and the existing v1 OpenFeature dependencies unchanged.
- Updated dependencies [a1bd963]
  - @reflag/flag-evaluation@2.0.1

## 2.0.0-next.3

### Patch Changes

- 49355be: Keep secret flags out of browser data returned by `getFlagsForBootstrap()`, including bound clients. Server-side reads still work, including public flags that depend on secret flags. Remove dependency names from error details sent to the browser.

## 2.0.0-next.2

### Patch Changes

- 9654308: Replace workspace-only dependency ranges with registry-compatible versions so the published SDKs can be installed outside the monorepo. Keep local workspace linking and the existing v1 OpenFeature dependencies unchanged.

## 2.0.0-next.1

### Major Changes

- 521de2f: Adopt protocol-v2, adding support for multivariate and JSON flags.
  - `getFlag(context, key)` and bound `getFlag(key)` return direct values instead of flag wrappers. Reads without a default return Booleans, using `false` when unavailable. Replace `.isEnabled` and `.config` access with direct values.
  - Pass a positional default to read strings, numbers, arrays, or objects. TypeScript infers the return type from the default without generated declarations. Missing values or values of a different top-level type use the default. Pass `null` to accept any JSON value, including null. Nested payload schemas are not validated at runtime.
  - With optional `Flags` registration, TypeScript checks non-null defaults against each flag's value type for local, remote, and bound reads. Named-interface and readonly defaults are supported.
  - Flag reads automatically record checks. Replace flag-level `.track()` calls with the client's separate `track()` API.
  - `getFlags()` and `getFlagsRemote()` return records of direct values; unavailable flags may be `undefined`.
  - `getFlagRemote(key, defaultValue, userId?, companyId?, context?)` now takes the default second, shifting existing user/company arguments one position to the right. Pass `undefined` for a Boolean read with explicit IDs. Bound clients use `getFlagRemote(key, defaultValue?)`.
  - `getFlagDefinitions()` returns `{ flags, segments }` instead of an array.
  - Saved fallback snapshots use a new format; v1 snapshots are not migrated automatically. Regenerate saved snapshots when upgrading. Built-in storage keeps v1 and v2 snapshots separate.
  - `getFlagsForBootstrap()` produces protocol-v2 state. Upgrade Browser/framework consumers to compatible v2 SDKs before using this state; v1 bootstrap consumers are incompatible.
  - Existing synchronization modes, bound contexts, and local overrides remain supported. Overrides and static fallbacks accept direct JSON values.

  The OpenFeature Node provider continues to use Node SDK v1. Legacy remote configuration is not automatically converted into multivariate flag values.

## 1.8.3

### Patch Changes

- d7078e0: Keep the existing Node SDK on evaluator 1.1.2 through the `@reflag/flag-evaluation-v1` npm alias. This preserves its legacy protocol and prevents the evaluator's v2 workspace release from automatically upgrading its dependency before SDK migration.

## 1.8.2

### Patch Changes

- 9d213c0: Use ETags when refreshing flag definitions to avoid downloading and recompiling unchanged flags. Custom HTTP clients can opt in by returning the response ETag.
- Updated dependencies [aa47838]
  - @reflag/flag-evaluation@1.1.2

## 1.8.1

### Patch Changes

- c69ee92: Stop installing process signal handlers and forcing process termination after flushing. This prevents the SDK from interrupting application-managed graceful shutdown, including handlers registered after SDK initialization.

  `batchOptions.flushOnExit` now only flushes automatically on natural event-loop shutdown (`beforeExit`). Applications must await `client.flush()` in their own shutdown hooks to flush before signal-driven termination or an explicit `process.exit()`.

- df37a58: Include non-fatal flag evaluation diagnostics in check events sent by the Node, browser, React, and Vue SDKs, including when flags are evaluated before client initialization.

## 1.8.0

### Minor Changes

- 353d830: Send remote evaluation and browser live-update context as canonical `contextJson`, preserving array-valued context attributes. Browser and React SDK context types now accept JSON-compatible array and object values.

## 1.7.3

### Patch Changes

- 80f2e8f: Fix `CONTAINS` and `NOT_CONTAINS` for array-valued context. `CONTAINS` now checks for an exact, case-sensitive array element; `NOT_CONTAINS` checks its absence. Both use the first comparison value, while `ANY_OF` and `NOT_ANY_OF` continue to support multiple comparison values. Empty arrays do not contain any value.

  Support `IS` for arrays containing exactly one element equal to the comparison value; `IS_NOT` matches all other present arrays, including empty arrays and arrays with duplicate matching elements. Missing fields still fail closed. Scalar equality is unchanged.

  Scalar strings retain case-insensitive substring matching. Supported array equality and membership checks no longer produce `UNSUPPORTED_ARRAY_OPERATOR` warnings in Node SDK flag targeting or config evaluation.

- Updated dependencies [80f2e8f]
  - @reflag/flag-evaluation@1.1.1

## 1.7.2

### Patch Changes

- 385e3f5: Add type-preserving native-array context evaluation with `ANY_OF`, `NOT_ANY_OF`, `SET`, and `NOT_SET` semantics. Unsupported array operators evaluate to false and produce non-fatal diagnostics that the Node SDK surfaces as rate-limited warnings.
- Updated dependencies [385e3f5]
  - @reflag/flag-evaluation@1.1.0

## 1.7.1

### Patch Changes

- Updated dependencies [338e9d2]
  - @reflag/flag-evaluation@1.0.1

## 1.7.0

### Minor Changes

- 5debec5: `getFlagsForBootstrap()` now includes `flagStateVersion` when the Node SDK has received a flag-state version from Reflag:

  ```ts
  type BootstrappedFlags = {
    context: Context;
    flags: RawFlags;
    flagStateVersion?: number;
  };
  ```

  Client SDKs use `flagStateVersion` to keep live flag updates working after bootstrapping. It lets bootstrapped clients avoid redundant refreshes immediately after hydration, ignore stale bootstrapped payloads, and request the newest flag state after a live update.

  The Node SDK now uses Reflag's server push SSE endpoint (`GET https://front.reflag.com/sse/server`) for live flag definition updates instead of `https://pubsub.reflag.com`. If you override `flagsPushUrl`, the SDK opens that URL with the same authenticated streaming GET behavior.

## 1.6.0

### Minor Changes

- 76f4492: Change the default `flagsSyncMode` from `"polling"` to `"push"`.

  New `ReflagClient` instances now subscribe to live SSE flag updates by default unless `flagsSyncMode` is set explicitly. The deprecated `cacheStrategy` option still maps `"periodically-update"` to `"polling"` and `"in-request"` to `"in-request"`.

### Patch Changes

- 27da48f: Fix `BoundReflagClient.bindClient()` so omitted `user`, `company`, and `other` fields preserve the previously bound context instead of being cleared.
- 860024f: Fix `REFLAG_CONFIG_FILE` handling so the SDK loads the config file from the path provided by the environment variable.
- 403226b: Mark `emitEvaluationEvents` as deprecated and note that it no longer has any effect and will be removed in the next major version.
- 7847875: Fix `fallbackProviders.static()` so it returns a valid fallback snapshot that `ReflagClient` accepts during fallback initialization.

## 1.5.1

### Patch Changes

- 0f3450e: Replace the built-in GCS fallback provider's default client dependency with `@googleapis/storage`, removing the deprecated `@google-cloud/storage` dependency and its vulnerable transitive request stack.

## 1.5.0

### Minor Changes

- 403f004: Add a new `flagsSyncMode` option to the Node SDK with three sync strategies: `polling`, `in-request`, and `push`.

  `polling` keeps the existing periodic background refresh behavior, `in-request` refreshes stale flag definitions during request handling, and `push` subscribes to live flag updates over SSE. The new `push` mode lets applications receive flag definition updates immediately as they happen without relying on periodic polling.

### Patch Changes

- 51b4b9c: flush log is now debug instead of info

## 1.4.2

### Patch Changes

- 7f89a47: fix: correctly associate users with companies

## 1.4.1

### Patch Changes

- 32d0ecf: docs: improve override docs

## 1.4.0

### Minor Changes

- dca2bd7: Introduce flag fallback providers

  Add support for `flagsFallbackProvider`, a reliability feature that lets the Node SDK persist the latest successfully fetched flag definitions to fallback storage such as a local file, S3, Redis, or a custom backend.

  Reflag servers remain the primary source of truth. On startup, the SDK still tries to fetch a live snapshot first. If that initial fetch fails, it can load the last saved snapshot from the fallback provider so new processes can still initialize in the exceedingly rare case that Reflag has an outage.

  After successfully fetching updated flag definitions, the SDK saves the latest definitions back through the provider to keep the fallback snapshot up to date.

  This improves service startup reliability and outage recovery without changing normal flag evaluation behavior.

## 1.3.0

### Minor Changes

- e9920bc: improve flag override API for testing
