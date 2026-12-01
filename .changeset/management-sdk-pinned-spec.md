---
"@reflag/management-sdk": minor
---

Update the client to the current Management API. Flags now include `flagType` (`boolean` or `multivariate`), and `createFlag` accepts it; flags are Boolean by default. Flag targeting now includes `targetingMode` and `effectiveRules`, the compiled rules that decide whether the flag is on.
