---
"@reflag/browser-sdk": minor
"@reflag/react-sdk": minor
"@reflag/react-native-sdk": minor
"@reflag/vue-sdk": minor
"@reflag/node-sdk": patch
---

Browser and framework SDKs ignore rule-by-rule evaluation traces. The deprecated `getFlagResults().<flag>.ruleResults` array is now empty, and browser check events no longer include `evalRuleResults`. Flag values, variant and source version IDs, and evaluation errors are unchanged. Browser and Node bootstrap snapshots still include an empty `ruleResults` array for older v2 readers. Node evaluation results and check events are unchanged.
