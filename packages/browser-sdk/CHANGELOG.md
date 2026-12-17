# @reflag/browser-sdk

## 2.2.0

### Minor Changes

- 36b4277: Subscribe to `flagUpdated` to receive each initial flag after local overrides, then only additions, removals and JSON value changes. The event carries `{ key, flag }`, with `flag` undefined on removal. Use `flagsUpdated` for the full results, including metadata changes. Errors in flag, opt-in loading and client state listeners are now logged instead of interrupting other listeners or initialization.

  In React and React Native, `useFlag()` and `useFlagSuspense()` no longer rerender or record checks for unrelated flag updates or changes to evaluation metadata alone. The next read uses the latest selection.

## 2.1.1

### Patch Changes

- 64aa0ca: Call `onAfterSubmit` once per feedback form, including when a user saves a score and closes without pressing Send. Closing after Send does not repeat the callback, and closing during a save waits for it to finish. Close-only callbacks include the latest saved score and an empty comment, never an unsubmitted comment draft. Replacing a form also closes the previous response. Applies to both automated surveys and manually requested feedback.
- 64aa0ca: Treat unsuccessful feedback form submissions as errors instead of showing success and invoking `onAfterSubmit` with unsaved feedback. Applies to manual and automated forms, and allows retrying Send.
- 64aa0ca: Use `fetch` keepalive for feedback submissions so the browser can finish sending them during navigation. Large submissions and requests over the SDK's keepalive limits still use normal fetch. This does not guarantee delivery or run callbacks after the page unloads.

## 2.1.0

### Minor Changes

- 954f6db: Browser and framework SDKs ignore rule-by-rule evaluation traces. The deprecated `getFlagResults().<flag>.ruleResults` array is now empty, and browser check events no longer include `evalRuleResults`. Flag values, variant and source version IDs, and evaluation errors are unchanged. Browser and Node bootstrap snapshots still include an empty `ruleResults` array for older v2 readers. Node evaluation results and check events are unchanged.

### Patch Changes

- 0dafcd5: Return smaller, JSON-safe bootstrap snapshots that remain compatible with existing v2 clients. Updated clients also accept bootstrap snapshots without `ruleResults`; flag values and exposure tracking are unchanged.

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

- 56bedb7: Opt-in entries from `getOptInFlags()` now have a Boolean `value` instead of `isEnabled`. The deprecated `getFeatures()` alias is removed; use `getFlags()`.
- 7e5d5a8: Remove the `fallbackFlags` option. Pass a default to each flag read instead, for example `useFlag("huddles", true)` or `getFlag("model", "quick")`; it's returned whenever the flag has no value. On the server, use a fallback provider to keep evaluating flags when Reflag can't be reached.

### Patch Changes

- c4b6b44: Start automatic feedback surveys when a user ID is first set after the client was created without one, for example with `setContext()` or `updateUser()` after sign-in. Previously, surveys only worked if the client was created with a user. The OpenFeature Browser provider now updates its client's context instead of starting a new client when the first user ID arrives.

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

## 1.7.4

### Patch Changes

- 0840683: Avoid reporting `CLIENT_NOT_INITIALIZED` when a flag is evaluated from the initial flag state while client initialization is completing.

## 1.7.3

### Patch Changes

- e8a0e10: Unsubscribe toolbar flag listeners when the toolbar is unmounted or switches clients.

## 1.7.2

### Patch Changes

- 4649418: Preserve the response body returned by `setOptIn()` on HTTP errors so callers can read error details. Clarify opt-in loading, retry, and mutation result handling in the SDK documentation.

## 1.7.1

### Patch Changes

- df37a58: Include non-fatal flag evaluation diagnostics in check events sent by the Node, browser, React, and Vue SDKs, including when flags are evaluated before client initialization.

## 1.7.0

### Minor Changes

- 353d830: Send remote evaluation and browser live-update context as canonical `contextJson`, preserving array-valued context attributes. Browser and React SDK context types now accept JSON-compatible array and object values.

## 1.6.1

### Patch Changes

- 879f8d9: Fix React and Vue opt-in flag keys to respect generated flag types, and return reliable loading state from `useOptInFlags()` while bootstrapped clients fetch opt-in metadata. React's hook also supports Suspense.

## 1.6.0

### Minor Changes

- 7f51b4a: Add end-user opt-in helpers for listing opt-in-enabled flags and setting whether the current user or company has opted into a flag. Bootstrapped clients refresh missing browser opt-in metadata on demand when opt-in flags are requested.

## 1.5.4

### Patch Changes

- 0d27577: Pass `credentials: "include"` through to EventSource connections so live updates and feedback SSE can include cookies when proxying through an authenticated backend.

## 1.5.3

### Patch Changes

- 04ea32c: Start flushing queued user and company updates immediately when `updateUser` or `updateCompany` changes identity context.

## 1.5.2

### Patch Changes

- 7939e31: Handle SecurityError when browser storage access is denied.

## 1.5.1

### Patch Changes

- 6e4aa8f: Fix auto feedback by attach the current browser SDK context to the `/sse/client` connection.

## 1.5.0

### Minor Changes

- 5debec5: Add `enableLiveFlagUpdates` support. When enabled, the browser SDK subscribes to live flag changes from the Reflag servers. The browser SDK keeps live flag updates disabled by default.

  The browser SDK now accepts `bootstrappedState` with `{ context, flags, flagStateVersion? }`. `flagStateVersion` lets bootstrapped clients avoid redundant refreshes immediately after hydration, ignore stale bootstrapped payloads, and request the newest flag state after a live update. Existing `bootstrappedFlags` usage still works for initial rendering, but live updates after bootstrapping require `flagStateVersion`; if it is missing, the client warns and disables live updates for that client.

  Browser SSE now uses `apiBaseUrl` by default, which points to `https://front.reflag.com` unless overridden. Live flag updates and feedback notifications now share `https://front.reflag.com`, so default CSP setups only need to allow `connect-src https://front.reflag.com` instead of `https://livemessaging.bucket.co`. `sseBaseUrl` remains available as an override if you need a separate SSE host.
