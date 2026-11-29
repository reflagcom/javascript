---
"@reflag/react-sdk": major
"@reflag/vue-sdk": major
"@reflag/react-native-sdk": major
---

`useOptInFlags()` now returns `setOptIn` along with `flags` and `isLoading`. `useSetOptIn()` still works but is deprecated. Opt-in entries now include the flag's `value` instead of `isEnabled`. The deprecated `useFeature()` alias is removed from React and React Native; use `useFlag()`.
