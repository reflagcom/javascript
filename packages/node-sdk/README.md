# Reflag Node.js SDK

Node.js, JavaScript/TypeScript client for [Reflag.com](https://reflag.com).

Reflag supports flag toggling, tracking flag usage, collecting feedback on features, and [multivariate flags](#multivariate-flags) that return strings, numbers or JSON objects.

## Installation

Install using your favorite package manager:

{% tabs %}
{% tab title="npm" %}

```sh
npm i @reflag/node-sdk
```

{% endtab %}

{% tab title="yarn" %}

```sh
yarn add @reflag/node-sdk
```

{% endtab %}

{% tab title="bun" %}

```sh
bun add @reflag/node-sdk
```

{% endtab %}

{% tab title="pnpm" %}

```sh
pnpm add @reflag/node-sdk
```

{% endtab %}

{% tab title="deno" %}

```sh
deno add npm:@reflag/node-sdk
```

{% endtab %}
{% endtabs %}

Other supported languages/frameworks are in the [Supported languages](https://docs.reflag.com/quickstart/supported-languages) documentation pages.

You can also [use the HTTP API directly](https://docs.reflag.com/api/http-api)

## Basic usage

To get started you need to obtain your secret key from the [environment settings](https://app.reflag.com/env-current/settings/app-environments)
in Reflag.

Reflag will load settings through the various environment variables automatically (see [Configuring](#configuring) below).

1. Find the Reflag secret key for your development environment under [environment settings](https://app.reflag.com/env-current/settings/app-environments) in Reflag.
2. Set `REFLAG_SECRET_KEY` in your `.env` file
3. Create a `reflag.ts` file containing the following:

```typescript
import { ReflagClient } from "@reflag/node-sdk";

// Create a new instance of the client with the secret key. Additional options
// are available, such as supplying a logger and other custom properties.
//
// We recommend that only one global instance of `client` should be created
// to avoid multiple round-trips to our servers.
export const reflagClient = new ReflagClient();

// Initialize the client and begin fetching flag targeting definitions.
// You must call this method prior to any calls to `getFlags()`,
// otherwise an empty object will be returned.
reflagClient.initialize().then(() => {
  console.log("Reflag initialized!");
});
```

Once the client is initialized, you can obtain a flag's value, which for a
Boolean flag indicates whether the flag is targeted for this user/company:

> [!IMPORTANT]
> If `user.id` is not given, the whole `user` object is ignore. Similarly, without `company.id` the `company` object is ignored.

```typescript
// configure the client
const boundClient = reflagClient.bindClient({
  user: {
    id: "john_doe",
    name: "John Doe",
    email: "john@acme.com",
    avatar: "https://example.com/users/jdoe",
  },
  company: {
    id: "acme_inc",
    name: "Acme, Inc.",
    avatar: "https://example.com/companies/acme",
  },
});

// get the huddle flag using company, user and custom context to
// evaluate the targeting. Returns `true` or `false`.
const isEnabled = boundClient.getFlag("huddle");

if (isEnabled) {
  // this is your flag gated code ...
  // send an event when the flag is used. By default Reflag expects
  // event names to align with the flag keys:
  boundClient.track("huddle");

  // read a multivariate flag by passing a default. The default is
  // returned if the flag is missing or has a different type.
  const provider = boundClient.getFlag("huddle-provider", "meet");
  if (provider === "zoom") {
    // this code will run if the flag's value is "zoom"
  }

  // CAUTION: if you plan to use the event for automated feedback surveys
  // call `flush` immediately after `track`. It can optionally be awaited
  // to guarantee the sent happened.
  boundClient.flush();
}
```

With the root client, pass the context as the first argument instead: `reflagClient.getFlag(context, "huddle")`.

You can also use the `getFlags()` method which returns a map of all flag values:

```typescript
// get the current flags (uses company, user and custom context to
// evaluate the flags).
const flags = boundClient.getFlags();
const bothEnabled = flags.huddle === true && flags.voiceHuddle === true;
```

Each `getFlag()` read records a `check` event, and `getFlags()` records one for every flag it returns.

## High performance flag targeting

The SDK contacts the Reflag servers when you call `initialize()`
and downloads the flags with their targeting rules.
These rules are then matched against the user/company information you provide
to `getFlags()` (or through `bindClient(..).getFlags()`). That means the
`getFlags()` call does not need to contact the Reflag servers once
`initialize()` has completed. By default, `ReflagClient` uses
`flagsSyncMode: "push"`, which keeps targeting rules up to date via live SSE
updates. You can switch `flagsSyncMode` to `polling` for periodic background
refreshes or `in-request` for request-driven refreshes instead.

### Batch Operations

The SDK automatically batches operations like user/company updates and flag tracking events to minimize API calls.
The batch buffer is configurable through the client options:

```typescript
const client = new ReflagClient({
  batchOptions: {
    maxSize: 100, // Maximum number of events to batch
    intervalMs: 10000, // Flush interval in milliseconds (default: 10000)
  },
});
```

You can manually flush the batch buffer at any time:

```typescript
await client.flush();
```

> [!TIP]
> It's recommended to call `flush()` before your application shuts down to ensure all events are sent.

### Rate Limiting

The SDK includes automatic rate limiting for flag events to prevent overwhelming the API.
Rate limiting is applied per unique combination of flag key and evaluation context.
This behavior is built in and does not currently require configuration.

### Flag definitions

Flag definitions include the rules needed to determine which flags should be enabled and which values should be applied to any given user/company.
Flag definitions are automatically fetched when calling `initialize()`.
They are then cached and refreshed in the background. Ordinary refreshes use
ETags to avoid downloading unchanged definitions. A `304 Not Modified` response
keeps the cached definitions and resets their freshness without recompiling
rules or writing a new fallback snapshot. Initial fetches and refreshes with a
`waitForVersion` target remain unconditional. When a fallback provider is
configured, the SDK retains the ETag only after the snapshot is saved
successfully. A failed or pending save keeps ordinary refreshes unconditional
so persistence can recover, without delaying flag availability.

Custom HTTP clients can enable this optimization by returning the exact ETag
value in `HttpClientResponse.etag` and returning 304 responses with
`body: undefined`. Clients that omit the ETag continue using full fetches.

It's also possible to get the currently in use flag definitions:

```typescript
import fs from "fs";

const client = new ReflagClient();

const flagDefs = client.getFlagDefinitions();
// {
//   flags: [{ key: "huddle", ... }],
//   segments: [...]
// }
```

`getFlagDefinitions()` returns the flags together with the segments their rules refer to.

### Fallback provider

`flagsFallbackProvider` is a reliability feature that lets the SDK persist the latest successfully fetched raw flag definitions to fallback storage such as a local file, Redis, S3, GCS, or a custom backend.

> [!NOTE]
>
> `fallbackFlags` has been removed. Use `flagsFallbackProvider` for startup fallback and outage recovery, and pass a default to each read.
> `flagsFallbackProvider` is not used in offline mode.

#### How it works

Reflag servers remain the primary source of truth. On `initialize()`, the SDK always tries to fetch a live copy of the flag definitions first, and it continues refreshing those definitions from the Reflag servers over time.

If that initial live fetch fails, the SDK can call `flagsFallbackProvider.load()` and start with the last saved snapshot instead. This is mainly useful for cold starts in the exceedingly rare case that Reflag has an outage.

If Reflag becomes unavailable after the SDK has already initialized successfully, the SDK keeps using the last successfully fetched definitions it already has in memory. In other words, the fallback provider is mainly what helps future processes start, not what keeps an already running process alive.

After successfully fetching updated flag definitions, the SDK calls `flagsFallbackProvider.save()` to keep the stored snapshot up to date.

Typical reliability flow:

1. The SDK starts and tries to fetch live flag definitions from Reflag.
2. If that succeeds, those definitions are used immediately and the SDK continues operating normally.
3. After successfully fetching updated flag definitions, the SDK saves the latest snapshot through the fallback provider so a recent copy is available if needed later.
4. If a future process starts while Reflag is unavailable, it can load the last saved snapshot from the fallback provider and still initialize.
5. Once Reflag becomes available again, the SDK resumes using live data and refreshes the fallback snapshot.

Most deployments run multiple SDK processes, so more than one process may save identical flag definitions to the fallback storage at roughly the same time. This is expected and generally harmless for backends like a local file, Redis, S3, or GCS because the operation is cheap. In practice, this only becomes worth thinking about once you have many thousands of SDK processes writing to the same fallback storage.

> [!TIP]
> If you are building a web or client-side application and want the most resilient setup, combine `flagsFallbackProvider` on the server with bootstrapped flags on the client.
>
> `flagsFallbackProvider` helps new server processes start if they cannot reach Reflag during initialization. Bootstrapping helps clients render from server-provided flags instead of depending on an initial client-side fetch from the Reflag servers.
>
> This applies to React (`getFlagsForBootstrap()` + `ReflagBootstrappedProvider`), React Native, the Browser SDK (`bootstrappedState`), and the Vue SDK (bootstrapped flags via the provider).

#### Built-in providers

You can access the built-in providers through the `fallbackProviders` namespace:

- `fallbackProviders.static(...)`
- `fallbackProviders.file(...)`
- `fallbackProviders.redis(...)`
- `fallbackProviders.s3(...)`
- `fallbackProviders.gcs(...)`

##### Static provider

If you just want a fixed fallback copy of flag values, you can provide a static map. Values can be Booleans or any JSON value:

```typescript
import { ReflagClient, fallbackProviders } from "@reflag/node-sdk";

const client = new ReflagClient({
  secretKey: process.env.REFLAG_SECRET_KEY,
  flagsFallbackProvider: fallbackProviders.static({
    flags: {
      huddle: true,
      "smart-summaries": false,
      "huddle-provider": "zoom",
    },
  }),
});

await client.initialize();
```

##### File provider

```typescript
import { ReflagClient, fallbackProviders } from "@reflag/node-sdk";

const client = new ReflagClient({
  secretKey: process.env.REFLAG_SECRET_KEY,
  flagsFallbackProvider: fallbackProviders.file({
    directory: ".reflag",
  }),
});

await client.initialize();
```

The file provider stores one snapshot file per environment in the configured
`directory`, using the filename
`flags-fallback-v2-<secretKeyHash.slice(0, 16)>.json`. Writers sharing the same file
use a sibling `<snapshot>.lock` directory to check the stored `flagStateVersion` before
replacing the snapshot. If a process crashes and leaves the lock behind, stop writers
before removing that directory. Readers can still load the last complete snapshot.

##### Redis provider

The built-in Redis provider creates a Redis client automatically when omitted and uses `REDIS_URL` from the environment. It stores snapshots under the configured `keyPrefix` and appends the first 16 characters of the secret key hash to that prefix.

Without a `keyPrefix` set, it will default to the key `reflag:flags-fallback:v2:<secretKeyHash.slice(0, 16)>`. When you provide a custom `keyPrefix`, any trailing `:` is trimmed before `:v2:` and the hash suffix are appended.

The SDK reads and validates the stored snapshot before comparing `flagStateVersion`.
The SDK-created Redis client uses a Lua script to write only if the stored value is
still the one it read, and retries if another writer changed it. This requires `EVAL`,
`GET`, and `SET` permissions.

```typescript
import { ReflagClient, fallbackProviders } from "@reflag/node-sdk";

const client = new ReflagClient({
  secretKey: process.env.REFLAG_SECRET_KEY,
  flagsFallbackProvider: fallbackProviders.redis(),
});

await client.initialize();
```

If you pass an existing Redis client without an `eval` adapter, the provider uses
`get` and `set`. It checks the stored version before writing, but another writer can
update the key between those two commands. To make saves atomic, pass an `eval`
adapter that returns the script result. For example, ioredis takes the key count,
followed by the keys and arguments:

```typescript
import { fallbackProviders } from "@reflag/node-sdk";

// ioredisClient is your existing ioredis connection.
const flagsFallbackProvider = fallbackProviders.redis({
  client: ioredisClient,
  eval: (script, { keys, arguments: args }) =>
    ioredisClient.eval(script, keys.length, ...keys, ...args),
});
```

##### S3 provider

The built-in S3 provider works out of the box using the AWS SDK's default credential chain and region resolution. It stores the snapshot object under the configured `keyPrefix` and uses the filename `flags-fallback-v2-<secretKeyHash.slice(0, 16)>.json`.

Without a `keyPrefix` set, it will default to the object key `reflag/flags-fallback/flags-fallback-v2-<secretKeyHash.slice(0, 16)>.json`. When you provide a custom `keyPrefix`, any trailing `/` is trimmed before the filename is appended.

```typescript
import { ReflagClient, fallbackProviders } from "@reflag/node-sdk";

const client = new ReflagClient({
  secretKey: process.env.REFLAG_SECRET_KEY,
  flagsFallbackProvider: fallbackProviders.s3({
    bucket: "reflag-fallback-bucket",
  }),
});

await client.initialize();
```

##### GCS provider

The built-in GCS provider works out of the box using Google Cloud's default application credentials. It stores the snapshot object under the configured `keyPrefix` and uses the filename `flags-fallback-v2-<secretKeyHash.slice(0, 16)>.json`.

Without a `keyPrefix` set, it will default to the object key `reflag/flags-fallback/flags-fallback-v2-<secretKeyHash.slice(0, 16)>.json`. When you provide a custom `keyPrefix`, any trailing `/` is trimmed before the filename is appended.

```typescript
import { ReflagClient, fallbackProviders } from "@reflag/node-sdk";

const client = new ReflagClient({
  secretKey: process.env.REFLAG_SECRET_KEY,
  flagsFallbackProvider: fallbackProviders.gcs({
    bucket: "reflag-fallback-bucket",
  }),
});

await client.initialize();
```

The `v2` in these names keeps v2 snapshots apart from v1 snapshots, which use a different format. A v1 snapshot isn't read by the v2 SDK, so after upgrading, run once with a working Reflag connection to save a v2 snapshot.

#### Testing fallback startup locally

To test fallback startup in your own app, first run it once with a working Reflag connection so a snapshot is saved. Then restart it with the same secret key and fallback provider configuration, but set `apiBaseUrl` (or set the `REFLAG_API_BASE_URL` environment variable) to `http://127.0.0.1:65535`. That forces the live fetch to fail and lets you verify that the SDK initializes from the saved snapshot instead.

#### Writing a custom provider

If you just store definitions in your database or similar, a custom provider can be very small:

```typescript
import type {
  FlagsFallbackProvider,
  FlagsFallbackSnapshot,
} from "@reflag/node-sdk";

export const customFallbackProvider: FlagsFallbackProvider = {
  async load(context) {
    // load snapshot from database
    // optionally, look up the snapshot using the context.secretKeyHash as a key
    return snapshot;
  },

  async save(context, snapshot) {
    const serialized = JSON.stringify(snapshot);
    // write serialized snapshot to database, optionally using context.secretKeyHash as a key
  },
};
```

## Bootstrapping client-side applications

The `getFlagsForBootstrap()` method is useful whenever you need to pass flag data to another runtime or serialize it without wrapper functions. Server-side rendering (SSR) is a common example, but it is also useful for other bootstrapping and hydration flows.

```typescript
const client = new ReflagClient();
await client.initialize();

// Get bootstrapped state with full context
const bootstrappedState = client.getFlagsForBootstrap({
  user: {
    id: "user123",
    name: "John Doe",
    email: "john@acme.com",
  },
  company: {
    id: "company456",
    name: "Acme Inc",
    plan: "enterprise",
  },
  other: {
    source: "web",
    platform: "desktop",
  },
});

// Pass this data to your client-side application
console.log(bootstrappedState);
// {
//   protocolVersion: 2,
//   context: { ... },
//   flags: {
//     "huddle-settings": {
//       "value": { "maxParticipants": 50, "videoQuality": "hd" },
//       "variantKey": "enhanced",
//       "sourceVersionId": "example-version",
//       "resolved": true,
//       "ruleResults": [{ "ruleId": "example-rule", "matched": true }],
//       "errors": []
//     }
//   },
//   flagStateVersion: 42
// }
```

`getFlagsForBootstrap()` only includes flags that are marked as not secret (`secret: false`). Secret flags can still be read on the server, including by public flags that depend on them. The result includes the full context you pass in, so every user, company and other attribute in it is visible to the browser. Bootstrap with a context that contains only what the client may see.

The bootstrap data works with the v2 Browser, React, React Native and Vue SDKs. v1 client SDKs can't read it.

You can also use a bound client for simpler API:

```typescript
const boundClient = client.bindClient({
  user: { id: "user123", name: "John Doe", email: "john@acme.com" },
  company: { id: "company456", name: "Acme Inc", plan: "enterprise" },
});

const bootstrappedState = boundClient.getFlagsForBootstrap();
```

### Key differences from `getFlags()`

- **Bootstrap data**: Returns JSON-safe flag values and the metadata needed to record checks in the client, without the full evaluation trace
- **Public flags only**: Leaves out flags that aren't marked `secret: false`
- **No checks**: Doesn't record `check` events
- **Context included**: Returns both the evaluated flags and the context used for evaluation
- **Version included**: Returns `flagStateVersion` when known so bootstrapped clients can avoid redundant live-update refreshes
- **Bootstrapping focus**: Designed specifically for passing data to client-side applications

## Edge-runtimes like Cloudflare Workers

To use the Reflag NodeSDK with Cloudflare workers, set the `nodejs_compat` compatibility flag [in your wrangler file](https://developers.cloudflare.com/workers/runtime-apis/nodejs/#get-started).

Instead of using `ReflagClient`, use `EdgeClient` and make sure you call `ctx.waitUntil(reflag.flush());` before returning from your worker function.

```typescript
import { EdgeClient } from "@reflag/node-sdk";

// set the REFLAG_SECRET_KEY environment variable or pass the secret key in the constructor
const reflag = new EdgeClient();

export default {
  async fetch(request, _env, ctx): Promise<Response> {
    // initialize the client and wait for it to complete
    // if the client was initialized on a previous invocation, this is a no-op.
    await reflag.initialize();
    // get the user and company from the request in a real app
    const userId = "user-1";
    const companyId = "company-1";
    const flags = reflag.getFlags({
      user: { id: userId },
      company: { id: companyId },
    });

    // ensure all events are flushed and any requests to refresh the flag cache
    // have completed after the response is sent
    ctx.waitUntil(reflag.flush());

    return new Response(
      `Flags for user ${userId} and company ${companyId}: ${JSON.stringify(flags, null, 2)}`,
    );
  },
};
```

See [examples/cloudflare-worker](https://github.com/reflagcom/javascript/tree/main/packages/node-sdk/examples/cloudflare-worker/src/index.ts) for a deployable example.

Reflag maintains a cached set of flag definitions in the memory of your worker which it uses to decide which flags to turn on for which users/companies.

The SDK caches flag definitions in memory for fast performance. The first request to a new worker instance fetches definitions from Reflag's servers, while subsequent requests use the cache. When the cache expires, it's updated in the background. `ctx.waitUntil(reflag.flush())` ensures completion of the background work, so response times are not affected. This background work may increase wall-clock time for your worker, but it will not measurably increase billable CPU time on platforms like Cloudflare.

`EdgeClient` uses `flagsSyncMode: "in-request"`. Refresh fetch starts are throttled to at most once per second, and Cloudflare Workers cannot rely on delayed timer callbacks to run follow-up refreshes later. That means `refreshFlags()` calls made during the throttle window only mark a refresh as pending, so the call itself may resolve before the fetch runs. The queued refresh runs on the next request/access or `refreshFlags()` call after the throttle window expires.

## AWS Lambda

Like Workers, Lambda cannot reliably finish background work after an invocation.
Unlike Workers' `ctx.waitUntil()`, an async Lambda handler must **await** flushing
before returning. Keep the client outside the handler for warm cache reuse, disable
periodic work, and flush in `finally`, including when application code throws:

```typescript
import { ReflagClient } from "@reflag/node-sdk";

const reflag = new ReflagClient({
  flagsSyncMode: "in-request",
  batchOptions: { intervalMs: 0, flushOnExit: false },
});

export const handler = async () => {
  try {
    await reflag.initialize();
    const { isEnabled } = reflag.getFlag(
      { user: { id: "user-id" }, company: { id: "company-id" } },
      "my-flag",
    );
    return { statusCode: 200, body: JSON.stringify({ isEnabled }) };
  } finally {
    await reflag.flush();
  }
};
```

Process-exit hooks do not run when Lambda freezes an execution environment.
Setting `callbackWaitsForEmptyEventLoop` is not a substitute for awaiting `flush()`.
Allow enough invocation time for application work, initialization/refresh and
flushing (bulk HTTP requests have a 10-second timeout). Flushing waits for delivery
attempts; failed batches are logged and discarded, not retried.

See [examples/aws-lambda](https://github.com/reflagcom/javascript/tree/main/packages/node-sdk/examples/aws-lambda)
for a deployable lifecycle probe and warm/cold invocation testing instructions.

## Error Handling

The SDK is designed to fail gracefully and never throw exceptions to the caller. Instead, it logs errors and provides
fallback behavior:

1. **Flag Evaluation Failures**:

   ```typescript
   const isEnabled = client.getFlag(context, "my-flag");
   // If flag evaluation fails, isEnabled will be false

   const limit = client.getFlag(context, "my-limit", 10);
   // If flag evaluation fails, limit will be the default, 10
   ```

2. **Network Errors**:

   ```typescript
   // Network errors during tracking are logged but don't affect your application
   const boundClient = client.bindClient(context);
   if (boundClient.getFlag("my-flag")) {
     // network errors are caught internally and logged and never bubbled up to your application
     // no need to try/catch around "track" or "getFlag"
     await boundClient.track("my-flag");
   }
   ```

3. **Missing Context**:

   ```typescript
   // The SDK tracks missing context fields but continues operation
   const flags = client.getFlags({
     user: { id: "user123" },
     // Missing company context will be logged but won't cause errors
   });
   ```

4. **Offline Mode**:

   ```typescript
   // In offline mode, the SDK uses explicit local configuration only.
   // It does not fetch from Reflag or use flagsFallbackProvider.
   const client = new ReflagClient({
     offline: true,
     flagOverrides: () => ({
       "my-flag": true,
     }),
   });
   ```

The SDK logs all errors with appropriate severity levels. You can customize logging by providing your own logger:

```typescript
const client = new ReflagClient({
  logger: {
    debug: (msg) => console.debug(msg),
    info: (msg) => console.info(msg),
    warn: (msg) => console.warn(msg),
    error: (msg, error) => {
      console.error(msg, error);
      // Send to your error tracking service
      errorTracker.capture(error);
    },
  },
});
```

## Multivariate flags

Multivariate flags are a dynamic and flexible approach to configuring flag behavior outside of your app – without needing to re-deploy it.

Instead of a Boolean, a multivariate flag returns one of several values, which can be strings, numbers or JSON objects. The values are managed from within Reflag, similar to the way access to flags is managed, and different users/companies can get different values.

Read a multivariate flag by passing a default. The default sets the return type:

```ts
reflagClient.getFlag(context, "model", "quick"); // string
reflagClient.getFlag(context, "limit", 10); // number
reflagClient.getFlag(context, "assistant", {
  maxTokens: 1000,
  model: "gpt-3.5",
});
// { maxTokens: 10000, model: "gpt-3.5-beta1" }
reflagClient.getFlag(context, "anything", null); // any JSON value
```

`getFlag()` returns the default if the flag is missing or has a different JSON type, such as a string instead of a number, so make sure your default is a value your application can use. Pass `null` to accept any JSON value, then check its type before using it. The SDK doesn't check object fields or fill in missing fields from your default.

Without a default, `getFlag()` expects a Boolean and returns `false` if the flag is missing or isn't a Boolean.

Just as Boolean flags, each `getFlag()` read of a multivariate flag automatically generates a `check` event.

Remote config from v1 isn't converted automatically. Move each remote config to a multivariate flag; see [Migrating from v1](#migrating-from-v1).

## Configuring

The Reflag `Node.js` SDK can be configured through environment variables,
a configuration file on disk or by passing options to the `ReflagClient`
constructor. By default, the SDK searches for `reflag.config.json` in the
current working directory.

| Option                  | Type                                  | Description                                                                                                                                                                                                                                                  | Env Var                                     |
| ----------------------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------- |
| `secretKey`             | string                                | The secret key used for authentication with Reflag's servers.                                                                                                                                                                                                | REFLAG_SECRET_KEY                           |
| `logLevel`              | string                                | The log level for the SDK (e.g., `"DEBUG"`, `"INFO"`, `"WARN"`, `"ERROR"`). Default: `INFO`                                                                                                                                                                  | REFLAG_LOG_LEVEL                            |
| `offline`               | boolean                               | Operate in offline mode. Default: `false`, except when `NODE_ENV` is `test`, where it defaults to `true`. In offline mode the SDK does not fetch from Reflag and does not use `flagsFallbackProvider`.                                                       | REFLAG_OFFLINE                              |
| `apiBaseUrl`            | string                                | The base API URL for the Reflag servers.                                                                                                                                                                                                                     | REFLAG_API_BASE_URL                         |
| `flagOverrides`         | Record<string, JSON value>            | An object specifying flag values to override for testing or local development. See [examples/express/app.test.ts](https://github.com/reflagcom/javascript/tree/main/packages/node-sdk/examples/express/app.test.ts) for how to use `flagOverrides` in tests. | REFLAG_FLAGS_ENABLED, REFLAG_FLAGS_DISABLED |
| `flagsFallbackProvider` | `FlagsFallbackProvider`               | Optional provider used to load and save raw flag definitions for fallback startup when the initial live fetch fails. Available only through the constructor. Ignored in offline mode.                                                                        | -                                           |
| `flagsSyncMode`         | `"polling" \| "in-request" \| "push"` | Flag-definition sync mode. `push` subscribes to live updates, `polling` uses periodic background refresh, and `in-request` refreshes stale flags during request handling. Default: `"push"`.                                                                 | -                                           |
| `flagsPushUrl`          | string                                | Push endpoint used when `flagsSyncMode: "push"`. The SDK opens it as an authenticated streaming GET. Default: `https://front.reflag.com/sse/server`.                                                                                                         | -                                           |
| `configFile`            | string                                | Load this config file from disk. Default: `reflag.config.json`                                                                                                                                                                                               | REFLAG_CONFIG_FILE                          |

> [!NOTE]
>
> `REFLAG_FLAGS_ENABLED` and `REFLAG_FLAGS_DISABLED` are comma separated lists of flags which will be enabled or disabled respectively.

`reflag.config.json` example:

```json
{
  "secretKey": "...",
  "logLevel": "WARN",
  "offline": true,
  "apiBaseUrl": "https://proxy.slick-demo.com",
  "flagOverrides": {
    "huddles": true,
    "voiceChat": false,
    "aiAssist": {
      "model": "gpt-4.0",
      "maxTokens": 50000
    }
  }
}
```

Override values are the flag values themselves: `true`/`false` for Boolean flags, or any JSON value for multivariate flags.

When using a `reflag.config.json` for local development, make sure you add it to your
`.gitignore` file. You can also set these options directly in the `ReflagClient`
constructor. The precedence for configuration options is as follows, listed in the
order of importance:

1. Options passed along to the constructor directly,
2. Environment variable,
3. The config file.

## Type safe flags

To get type checked flags, install the Reflag CLI:

```sh
npm i --save-dev @reflag/cli
```

then set up the CLI and generate the types:

```sh
npx reflag init
npx reflag flags types
```

`npx reflag init` signs you in to Reflag and saves its settings in `reflag.config.json`. Choose `node` when it asks for the output format; the default, `react`, generates declarations for the React SDK instead. The types are generated in `gen/flags.d.ts` by default, so make sure your `tsconfig.json` includes that file.

Any flag look ups will now be checked against the flags that exist in Reflag. Run `npx reflag flags types` again when your flags change.

Here's an example of a failed type check:

```typescript
import { ReflagClient } from "@reflag/node-sdk";

export const reflagClient = new ReflagClient();

reflagClient.initialize().then(() => {
  console.log("Reflag initialized!");

  // TypeScript will catch this error: "invalid-flag" doesn't exist
  reflagClient.getFlag(context, "invalid-flag");

  const isEnabled = reflagClient.getFlag(context, "create-todos");
});
```

![Type check failed](docs/type-check-failed.png "Type check failed")

Registered flags also get type checks for the defaults you pass. For example, if `todo-settings` is declared as `{ minLength: number }`:

```typescript
reflagClient.initialize().then(() => {
  // TypeScript will catch this error as well: "maxLength" is not part of the flag's value.
  const settings = reflagClient.getFlag(context, "todo-settings", {
    maxLength: 10,
  });
});
```

The checks happen at compile time only.

## Testing with flag overrides

When writing tests that cover code with flags, you can toggle flags on/off programmatically to test different behavior. For tests, you will often want to run the client in offline mode:

`reflag.ts`:

```typescript
import { ReflagClient } from "@reflag/node-sdk";

export const reflag = new ReflagClient({
  offline: true,
});
```

There are a few ways to programmatically manipulate the overrides which are appropriate when testing:

### Base overrides

You can set base overrides for a test run by passing `flagOverrides` in the constructor, replacing them later with `setFlagOverrides()` and clearing them with `clearFlagOverrides()`:

```typescript
// pass directly in the constructor
const client = new ReflagClient({
  offline: true,
  flagOverrides: { myFlag: true },
});

// or replace the base overrides at a later time
client.setFlagOverrides({ myFlag: false });

// clear only the base overrides
client.clearFlagOverrides();
```

`app.test.ts`:

```typescript
import { reflag } from "./reflag.ts";

beforeAll(async () => await reflag.initialize());
afterEach(() => {
  reflag.clearFlagOverrides();
});

describe("API Tests", () => {
  it("should return 200 for the root endpoint", async () => {
    reflag.setFlagOverrides({
      "show-todo": true,
    });

    const response = await request(app).get("/");
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ message: "Ready to manage some TODOs!" });
  });
});
```

### Layering overrides

`pushFlagOverrides()` serves a different purpose: it adds a temporary layer on top of the base overrides and returns a remove function that removes only that layer. This is useful for nested tests:

```typescript
export const flag = function (name: string, enabled: boolean): void {
  let remove: (() => void) | undefined;

  beforeEach(function () {
    remove = reflagClient.pushFlagOverrides({ [name]: enabled });
  });

  afterEach(function () {
    remove?.();
    remove = undefined;
  });
};

describe("foo", () => {
  describe("with new search ranking enabled", () => {
    flag("search-ranking-v2", true);

    describe("with summaries enabled", () => {
      flag("smart-summaries", true);

      // ...
    });
  });
});
```

The precedence is:

1. Base overrides from the constructor or `setFlagOverrides()`
2. Temporary layers added by `pushFlagOverrides()`

If the same flag is set in both places, the pushed override wins until its remove function is called.

### Context dependent overrides

`setFlagOverrides()` and `pushFlagOverrides()` also accept a function if the override depends on the evaluation context:

```typescript
const remove = client.pushFlagOverrides((context) => ({
  "smart-summaries": context.user?.id === "qa-user",
}));

// ...

remove();
```

### Additional ways to provide flag overrides

You also have these additional ways to provide overrides, which can be helpful when testing out locally:

1. Through environment variables:

```bash
REFLAG_FLAGS_ENABLED=flag1,flag2
REFLAG_FLAGS_DISABLED=flag3,flag4
```

1. Through `reflag.config.json`:

```json
{
  "flagOverrides": {
    "delete-todos": true,
    "delete-todos-settings": {
      "requireConfirmation": true,
      "maxDeletionsPerDay": 5
    }
  }
}
```

## Remote Flag Evaluation

In addition to local flag evaluation, Reflag supports remote evaluation using stored context. This is useful when you want to evaluate flags using user/company attributes that were previously sent to Reflag:

```typescript
// First, update user and company attributes
await client.updateUser("user123", {
  attributes: {
    role: "admin",
    subscription: "premium",
  },
});

await client.updateCompany("company456", {
  attributes: {
    tier: "enterprise",
    employees: 1000,
  },
});

// Later, evaluate flags remotely using stored context.
// Note: the argument order is (userId, companyId, additionalContext?)
const userId = "user123";
const companyId = "company456";

const flags = await client.getFlagsRemote(userId, companyId);
// Or evaluate a single flag. The default comes second:
// (key, defaultValue, userId, companyId, additionalContext?)
const isEnabled = await client.getFlagRemote(
  "create-todos",
  undefined, // read a Boolean flag
  userId,
  companyId,
);
const model = await client.getFlagRemote("model", "quick", userId, companyId);

// You can also provide additional context
const flagsWithContext = await client.getFlagsRemote(userId, companyId, {
  other: {
    location: "US",
    platform: "mobile",
  },
});
```

Remote evaluation is particularly useful when:

- You want to use the most up-to-date user/company attributes stored in Reflag
- You don't want to pass all context attributes with every evaluation
- You need to ensure consistent flag evaluation across different services

## Using with Express

A popular way to integrate the Reflag Node.js SDK is through an express middleware.

```typescript
import reflag from "./reflag";
import express from "express";
import { BoundReflagClient } from "@reflag/node-sdk";

// Augment the Express types to include a `boundReflagClient` property on the
// `res.locals` object.
// This will allow us to access the ReflagClient instance in our route handlers
// without having to pass it around manually
declare global {
  namespace Express {
    interface Locals {
      boundReflagClient: BoundReflagClient;
    }
  }
}

// Add express middleware
app.use((req, res, next) => {
  // Extract the user and company IDs from the request
  // You'll want to use a proper authentication and identification
  // mechanism in a real-world application
  const user = {
    id: req.user?.id,
    name: req.user?.name,
    email: req.user?.email
  }

  const company = {
    id: req.user?.companyId,
    name: req.user?.companyName
  }

  // Create a new BoundReflagClient instance by calling the `bindClient`
  // method on a `ReflagClient` instance
  // This will create a new instance that is bound to the user/company given.
  const boundReflagClient = reflag.bindClient({ user, company });

  // Store the BoundReflagClient instance in the `res.locals` object so we
  // can access it in our route handlers
  res.locals.boundReflagClient = boundReflagClient;
  next();
});

// Now use res.locals.boundReflagClient in your handlers
app.get("/todos", async (_req, res) => {
  const isEnabled = res.locals.boundReflagClient.getFlag("show-todos");

  if (!isEnabled) {
    res.status(403).send({"error": "flag inaccessible"})
    return
  }

  ...
}
```

See [examples/express/app.ts](https://github.com/reflagcom/javascript/tree/main/packages/node-sdk/example/express/app.ts) for a full example.

## Remote flag evaluation with stored context

If you don't want to provide context each time when evaluating flags but
rather you would like to utilize the attributes you sent to Reflag previously
(by calling `updateCompany` and `updateUser`) you can do so by calling `getFlagsRemote`
with just `userId` and `companyId` in that order (or `getFlagRemote` for a specific
flag, which takes the flag key and a default before `userId` and `companyId`).
These methods will call Reflag's servers and flags will be evaluated remotely
using the stored attributes.

```typescript
// Update user and company attributes
client.updateUser("john_doe", {
  attributes: {
    name: "John O.",
    role: "admin",
  },
});

client.updateCompany("acme_inc", {
  attributes: {
    name: "Acme, Inc",
    tier: "premium"
  },
});
...

// This will evaluate flags using the stored attributes for the user/company pair
const flags = await client.getFlagsRemote("john_doe", "acme_inc");
```

> [!IMPORTANT]
> User and company attribute updates are processed asynchronously, so there might
> be a small delay between when attributes are updated and when they are available
> for evaluation.

## Opting out of tracking

There are use cases in which you not want to be sending `user`, `company` and
`track` events to [Reflag.com](https://reflag.com). These are usually cases where you could be impersonating
another user in the system and do not want to interfere with the data being
collected by Reflag.

To disable tracking, bind the client using `bindClient()` as follows:

```typescript
// binds the client to a given user and company and set `enableTracking` to `false`.
const boundClient = client.bindClient({ user, company, enableTracking: false });

boundClient.track("some event"); // this will not actually send the event to Reflag.

// the following code will not update the `user` nor `company` in Reflag and will
// not send `check` or `track` events either.
if (boundClient.getFlag("user-menu")) {
  boundClient.track("user-menu");
}
```

Another way way to disable tracking without employing a bound client is to call `getFlag()`
or `getFlags()` by supplying `enableTracking: false` in the arguments passed to
these functions.

> [!IMPORTANT]
> Note, however, that calling `track()`, `updateCompany()` or `updateUser()` in the `ReflagClient`
> will still send tracking data. As such, it is always recommended to use `bindClient()`
> when using this SDK.

## Flushing

ReflagClient employs a batching technique to minimize the number of calls that are sent to
Reflag's servers.

By default, the SDK attempts to flush pending events when the Node.js event loop empties
(the `beforeExit` event). This behavior is controlled by the `flushOnExit` option in the client configuration:

```typescript
const client = new ReflagClient({
  batchOptions: {
    flushOnExit: false, // disable automatic flushing on exit
  },
});
```

Node.js does not emit `beforeExit` for unhandled termination signals (such as `SIGTERM` or
`SIGINT`) or explicit `process.exit()` calls. For these shutdown paths, **await `client.flush()`
in your application's existing graceful shutdown hook**, after stopping incoming work and
waiting for in-flight requests or jobs to finish, and before exiting. This ensures events
produced during shutdown are included. Automatic flushing is best-effort and does not replace
an application-managed shutdown hook.

## Tracking custom events and setting custom attributes

Tracking allows events and updating user/company attributes in Reflag.
For example, if a customer changes their plan, you'll want Reflag to know about it,
in order to continue to provide up-do-date targeting information in the Reflag interface.

The following example shows how to register a new user, associate it with a company
and finally update the plan they are on.

```typescript
// registers the user with Reflag using the provided unique ID, and
// providing a set of custom attributes (can be anything)
client.updateUser("user_id", {
  attributes: { longTimeUser: true, payingCustomer: false },
});
client.updateCompany("company_id", { userId: "user_id" });

// the user started a voice huddle
client.track("user_id", "huddle", { attributes: { voice: true } });
```

It's also possible to achieve the same through a bound client in the following manner:

```typescript
const boundClient = client.bindClient({
  user: { id: "user_id", longTimeUser: true, payingCustomer: false },
  company: { id: "company_id" },
});

boundClient.track("huddle", { attributes: { voice: true } });
```

Some attributes are used by Reflag to improve the UI, and are recommended
to provide for easier navigation:

- `name` -- display name for `user`/`company`,
- `email` -- the email of the user,
- `avatar` -- the URL for `user`/`company` avatar image.

Attributes cannot be nested (multiple levels) and must be either strings,
integers or booleans.

## Managing `Last seen`

By default `updateUser`/`updateCompany` calls automatically update the given
user/company `Last seen` property on Reflag servers.

You can control if `Last seen` should be updated when the events are sent by setting
`meta.active = false`. This is often useful if you
have a background job that goes through a set of companies just to update their
attributes but not their activity.

Example:

```typescript
client.updateUser("john_doe", {
  attributes: { name: "John O." },
  meta: { active: true },
});

client.updateCompany("acme_inc", {
  attributes: { name: "Acme, Inc" },
  meta: { active: false },
});
```

`bindClient()` updates attributes on the Reflag servers but does not automatically
update `Last seen`.

## Zero PII

The Reflag SDK doesn't collect any metadata and HTTP IP addresses are _not_ being
stored. For tracking individual users, we recommend using something like database
ID as userId, as it's unique and doesn't include any PII (personal identifiable
information). If, however, you're using e.g. email address as userId, but prefer
not to send any PII to Reflag, you can hash the sensitive data before sending
it to Reflag:

```typescript
import { sha256 } from "crypto-hash";

await client.updateUser(await sha256("john_doe"), {
  attributes: { plan: "pro" },
});
```

## Migrating from Bucket SDK

If you have been using the Bucket SDKs previously, the following list will help you migrate to Reflag SDK:

- `Bucket*` classes, and types have been renamed to `Reflag*` (e.g. `BucketClient` is now `ReflagClient`)
- `Feature*` classes, and types have been renamed to `Flag*` (e.g. `Feature` is now `Flag`, `RawFeatures` is now `RawFlags`)
- When using strongly-typed flags, the new `Flags` interface replaced `Features` interface
- All methods that contained `feature` in the name have been renamed to use the `flag` terminology (e.g. `getFeature` is `getFlag`)
- All environment variables that were prefixed with `BUCKET_` are now prefixed with `REFLAG_`
- The `BUCKET_HOST` environment variable and `host` option have been removed from `ReflagClient` constructor, use `REFLAG_API_BASE_URL` instead
- The `BUCKET_FEATURES_ENABLED` and `BUCKET_FEATURES_DISABLED` have been renamed to `REFLAG_FLAGS_ENABLED` and `REFLAG_FLAGS_DISABLED`
- The default configuration file has been renamed from `bucketConfig.json` to `reflag.config.json`
- The `fallbackFeatures` property has been removed; use `flagsFallbackProvider` and pass a default to each read instead
- `featureKey` has been renamed to `flagKey` in all methods that accepts that argument
- The SDKs will not emit `evaluate` and `evaluate-config` events anymore

## Migrating from v1

- `getFlag(context, key)` and the bound `getFlag(key)` return the flag's value: replace `getFlag(...).isEnabled` with `getFlag(...)`.
- Move remote config to a multivariate flag and read it with a default, such as `getFlag(context, "model", "quick")`. Existing remote config isn't converted automatically.
- Use the client's `track()` instead of the flag's: `bound.track(key)` or `client.track(userId, key)`.
- `getFlags()` and `getFlagsRemote()` return flag values.
- `getFlagRemote(key, defaultValue, userId?, companyId?, context?)` takes the default second. Pass `undefined` to read a Boolean flag.
- `getFlagDefinitions()` returns `{ flags, segments }` instead of an array.
- Overrides take flag values directly, such as `{ huddle: true, model: "quick" }`, instead of `{ isEnabled, config }` objects.
- Remove `fallbackFlags` and pass a default to each read instead. Use `flagsFallbackProvider` to start without Reflag.
- Saved fallback snapshots use a new format and v1 snapshots aren't migrated. Regenerate saved snapshots when upgrading.
- `getFlagsForBootstrap()` produces v2 bootstrap data that includes only flags marked `secret: false`. Upgrade the client SDKs that read it to v2 at the same time.
- If you generate type declarations, regenerate them with the v2 CLI.

See the [migration guide](https://docs.reflag.com/supported-languages/migrating-from-v1) for the full steps.

## Typescript

Types are bundled together with the library and exposed automatically when importing
through a package manager.

## License

> MIT License
> Copyright (c) 2025 Bucket ApS
