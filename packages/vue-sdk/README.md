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

The ref updates when flag values change. Each read records a check. Reflag uses checks for exposure counts, and they show up in the Event Log, which helps with debugging.

## Loading, context and client access

- `useIsLoading()` returns a Boolean ref for provider loading; use the `#loading` slot or `initialLoading` to control what renders while flags load.
- `useUpdateUser()`, `useUpdateCompany()` and `useUpdateOtherContext()` return functions that merge new attributes into the current context.
- `useClient()` exposes the Browser client, including `setContext(context)`, `refresh()` and `setFlagOverride(key, value)`. Pass `undefined` to remove an override.
- `getFlags()` returns all flag values and records a check for each.
- `useOnEvent(type, handler, client?)` subscribes on mount and unsubscribes on unmount. An external client may be supplied explicitly.

While flags for a new context load, reads return their defaults.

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
const { flags, isLoading, setOptIn } = useOptInFlags(); // flags and isLoading are refs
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

Each entry includes the flag's `key`, `name`, `description`, a Boolean `value`, and whether the user or company has opted in. User and company opt-ins are independent, and the user or company you opt in must have an `id`. `setOptIn()` resolves once the new flag values have loaded. Check `response.ok` and catch errors, as in the example. If the list fails to load, it stays empty; call `useClient().refresh()` to retry.

Set `enableTracking: false` to stop sending checks and events, or `offline` to skip all requests. See [Browser feedback documentation](../browser-sdk/FEEDBACK.md) for prompting/UI options.

## Optional key registration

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

## Migrating from v1

- `useFlag()` returns the flag's value: replace `const { isEnabled } = useFlag(key)` with `const enabled = useFlag(key)`. Use `.value` in script.
- Move remote config to a multivariate flag and read it with a default, such as `useFlag("model", "quick")`. Existing remote config isn't converted automatically.
- Use `useTrack()` and `useRequestFeedback()` instead of the flag's `track()` and `requestFeedback()`.
- Use the `setOptIn` function returned by `useOptInFlags()`. `useSetOptIn()` still works but is deprecated.
- Opt-in entries have a Boolean `value` instead of `isEnabled`.
- Remove `fallbackFlags` and pass a default to each read instead, such as `useFlag("huddles", true)`.
- If you bootstrap from the server, upgrade the Node SDK that produces the bootstrap data to v2 at the same time.
- If you generate type declarations, regenerate them with the v2 CLI.

See the [migration guide](https://docs.reflag.com/supported-languages/migrating-from-v1) for the full steps.
