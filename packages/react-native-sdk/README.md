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

Each read records a check, which Reflag uses for exposure counts and debugging. Track usage with `useTrack()`. `useIsLoading()` returns whether flags are still loading.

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

`useOptInFlags()` returns metadata and loading state; `useSetOptIn()` changes membership. Metadata arrives with ordinary `/flags/evaluated` responses, or on demand after bootstrap without replacing server-derived values. User/company grants stay independent. Successful mutations confirm versioned evaluation and membership in one refresh. Check the returned `Response.ok` and catch rejections: confirmation can fail after membership changed remotely, and skipped calls return undefined. Failed metadata loading settles without exposing an error; use `useClient().refresh()` to retry.

The toolbar and built-in feedback UI are web-only and disabled by default. Use your own React Native feedback UI with `useSendFeedback()` or `client.feedback()`; enabling a web UI option does not make it React Native-compatible.

`enableTracking: false` disables checks and ordinary tracking. Offline mode skips all requests and tracking, and reads return their defaults.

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

- Replace `const { isEnabled, track } = useFlag(key)` with `const enabled = useFlag(key)` and a separate `useTrack()` call.
- Replace remote-config wrappers with authored multivariate flags and positional JSON defaults.
- Use `useFlagSuspense`, not `useFlag(key, { suspense: true })`, for readiness-waiting reads.
- Remove `fallbackFlags` and pass a default to each read instead, such as `useFlag("huddles", true)`. The default is returned whenever the flag has no value.
- If you bootstrap from the server, upgrade the Node SDK that produces the bootstrap data to v2 at the same time.
- Rebuild against matching React Native/React/Browser v2 packages and regenerate legacy declarations.

The [Expo](https://github.com/reflagcom/javascript/tree/main/packages/react-native-sdk/dev/expo) and [bare React Native](https://github.com/reflagcom/javascript/tree/main/packages/react-native-sdk/dev/bare-rn) examples use the v2 React Native APIs. OpenFeature providers are separate integrations and do not gain v2 support from this migration.
