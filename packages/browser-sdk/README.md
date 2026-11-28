# Reflag Browser SDK v2

Client-side feature flags for [Reflag](https://reflag.com).

## Get started

```ts
import { ReflagClient } from "@reflag/browser-sdk";

const reflag = new ReflagClient({
  publishableKey: "your-publishable-key",
  user: { id: "alice", role: "manager" },
  company: { id: "acme", plan: "enterprise" },
});
await reflag.initialize();

const enabled = reflag.getFlag("huddles"); // boolean, implicit false
const settings = reflag.getFlag("assistant-settings", { model: "quick" });
// settings: { model: string }

if (enabled) {
  // Application usage tracking is separate from reading the flag.
  await reflag.track("Started huddle");
}
```

Use only a **publishable** key in a browser. Secret keys belong on your server.

## Read flags

```ts
reflag.getFlag("huddles"); // true or false
reflag.getFlag("model", "quick"); // string
reflag.getFlag("limit", 10); // number
reflag.getFlag("settings", { model: "quick" }); // { model: string }
reflag.getFlag("anything", null); // any JSON value
```

Without a default, a read expects a Boolean and returns `false` if the flag is missing or isn't a Boolean. With a default, the read returns the default while flags load, or if the flag is missing or has a different JSON type. Pass `null` to accept any JSON value, then check its type before using it.

The SDK doesn't check object fields or fill in missing fields from your default.

`getFlags()` returns all flag values as an object.

## Checks

Each read records a check, which Reflag uses for exposure counts and debugging. `getFlags()` records a check for every flag it returns.

Set `enableTracking: false` to stop sending checks and events, or `offline: true` to skip all requests. `await reflag.stop()` sends pending events and closes the client's connections.

## Context, refresh and cache

```ts
await reflag.updateUser({ role: "admin" });
await reflag.updateCompany({ plan: "enterprise" });
await reflag.updateOtherContext({ region: "eu" });
await reflag.setContext({
  user: { id: "bob" },
  company: { id: "other-company" },
});
await reflag.refresh();
```

`setContext()` replaces the context; update methods shallow-merge their section. User/company sections require IDs, including valid numeric zero. Context supports nested JSON and arrays. A context change clears the old context's values while fetching; stale/in-flight responses cannot replace a newer context or snapshot.

Values come from `GET /flags/evaluated`, not legacy `/features/evaluated`. Server evaluation retains the complete internal graph and authorized public roots. The Browser SDK does not cache dependency evaluations of its own.

Constructor options include:

| Option                          | Behavior                                                                    |
| ------------------------------- | --------------------------------------------------------------------------- |
| `apiBaseUrl`, `appBaseUrl`      | API origin and toolbar/feedback links                                       |
| `credentials`                   | Fetch credentials mode; `include` also enables default SSE credentials      |
| `timeoutMs`                     | Flag request timeout; default 5,000 ms                                      |
| `staleTimeMs`                   | Fresh-cache duration; default 0                                             |
| `staleWhileRevalidate`          | Serve stale cached state while revalidating; default false                  |
| `expireTimeMs`                  | Cache expiry; default 30 days                                               |
| `storage`                       | Optional async storage adapter                                              |
| `enableLiveFlagUpdates`         | Refresh after SSE publications; default false in Browser, true in React/Vue |
| `eventSourceFactory`            | Optional EventSource-compatible transport                                   |
| `trackingQueue`                 | Buffered-delivery `flushDelayMs` and `maxSize`                              |
| `logger`, `toolbar`, `feedback` | Logging, Boolean override toolbar and feedback options                      |

Evaluated cache and override storage use isolated v2 keys. V1 cache entries are never interpreted as v2 values. Malformed refreshes leave known-good state intact. Valid saved v2 selections retain their real provenance on restore. There is no automatic periodic HTTP fallback after an SSE failure; manual refresh/context updates remain available.

## Overrides and toolbar

```ts
reflag.setFlagOverride("release", true);
reflag.setFlagOverride("settings", { model: "local" });
reflag.setFlagOverride("nullable-settings", null); // a real null override
reflag.setFlagOverride("release", undefined); // clear the override
```

Overrides apply after server evaluation and do not rewrite authored dependency results. The built-in toolbar appears on localhost by default and offers Boolean overrides only. It uses diagnostic access, so opening it does not register application checks.

## Server bootstrap

Get the bootstrap data from the Node.js SDK on your server:

```ts
const bootstrappedState = serverClient.getFlagsForBootstrap(context);
// Serialize this into the page with your framework's usual mechanism.
```

```ts
const reflag = new ReflagClient({ publishableKey, bootstrappedState });
await reflag.initialize();
const enabled = reflag.getFlag("release");
```

Pass the whole object, not just its `flags`. Flags are then available immediately, without a network request. With live updates on, later refreshes evaluate flags using the browser's context, so values that depend on server-only attributes can change. Set `enableLiveFlagUpdates: false` if they must not.

## End-user opt-in

```ts
const options = reflag.getOptInFlags();
const loading = reflag.getIsLoadingOptInFlags();
try {
  const response = await reflag.setOptIn("huddles", { optedIn: true });
  if (!response?.ok) console.error("Could not update opt-in");
} catch (error) {
  console.error("Could not update opt-in", error);
}
```

The list contains presentation/membership metadata (`key`, `name`, `description`, `isEnabled`, `userOptedIn`, `companyOptedIn`, `isOptedIn`); this is not the ordinary flag getter API. User/company grants remain independent. The selected scope requires its ID. Successful mutations wait for versioned evaluation and membership confirmation.

Metadata arrives with ordinary `/flags/evaluated` responses and is cached with the evaluated snapshot. Bootstrapped clients whose snapshot lacks metadata fetch it on demand from the same v2 endpoint, without replacing server-derived values or provenance with browser-context evaluations. Loading settles on success or failure, including an empty list. Opt-in mutations confirm values and membership together in one versioned refresh. `optInFlagsLoadingUpdated` and `flagsUpdated` support UI subscriptions. Failed metadata requests settle loading without exposing an error; call `reflag.refresh()` to retry. Check the mutation's returned `Response.ok` and catch promise rejections: HTTP failures return a readable non-OK response without refreshing, skipped calls return undefined, and confirmation can fail after membership changed remotely.

## Tracking, feedback and events

Use `track(eventName, attributes?)`, `feedback(payload)` and `requestFeedback({ flagKey, ... })` on the client. See [FEEDBACK.md](./FEEDBACK.md) for the feedback UI and prompting configuration.

`on(event, handler)` returns an unsubscribe function. Events include `stateUpdated`, `flagsUpdated` (evaluated diagnostics), `check`, `track`, `user`, `company` and `optInFlagsLoadingUpdated`.

## Migration from v1

- Replace `getFlag(key).isEnabled` with `getFlag(key)`.
- Replace legacy remote config access with a separately authored multivariate flag and a positional default. Legacy config is **not** automatically converted into v2 values.
- Move flag `.track()` / `.requestFeedback()` calls to ordinary client methods.
- Remove `fallbackFlags` and pass a default to each read instead, such as `getFlag("huddles", true)`. The default is returned whenever the flag has no value.
- Replace wrapper overrides with `setFlagOverride(key, value)`; undefined clears, null is a value.
- `getFlags()` now returns values and registers checks. Tooling should use `getFlagResults()`.
- If you bootstrap from the server, upgrade the Node SDK that produces the bootstrap data to v2 at the same time.
