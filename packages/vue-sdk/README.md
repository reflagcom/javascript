# Reflag Vue SDK v2

Feature flags for Vue 3, built on the [Browser SDK](../browser-sdk/README.md).

## Setup

```vue
<script setup lang="ts">
import { ReflagProvider } from "@reflag/vue-sdk";
</script>

<template>
  <ReflagProvider
    publishable-key="your-publishable-key"
    :context="{
      user: { id: 'alice' },
      company: { id: 'acme', plan: 'enterprise' },
    }"
  >
    <template #loading>Loading flags…</template>
    <App />
  </ReflagProvider>
</template>
```

Provider options forward Browser settings, including cache/storage, offline/tracking, feedback, toolbar, credentials and API origins. `logger` takes precedence over `debug`. Live updates default to true; disable with `:enable-live-flag-updates="false"`. For an ordinary client-only Nuxt provider, wrap it in `<ClientOnly>`.

## `useFlag(key, defaultValue?)`

```vue
<script setup lang="ts">
import { useFlag, useIsLoading, useTrack } from "@reflag/vue-sdk";

const enabled = useFlag("huddles"); // ShallowRef<boolean>
const settings = useFlag("huddle-settings", { maxParticipants: 10 });
const isLoading = useIsLoading();
const track = useTrack();
// In script: enabled.value, settings.value.maxParticipants
</script>

<template>
  <span v-if="isLoading">Loading…</span>
  <button v-else-if="enabled" @click="track('Started huddle')">
    Start huddle (up to {{ settings.maxParticipants }} people)
  </button>
</template>
```

`useFlag()` returns a ref. Vue unwraps it in templates; use `.value` in script.

```ts
useFlag("release"); // ShallowRef<boolean>
useFlag("model", "quick"); // ShallowRef<string>
useFlag("limit", 10); // ShallowRef<number>
useFlag("settings", { model: "quick" }); // ShallowRef<{ model: string }>
useFlag("anything", null); // ShallowRef<FlagValue>, any JSON value
```

Without a default, a read expects a Boolean and returns `false` if the flag is missing or isn't a Boolean. With a default, the read returns the default while flags load, or if the flag is missing or has a different JSON type. Pass `null` to accept any JSON value, then check its type before using it.

The SDK doesn't check object fields or fill in missing fields from your default.

The ref updates when flag values change. Each read records a check, which Reflag uses for exposure counts and debugging.

## Loading, context and client access

- `useIsLoading()` returns a Boolean ref for provider loading; the `#loading` slot and `initialLoading` control initial presentation.
- `useUpdateUser()`, `useUpdateCompany()` and `useUpdateOtherContext()` return async shallow-update functions.
- `useClient()` exposes the Browser client, including `setContext(context)`, `refresh()` and `setFlagOverride(key, value)`. Undefined clears an override; null is a JSON override.
- `getFlags()` returns all flag values and records a check for each.
- `useOnEvent(type, handler, client?)` subscribes on mount and unsubscribes on unmount. An external client may be supplied explicitly.

A context change clears old values while fetching. Late responses for previous contexts or lower snapshot versions cannot replace accepted state. V2 cache/override storage is isolated from v1. Browser fetching uses `/flags/evaluated` and never re-evaluates/caches dependencies locally.

## Bootstrap

Get the bootstrap data from the Node.js SDK on your server, and serialize it into the page with your framework's usual mechanism:

```ts
const flags = serverClient.getFlagsForBootstrap(context);
```

```vue
<ReflagBootstrappedProvider :publishable-key="publishableKey" :flags="flags">
  <App />
</ReflagBootstrappedProvider>
```

Pass the whole object to `ReflagBootstrappedProvider`. Flags are then available immediately, without a network request. With live updates on, later refreshes evaluate flags using the browser's context, so values that depend on server-only attributes can change. Set `:enable-live-flag-updates="false"` if they must not.

To use a client you create yourself, pass it to `ReflagClientProvider`. Your app is then responsible for initializing and stopping it.

## Opt-in, tracking and feedback

```ts
const { flags, isLoading } = useOptInFlags(); // refs to metadata/list loading
const setOptIn = useSetOptIn();
try {
  const response = await setOptIn("huddles", { optedIn: true });
  if (!response?.ok) console.error("Could not update opt-in");
} catch (error) {
  console.error("Could not update opt-in", error);
}

const track = useTrack();
await track("Started huddle", { button: "cta" });
const requestFeedback = useRequestFeedback();
requestFeedback({ flagKey: "huddles", title: "How did it go?" });
const sendFeedback = useSendFeedback();
await sendFeedback({ flagKey: "huddles", score: 5 });
```

Opt-in metadata arrives with ordinary `/flags/evaluated` responses. Bootstrapped providers fetch missing metadata on demand from the same v2 endpoint without replacing server-derived values or provenance; loading settles on success or failure. User/company grants remain independent; successful mutations confirm versioned evaluation and membership in a single refresh. Check the returned `Response.ok` and catch rejections; a confirmation failure can occur after membership changed remotely, and skipped calls return undefined. Failed metadata requests settle loading without exposing an error; use `useClient().refresh()` to retry.

`enableTracking: false` disables checks and ordinary tracking. Offline mode skips HTTP/tracking. See [Browser feedback documentation](../browser-sdk/FEEDBACK.md) for prompting/UI options.

## Optional key registration and migration

```ts
import "@reflag/vue-sdk";
declare module "@reflag/vue-sdk" {
  interface Flags {
    huddles: boolean;
    "huddle-settings": { maxParticipants: number };
  }
}
```

Registered flags get autocompletion for their keys and type checks for the defaults you pass. The checks happen at compile time only. To generate the declarations, run `npx reflag flags types` with the `vue` format.

Replace `const { isEnabled } = useFlag(key)` with `const enabled = useFlag(key)` (then `enabled.value` in script). Replace remote-config wrappers with separately authored multivariate flags and positional defaults, and move usage/feedback into their separate composables. Remove `fallbackFlags` and pass a default to each read instead, such as `useFlag("huddles", true)`. If you bootstrap from the server, upgrade the Node SDK that produces the bootstrap data to v2 at the same time. If you generate type declarations, regenerate them with the v2 CLI.
