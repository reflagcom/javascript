# Reflag Browser OpenFeature Provider

The official OpenFeature Browser provider for [Reflag.com](https://reflag.com) flag management service.

It uses the Reflag Browser SDK internally and thus allow you to collect [automated feedback surveys](https://github.com/reflagcom/javascript/tree/main/packages/browser-sdk#qualitative-feedback)
when people use your flag as well as tracking which customers use which features.

If you're using React, you'll be better off with the [Reflag React SDK](https://github.com/reflagcom/javascript/blob/main/packages/react-sdk/README.md) or the [OpenFeature React SDK](https://openfeature.dev/docs/reference/technologies/client/web/react/).

See the `example` folder for how to use the OpenFeature React SDK with Next.js.

## Installation

The OpenFeature SDK is required as peer dependency.

The minimum required version of `@openfeature/web-sdk` currently is `1.0`.

```shell
npm install @openfeature/web-sdk @reflag/openfeature-browser-provider
```

## Migrating from Bucket OpenFeature SDK

If you have been using the Bucket SDKs, the following list will help you migrate to Reflag SDK:

- `Bucket*` classes, and types have been renamed to `Reflag*` (e.g. `BucketClient` is now `ReflagClient`)
- The `fallbackFeatures` property in client constructor and configuration files has been renamed to `fallbackFlags`
- `featureKey` has been renamed to `flagKey` in all methods that accepts that argument
- The SDKs will not emit `evaluate` and `evaluate-config` events anymore
- The new cookies that are stored in the client's browser are now `reflag-*` prefixed instead og `bucket-*`

If you are running with strict Content Security Policies active on your website, you will need change them as follows:

- `connect-src https://front.bucket.co` to `connect-src https://front.reflag.com`

Finally, if you have customized the look & feel of the Feedback component, update `--bucket-feedback-*` CSS classes to `--reflag-feedback-*`

## Sample initialization

```ts
import { ReflagBrowserSDKProvider } from "@reflag/openfeature-browser-provider";
import { OpenFeature } from "@openfeature/web-sdk";

// initialize provider
const publishableKey = "<your-reflag-publishable-key>";

const reflagProvider = new ReflagBrowserSDKProvider({ publishableKey });

// set open feature provider and get client
await OpenFeature.setProviderAndWait(reflagProvider);
const client = OpenFeature.getClient();

// use client
const boolValue = client.getBooleanValue("huddles", false);

// read a multivariate flag's value
const feedbackConfig = client.getObjectValue("ask-feedback", {
  question: "How are you enjoying this feature?",
});
```

Initializing the Reflag Browser Provider will
also initialize [automatic feedback surveys](https://github.com/reflagcom/javascript/tree/main/packages/browser-sdk#qualitative-feedback).

## Flag resolution methods

The provider reads flags with Reflag SDK v2. Boolean flags resolve with `getBooleanValue()`. Multivariate flags resolve with the method that matches their value's JSON type.

```ts
client.getBooleanValue("huddles", false); // a Boolean flag
client.getStringValue("model", "quick"); // a multivariate flag with string values
client.getNumberValue("max-participants", 10); // ... with number values
client.getObjectValue("huddle-settings", { maxParticipants: 10 }); // ... with object or array values
```

All methods:

- return the flag's value with `TARGETING_MATCH`. In the Browser provider, `variant` is the key of the selected variant;
- return your default with `DEFAULT` if the flag has no value;
- return your default with `FLAG_NOT_FOUND` if the flag doesn't exist;
- return your default with `TYPE_MISMATCH` if the value has a different JSON type from your default. Pass `null` to `getObjectValue()` to accept any JSON value;
- return your default with `PROVIDER_NOT_READY` before the provider is initialized.

Each evaluation records one check in Reflag.

## Migrating from provider 1.x

Version 2 of the provider uses Reflag SDK v2 instead of v1.

- `getStringValue()` and `getObjectValue()` read a multivariate flag's value instead of a Boolean flag's Remote config key and payload. Move Remote config to a multivariate flag first. See [Migrating from Remote config](https://docs.reflag.com/product-handbook/multivariate-flags#migrating-from-remote-config).
- `getNumberValue()` now works for multivariate flags with number values.
- A Boolean read of a multivariate flag returns your default with `TYPE_MISMATCH`.
- The `fallbackFlags` option is removed. See the SDK v2 [migration guide](https://docs.reflag.com/supported-languages/migrating-from-v1).

## Context

To convert the OpenFeature context to a Reflag appropriate context
pass a translation function along to the `ReflagBrowserSDKProvider` constructor
like so:

```ts
import { ReflagBrowserSDKProvider } from "@reflag/openfeature-browser-provider";
import { EvaluationContext, OpenFeature } from "@openfeature/web-sdk";

// initialize provider
const publishableKey = "<your-reflag-publishable-key>";

// this converts the context to a Reflag compatible context
// adapt it to fit your need
const contextTranslator = (context?: EvaluationContext) => {
  return {
    user: {
      id: context.targetingKey ?? context["userId"],
      email: context["email"]?.toString(),
      name: context["name"]?.toString(),
      avatar: context["avatar"]?.toString(),
      country: context["country"]?.toString(),
    },
    company: {
      id: context["companyId"],
      name: context["companyName"]?.toString(),
      avatar: context["companyAvatar"]?.toString(),
      plan: context["companyPlan"]?.toString(),
    },
  };
};

const reflagOpenFeatureProvider = new ReflagBrowserSDKProvider({
  publishableKey,
  contextTranslator,
});
```

To update the context, call `OpenFeature.setContext(myNewContext);`

```ts
await OpenFeature.setContext({ userId: "my-key" });
```

## Tracking flag usage

The Reflag OpenFeature Provider supports the OpenFeature tracking API
natively.

```ts
import { ReflagBrowserSDKProvider } from "@reflag/openfeature-browser-provider";
import { OpenFeature } from "@openfeature/web-sdk";

// initialize provider
const publishableKey = "<your-reflag-publishable-key>";

const reflagProvider = new ReflagBrowserSDKProvider({ publishableKey });

// set OpenFeature provider and get client
await OpenFeature.setProviderAndWait(reflagProvider);
const client = OpenFeature.getClient();

// use client to send an event when user uses a flag
client.track("huddles");
```

## License

> MIT License
> Copyright (c) 2025 Bucket ApS
