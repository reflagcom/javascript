# @reflag/rest-api-sdk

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
