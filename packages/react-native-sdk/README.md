# Reflag React Native SDK v2

React Native providers and hooks for Boolean and multivariate flags. Built on the matching React v2 SDK, with AsyncStorage persistence and a native SSE transport included.

The [React SDK README](../react-sdk/README.md) covers the shared API.

## Install and initialize

```sh
npm install @reflag/react-native-sdk
```

Requires React 17 or later (the modern JSX runtime) and a React version supported by your React Native app. Wrap your app with the React Native provider, which supplies the platform adapters:

```tsx
import { ReflagProvider } from "@reflag/react-native-sdk";

<ReflagProvider
  publishableKey="{YOUR_PUBLISHABLE_KEY}"
  context={{
    user: { id: "user_123", name: "John Doe" },
    company: { id: "company_123", plan: "pro" },
  }}
>
  <App />
</ReflagProvider>;
```

Use only publishable keys in the app, never server secret keys. React Native providers default live updates on, persistence to AsyncStorage, and SSE to `react-native-sse` with transport polling disabled. `storage`, `eventSourceFactory`, and `enableLiveFlagUpdates` remain configurable.

## Read flags and track usage

Pass a flag key to check whether it's enabled, or add a default to read another value:

```tsx
import { Button } from "react-native";
import { useFlag, useTrack } from "@reflag/react-native-sdk";

function StartHuddleButton() {
  const enabled = useFlag("huddle");
  const settings = useFlag("huddle-settings", { maxParticipants: 10 });
  const track = useTrack();
  if (!enabled) return null;
  return (
    <Button
      title={`Start huddle (up to ${settings.maxParticipants})`}
      onPress={() => void track("Started huddle")}
    />
  );
}
```

Without a default, a read expects a Boolean and returns `false` if the flag is missing or isn't a Boolean. With a default, the read returns the default while flags load, or if the flag is missing or has a different JSON type. Pass `null` to accept any JSON value, then check its type before using it.

The SDK doesn't check object fields or fill in missing fields from your default.

Each read records a check. Reflag uses checks for exposure counts, and they show up in the Event Log, which helps with debugging. Track usage with `useTrack()`. `useIsLoading()` returns whether flags are still loading.

## Suspense

`useFlag()` never suspends. To wait for flags with Suspense, use `useFlagSuspense()`:

```tsx
import { Suspense } from "react";
import { ActivityIndicator } from "react-native";
import { useFlagSuspense } from "@reflag/react-native-sdk";

function Huddles() {
  const enabled = useFlagSuspense("huddle");
  return enabled ? <HuddleScreen /> : null;
}

<Suspense fallback={<ActivityIndicator />}>
  <Huddles />
</Suspense>;
```

If a flag is missing once flags have loaded, it returns the default. The provider's `suspense` prop applies only to `useOptInFlags()`.

## Bootstrap from the server

Get the bootstrap data from the Node.js SDK on your server:

```ts
const flags = serverClient.getFlagsForBootstrap({
  user: { id: "user_123" },
  company: { id: "company_123" },
});
```

Pass the whole object to `ReflagBootstrappedProvider`:

```tsx
import { ReflagBootstrappedProvider } from "@reflag/react-native-sdk";

<ReflagBootstrappedProvider
  publishableKey="{YOUR_PUBLISHABLE_KEY}"
  flags={flags}
>
  <App />
</ReflagBootstrappedProvider>;
```

Flags are then available immediately, without a network request. With live updates on, later refreshes evaluate flags using the app's context, so values that depend on server-only attributes can change. Set `enableLiveFlagUpdates={false}` if they must not.

To use a client you create yourself, pass it to `ReflagClientProvider`. Your app is then responsible for initializing and stopping it, and for configuring its storage and live updates.

## Opt-in and feedback

`useOptInFlags()` returns the flags users can opt in to, and `useSetOptIn()` changes an opt-in. Each entry includes the flag's `key`, `name`, `description` and whether the user or company has opted in. User and company opt-ins are independent, and the user or company you opt in must have an `id`. `setOptIn()` resolves once the new flag values have loaded. Check `response.ok` and catch errors, as in the example. If the list fails to load, it stays empty; call `useClient().refresh()` to retry.

The toolbar and built-in feedback UI are web-only and disabled by default. Collect feedback with your own UI and send it with `useSendFeedback()`.

Set `enableTracking: false` to stop sending checks and events, or `offline` to skip all requests, and reads return their defaults.

## Optional key registration

The React Native SDK reexports React's hooks and **shares React's `Flags` registry**. Register flag types in `@reflag/react-sdk`, not a separate React Native registry:

```ts
import "@reflag/react-native-sdk";

declare module "@reflag/react-sdk" {
  interface Flags {
    huddle: boolean;
    "huddle-settings": { maxParticipants: number };
  }
}
```

Registered flags get autocompletion for their keys and type checks for the defaults you pass. The checks happen at compile time only. To generate the declarations, run `npx reflag flags types` with the `react` format.

## Refresh when returning to the foreground

```tsx
import { useEffect, useRef } from "react";
import { AppState } from "react-native";
import { useClient } from "@reflag/react-native-sdk";

function AppStateListener() {
  const client = useClient();
  const appState = useRef(AppState.currentState);
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (nextState) => {
      if (
        appState.current.match(/inactive|background/) &&
        nextState === "active"
      ) {
        void client.refresh();
      }
      appState.current = nextState;
    });
    return () => subscription.remove();
  }, [client]);
  return null;
}
```

Mount this listener under a React Native provider. Context prop changes and `useUpdateUser`/`useUpdateCompany`/`useUpdateOtherContext` also update evaluation context.

## Migrating from v1

- `useFlag()` returns the flag's value: replace `const { isEnabled } = useFlag(key)` with `const enabled = useFlag(key)`.
- Move remote config to a multivariate flag and read it with a default, such as `useFlag("model", "quick")`. Existing remote config isn't converted automatically.
- Use `useTrack()` instead of the flag's `track()`, and send feedback with `useSendFeedback()`.
- Replace `useFlag(key, { suspense: true })` with `useFlagSuspense(key)`, and the flag's loading property with `useIsLoading()`.
- Remove `fallbackFlags` and pass a default to each read instead, such as `useFlag("huddles", true)`.
- If you bootstrap from the server, upgrade the Node SDK that produces the bootstrap data to v2 at the same time.
- If you generate type declarations, regenerate them with the v2 CLI.

The [Expo](https://github.com/reflagcom/javascript/tree/main/packages/react-native-sdk/dev/expo) and [bare React Native](https://github.com/reflagcom/javascript/tree/main/packages/react-native-sdk/dev/bare-rn) examples use the v2 React Native APIs. The OpenFeature providers still use SDK v1.

See the [migration guide](https://docs.reflag.com/supported-languages/migrating-from-v1) for the full steps.
