---
"@reflag/browser-sdk": minor
"@reflag/react-sdk": minor
"@reflag/react-native-sdk": minor
"@reflag/vue-sdk": minor
---

Subscribe to `flagUpdated` to receive each initial flag after local overrides, then only additions, removals and JSON value changes. The event carries `{ key, flag }`, with `flag` undefined on removal. Use `flagsUpdated` for the full results, including metadata changes. Errors in flag, opt-in loading and client state listeners are now logged instead of interrupting other listeners or initialization.

In React and React Native, `useFlag()` and `useFlagSuspense()` no longer rerender or record checks for unrelated flag updates or changes to evaluation metadata alone. The next read uses the latest selection.
