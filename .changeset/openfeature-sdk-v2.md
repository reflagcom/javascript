---
"@reflag/openfeature-browser-provider": major
"@reflag/openfeature-node-provider": major
---

Use Reflag SDK v2. Boolean flags resolve with `getBooleanValue()`, and multivariate flags resolve with the method that matches their value's type: `getStringValue()`, `getNumberValue()` or `getObjectValue()`. String and object reads no longer return a Boolean flag's Remote config key or payload; move Remote config to a multivariate flag first. Number reads now work. A read returns your default with `TYPE_MISMATCH` when the value has a different JSON type, and with `DEFAULT` when the flag has no value. The Browser provider reports the selected variant's key as `variant`, and updates the client's context on context changes instead of creating a new client.
