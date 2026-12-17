# @reflag/react-sdk

## 2.2.0

### Minor Changes

- 36b4277: Subscribe to `flagUpdated` to receive each initial flag after local overrides, then only additions, removals and JSON value changes. The event carries `{ key, flag }`, with `flag` undefined on removal. Use `flagsUpdated` for the full results, including metadata changes. Errors in flag, opt-in loading and client state listeners are now logged instead of interrupting other listeners or initialization.

  In React and React Native, `useFlag()` and `useFlagSuspense()` no longer rerender or record checks for unrelated flag updates or changes to evaluation metadata alone. The next read uses the latest selection.

### Patch Changes

- Updated dependencies [36b4277]
  - @reflag/browser-sdk@2.2.0

## 2.1.0

### Minor Changes

- 954f6db: Browser and framework SDKs ignore rule-by-rule evaluation traces. The deprecated `getFlagResults().<flag>.ruleResults` array is now empty, and browser check events no longer include `evalRuleResults`. Flag values, variant and source version IDs, and evaluation errors are unchanged. Browser and Node bootstrap snapshots still include an empty `ruleResults` array for older v2 readers. Node evaluation results and check events are unchanged.

### Patch Changes

- 0dafcd5: Return smaller, JSON-safe bootstrap snapshots that remain compatible with existing v2 clients. Updated clients also accept bootstrap snapshots without `ruleResults`; flag values and exposure tracking are unchanged.
- Updated dependencies [954f6db]
- Updated dependencies [0dafcd5]
  - @reflag/browser-sdk@2.1.0

## 2.0.0

### Major Changes

- 1716cae: Adopt protocol-v2, adding support for multivariate and JSON flags in Browser, React and Vue.
  - Browser `getFlag()` and React `useFlag()` return direct values instead of flag wrappers. Vue `useFlag()` returns a ref to the direct value. Replace `.isEnabled` and `.config` access with direct values, using `.value` for Vue refs in script.
  - Reads without a default return Booleans, using `false` when unavailable. Pass a positional default to read strings, numbers, arrays, or objects, with TypeScript inferring the return type. Missing values or values of a different top-level type use the default. Pass `null` to accept any JSON value, including null. Nested payload schemas are not validated at runtime.
  - React and Vue's optional `Flags` registration checks non-null defaults against each flag's value type, including React Suspense reads. Named-interface and readonly defaults are supported across Browser, React and Vue without losing their inferred value types.
  - React `useFlag()` never suspends. Replace `useFlag(key, { suspense: true })` with `useFlagSuspense(key)` to wait for initialization. Use `useIsLoading()` for loading state; existing provider and `useOptInFlags` Suspense options continue to control opt-in loading only.
  - Flag reads automatically record checks. Replace flag-level `.track()` and `.requestFeedback()` calls with the client's separate methods or the framework's tracking and feedback hooks/composables.
  - Browser `getFlags()` returns a record of direct values; unavailable flags may be `undefined`. Use `getFlagResults()` for diagnostic access without recording checks.
  - Bootstrap data must come from Node SDK v2 and be consumed by matching v2 SDKs. Legacy v1 payloads are incompatible. Replace the Browser client's `bootstrappedFlags` option with `bootstrappedState` and pass the complete bootstrap payload.
  - Overrides accept direct JSON values: `undefined` clears an override, while `null` is a value. Saved v1 caches and overrides are not reused.
  - Bootstrapped clients load opt-in metadata when requested, without replacing server-provided flag values. Successful opt-in changes update both membership and flag values.

  Legacy remote configuration is not automatically converted into multivariate flag values.

- 56bedb7: `useOptInFlags()` now returns `setOptIn` along with `flags` and `isLoading`. `useSetOptIn()` still works but is deprecated. Opt-in entries now have a Boolean `value` instead of `isEnabled`. The deprecated `useFeature()` alias is removed from React and React Native; use `useFlag()`.
- 7e5d5a8: Remove the `fallbackFlags` option. Pass a default to each flag read instead, for example `useFlag("huddles", true)` or `getFlag("model", "quick")`; it's returned whenever the flag has no value. On the server, use a fallback provider to keep evaluating flags when Reflag can't be reached.

### Patch Changes

- 9654308: Replace workspace-only dependency ranges with registry-compatible versions so the published SDKs can be installed outside the monorepo. Keep local workspace linking and the existing v1 OpenFeature dependencies unchanged.
- Updated dependencies [c4b6b44]
- Updated dependencies [1716cae]
- Updated dependencies [56bedb7]
- Updated dependencies [7e5d5a8]
  - @reflag/browser-sdk@2.0.0

## 2.0.0-next.2

### Patch Changes

- 9654308: Replace workspace-only dependency ranges with registry-compatible versions so the published SDKs can be installed outside the monorepo. Keep local workspace linking and the existing v1 OpenFeature dependencies unchanged.

## 2.0.0-next.1

### Major Changes

