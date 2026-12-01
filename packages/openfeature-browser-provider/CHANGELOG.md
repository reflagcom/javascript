# @reflag/openfeature-browser-provider

## 2.0.0

### Major Changes

- 347d4d5: Use Reflag SDK v2. Boolean flags resolve with `getBooleanValue()`, and multivariate flags resolve with the method that matches their value's type: `getStringValue()`, `getNumberValue()` or `getObjectValue()`. String and object reads no longer return a Boolean flag's Remote config key or payload; move Remote config to a multivariate flag first. Number reads now work. A read returns your default with `TYPE_MISMATCH` when the value has a different JSON type, and with `DEFAULT` when the flag has no value. The Browser provider reports the selected variant's key as `variant`, and updates the client's context on context changes instead of creating a new client.

### Patch Changes

- c4b6b44: Start automatic feedback surveys when a user ID is first set after the client was created without one, for example with `setContext()` or `updateUser()` after sign-in. Previously, surveys only worked if the client was created with a user. The OpenFeature Browser provider now updates its client's context instead of starting a new client when the first user ID arrives.
- Updated dependencies [c4b6b44]
- Updated dependencies [1716cae]
- Updated dependencies [56bedb7]
- Updated dependencies [7e5d5a8]
  - @reflag/browser-sdk@2.0.0

## 1.3.17

### Patch Changes

- Updated dependencies [0840683]
  - @reflag/browser-sdk@1.7.4

## 1.3.16

### Patch Changes

- Updated dependencies [e8a0e10]
  - @reflag/browser-sdk@1.7.3

## 1.3.15

### Patch Changes

- Updated dependencies [4649418]
  - @reflag/browser-sdk@1.7.2

## 1.3.14

### Patch Changes

- Updated dependencies [df37a58]
  - @reflag/browser-sdk@1.7.1

## 1.3.13

### Patch Changes

- Updated dependencies [353d830]
  - @reflag/browser-sdk@1.7.0

## 1.3.12

### Patch Changes

- Updated dependencies [879f8d9]
  - @reflag/browser-sdk@1.6.1

## 1.3.11

### Patch Changes

- Updated dependencies [7f51b4a]
  - @reflag/browser-sdk@1.6.0

## 1.3.10

### Patch Changes

- 0d27577: Pass `credentials: "include"` through to EventSource connections so live updates and feedback SSE can include cookies when proxying through an authenticated backend.
- Updated dependencies [0d27577]
  - @reflag/browser-sdk@1.5.4

## 1.3.9

### Patch Changes

- Updated dependencies [04ea32c]
  - @reflag/browser-sdk@1.5.3

## 1.3.8

### Patch Changes

- 7939e31: Handle SecurityError when browser storage access is denied.
- Updated dependencies [7939e31]
  - @reflag/browser-sdk@1.5.2

## 1.3.7

### Patch Changes

- Updated dependencies [6e4aa8f]
  - @reflag/browser-sdk@1.5.1

## 1.3.6

### Patch Changes

- Updated dependencies [5debec5]
  - @reflag/browser-sdk@1.5.0
