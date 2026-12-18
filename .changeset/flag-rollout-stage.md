---
"@reflag/management-sdk": minor
---

Pass exactly one of `flagId` or `flagKey` to `updateFlag`. Keys are case-sensitive. You can enable or disable a Boolean flag in one environment and optionally change its stage in the same request. Pass `targeting: { envId, mode: "everyone" }` or use `"none"` to disable it. Optionally pass `targeting.expectedVersion` to reject stale updates.

Set `optInEnabled` to `true` or `false` on a public Boolean flag to toggle end-user opt-in across all environments without changing targeting modes or deleting saved memberships.

Flag list, creation and update responses now include `optInEnabled`. Creation and update responses also include `secret` and optionally `automatedSurveysEnabled`. If you construct these responses in tests, include the new required fields.
