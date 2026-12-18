---
"@reflag/management-sdk": minor
---

Use `updateFlag` to enable or disable a Boolean flag in one environment and optionally change its stage in the same request. Pass `targeting: { envId, mode: "everyone" }` or use `"none"` to disable it. Set `targeting.expectedVersion` to reject stale updates. The `flagId` parameter also accepts `key:<flagKey>`.

Flag creation and update responses now include `secret` and optionally `automatedSurveysEnabled`. If you construct these responses in tests, include `secret` in the flag object.