- 1716cae: Adopt protocol-v2, adding support for multivariate and JSON flags in Browser, React and Vue.
  - Browser `getFlag()` and React `useFlag()` return direct values instead of flag wrappers. Vue `useFlag()` returns a ref to the direct value. Replace `.isEnabled` and `.config` access with direct values, using `.value` for Vue refs in script.
  - Reads without a default return Booleans, using `false` when unavailable. Pass a positional default to read strings, numbers, arrays, or objects, with TypeScript inferring the return type. Missing values or values of a different top-level type use the default. Pass `null` to accept any JSON value, including null. Nested payload schemas are not validated at runtime.
  - React and Vue's optional `Flags` registration checks non-null defaults against each flag's value type, including React Suspense reads. Named-interface and readonly defaults are supported across Browser, React and Vue without losing their inferred value types.
  - React `useFlag()` never suspends. Replace `useFlag(key, { suspense: true })` with `useFlagSuspense(key)` to wait for initialization. Use `useIsLoading()` for loading state; existing provider and `useOptInFlags` Suspense options continue to control opt-in loading only.
  - Flag reads automatically record checks. Replace flag-level `.track()` and `.requestFeedback()` calls with the client's separate methods or the framework's tracking and feedback hooks/composables.
  - Browser `getFlags()` returns a record of direct values; unavailable flags may be `undefined`. Use `getFlagResults()` for diagnostic access without recording checks.
  - Bootstrap data must come from Node SDK v2 and be consumed by matching v2 SDKs. Legacy v1 payloads are incompatible. Replace the Browser client's `bootstrappedFlags` option with `bootstrappedState` and pass the complete bootstrap payload.
  - Overrides accept direct JSON values: `undefined` clears an override, while `null` is a value. Saved v1 caches and overrides are not reused.
  - Bootstrapped clients load opt-in metadata when requested, without replacing server-provided flag values. Successful opt-in changes update both membership and flag values.

  The OpenFeature Browser provider continues to use Browser SDK v1. Legacy remote configuration is not automatically converted into multivariate flag values.

### Patch Changes

- Updated dependencies [1716cae]
  - @reflag/browser-sdk@2.0.0-next.1

## 1.7.4

### Patch Changes

- Updated dependencies [0840683]
  - @reflag/browser-sdk@1.7.4

## 1.7.3

### Patch Changes

- Updated dependencies [e8a0e10]
  - @reflag/browser-sdk@1.7.3

## 1.7.2

### Patch Changes

- Updated dependencies [4649418]
  - @reflag/browser-sdk@1.7.2

## 1.7.1

### Patch Changes

- df37a58: Include non-fatal flag evaluation diagnostics in check events sent by the Node, browser, React, and Vue SDKs, including when flags are evaluated before client initialization.
- Updated dependencies [df37a58]
  - @reflag/browser-sdk@1.7.1

## 1.7.0

### Minor Changes

- 353d830: Send remote evaluation and browser live-update context as canonical `contextJson`, preserving array-valued context attributes. Browser and React SDK context types now accept JSON-compatible array and object values.

### Patch Changes

- Updated dependencies [353d830]
  - @reflag/browser-sdk@1.7.0

## 1.6.2

### Patch Changes

- 127ac7f: Prevent `useOptInFlags()` from missing a flag update that finishes between render and event subscription.

## 1.6.1

### Patch Changes

- 879f8d9: Fix React and Vue opt-in flag keys to respect generated flag types, and return reliable loading state from `useOptInFlags()` while bootstrapped clients fetch opt-in metadata. React's hook also supports Suspense.
- Updated dependencies [879f8d9]
  - @reflag/browser-sdk@1.6.1

## 1.6.0

### Minor Changes

- 7f51b4a: Add end-user opt-in helpers for listing opt-in-enabled flags and setting whether the current user or company has opted into a flag. Bootstrapped clients refresh missing browser opt-in metadata on demand when opt-in flags are requested.
- 6da4faf: Add Suspense support for `useFlag` while flags are loading via provider-level and per-hook `suspense` options.

### Patch Changes

- Updated dependencies [7f51b4a]
  - @reflag/browser-sdk@1.6.0

## 1.5.5

### Patch Changes

- a95972c: Avoid loading state during bootstrapped initialization

## 1.5.4

### Patch Changes

- 0d27577: Pass `credentials: "include"` through to EventSource connections so live updates and feedback SSE can include cookies when proxying through an authenticated backend.
- Updated dependencies [0d27577]
  - @reflag/browser-sdk@1.5.4

## 1.5.3

### Patch Changes

- 04ea32c: Prevent provider re-renders with unchanged context props from resetting user or company attributes applied via `useUpdateUser` and `useUpdateCompany`.
- Updated dependencies [04ea32c]
  - @reflag/browser-sdk@1.5.3

## 1.5.2

### Patch Changes

- 7939e31: Handle SecurityError when browser storage access is denied.
- Updated dependencies [7939e31]
  - @reflag/browser-sdk@1.5.2

## 1.5.1

### Patch Changes

- 6e4aa8f: Fix auto feedback by attach the current browser SDK context to the `/sse/client` connection.
- Updated dependencies [6e4aa8f]
  - @reflag/browser-sdk@1.5.1

## 1.5.0

### Minor Changes

- 5debec5: The React SDK now includes an `enableLiveFlagUpdates` config option, which defaults to `true`. When enabled, the SDK subscribes to live flag changes from the Reflag servers.

  `ReflagBootstrappedProvider` keeps its existing `flags` prop, and that prop now accepts the full object returned by `@reflag/node-sdk`'s `getFlagsForBootstrap()`: `{ context, flags, flagStateVersion? }`.

  This is backwards compatible for initial rendering: existing bootstrapped payloads shaped as `{ context, flags }` still initialize the SDK. Live flag updates after bootstrapping require `flagStateVersion`; if it is missing, the client warns and disables live updates for that bootstrapped client.

  Live flag updates and feedback notifications now use `https://front.reflag.com` by default, so default CSP setups only need to allow `connect-src https://front.reflag.com` instead of `https://livemessaging.bucket.co`.

### Patch Changes

- Updated dependencies [5debec5]
  - @reflag/browser-sdk@1.5.0

## 1.4.8

### Patch Changes

- 8bc9130: Relaxed types for bootstrapping
