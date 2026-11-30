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

Each read records a check. Reflag uses checks for exposure counts, and they show up in the Event Log, which helps with debugging. `getFlags()` records a check for every flag it returns.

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

`setContext()` replaces the whole context. The update methods merge new attributes into the user, company or other context. Users and companies need an `id`. While flags for a new context load, reads return their defaults.

Constructor options include:

| Option                          | Behavior                                                                                           |
| ------------------------------- | -------------------------------------------------------------------------------------------------- |
| `apiBaseUrl`, `appBaseUrl`      | API origin and toolbar/feedback links                                                              |
| `credentials`                   | Fetch credentials mode                                                                             |
| `timeoutMs`                     | Flag request timeout; default 5,000 ms                                                             |
| `staleTimeMs`                   | Fresh-cache duration; default 0                                                                    |
| `staleWhileRevalidate`          | Serve stale cached state while revalidating; default false                                         |
| `expireTimeMs`                  | Cache expiry; default 30 days                                                                      |
| `storage`                       | Optional async storage adapter                                                                     |
| `enableLiveFlagUpdates`         | Update flags as soon as they change in Reflag; default `false` in Browser, `true` in React and Vue |
| `eventSourceFactory`            | Custom EventSource implementation for live updates                                                 |
| `trackingQueue`                 | How long to batch events (`flushDelayMs`) and the batch size (`maxSize`)                           |
| `logger`, `toolbar`, `feedback` | Logging, toolbar and feedback options                                                              |

Flags are cached in the browser. If a refresh fails, the client keeps the last values it received.

## Overrides and toolbar

```ts
reflag.setFlagOverride("release", true);
reflag.setFlagOverride("settings", { model: "local" });
reflag.setFlagOverride("nullable-settings", null); // override with null
reflag.setFlagOverride("release", undefined); // remove the override
```

Overrides apply on top of the values from Reflag and are saved in the browser. The toolbar appears on localhost by default and lets you override Boolean flags. Opening it doesn't record checks.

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

Each entry includes the flag's `key`, `name`, `description`, a Boolean `value`, and whether the user or company has opted in. User and company opt-ins are independent, and the user or company you opt in must have an `id`. `setOptIn()` resolves once the new flag values have loaded. Check `response.ok` and catch errors, as in the example. If the list fails to load, it stays empty; call `reflag.refresh()` to retry.

## Tracking, feedback and events

Use `track(eventName, attributes?)`, `feedback(payload)` and `requestFeedback({ flagKey, ... })` on the client. See [FEEDBACK.md](./FEEDBACK.md) for the feedback UI and prompting configuration.

`on(event, handler)` returns an unsubscribe function. Events include `stateUpdated`, `flagsUpdated`, `check`, `track`, `user`, `company` and `optInFlagsLoadingUpdated`.

## Migrating from v1

- `getFlag()` returns the flag's value: replace `getFlag(key).isEnabled` with `getFlag(key)`.
- Move remote config to a multivariate flag and read it with a default, such as `getFlag("model", "quick")`. Existing remote config isn't converted automatically.
- Use the client's `track()` and `requestFeedback()` instead of the flag's.
- `setFlagOverride(key, value)` takes the value directly; pass `undefined` to remove an override.
- `getFlags()` returns all flag values and records a check for each. Replace `getFeatures()` and `getFeature(key)` with `getFlags()` and `getFlag(key)`; the feature-named methods are removed.
- Opt-in entries from `getOptInFlags()` have a Boolean `value` instead of `isEnabled`.
- Remove `fallbackFlags` and pass a default to each read instead, such as `getFlag("huddles", true)`.
- If you bootstrap from the server, upgrade the Node SDK that produces the bootstrap data to v2 at the same time.
- If you generate type declarations, regenerate them with the v2 CLI.

See the [migration guide](https://docs.reflag.com/supported-languages/migrating-from-v1) for the full steps.
