# @reflag/rest-api-sdk

## 0.4.0

### Minor Changes

- f161d9b: `createFlag` and `updateFlag` accept `ownerEmail` to set a flag's owner by the email of an organization member, as an alternative to `ownerUserId`.

## 0.3.0

### Minor Changes

- 4e7c9ba: Pass exactly one of `flagId` or `flagKey` to `updateFlag`. Keys are case-sensitive. You can enable or disable a Boolean flag in one environment and optionally change its stage in the same request. Pass `targeting: { envId, mode: "everyone" }` or use `"none"` to disable it. Optionally pass `targeting.expectedVersion` to reject stale updates.

  Set `optInEnabled` to `true` or `false` on a public Boolean flag to toggle end-user opt-in across all environments without changing targeting modes or deleting saved memberships.

  Flag list, creation and update responses now include `optInEnabled`. Creation and update responses also include `secret` and optionally `automatedSurveysEnabled`. If you construct these responses in tests, include the new required fields.

## 0.2.0

### Minor Changes

- 87fd6ea: Update the client to the current Management API. Flags now include `flagType` (`boolean` or `multivariate`), and `createFlag` accepts it; flags are Boolean by default. Flag targeting now includes `targetingMode` and `effectiveRules`, the compiled rules that decide whether the flag is on.

## 0.1.0

### Minor Changes

- 2d3e296: Update the generated client to Management API 3.1.0. Add user and company upsert/delete methods, and expose flag-state versions from flag mutations.

## 0.0.4

### Patch Changes

- 5194d99: renamed to Management SDK from REST API SDK

## 0.0.3

### Patch Changes

- 36dea40: fix: update to the 3.0.1 API

  `notifications` now takes a list of notification destinations instead of a boolean: ['slack', 'linearComment'] etc.
