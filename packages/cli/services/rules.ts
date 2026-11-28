export function getCursorRules() {
  return `
---
description: Guidelines for reading Reflag flags with SDK v2
globs: "**/*.ts, **/*.tsx, **/*.js, **/*.jsx, **/*.vue"
---

${rules}
`.trim();
}

export function getCopilotInstructions() {
  return rules;
}

const rules = /* markdown */ `
# Reflag SDK v2

These instructions apply to the Node.js, Browser, React, Vue and React Native SDKs, version 2. The OpenFeature providers still use SDK v1; don't mix their code or generated types with v2.

## Reading flags

- A flag read returns the flag's value. There's no flag object: don't use .isEnabled, .config, .payload, .track() or feedback methods on the result. In Vue, .value is the normal ref API.
- Without a default, a read expects a Boolean and returns false when the flag is missing or not a Boolean.
- For other values, pass a default after the key, such as useFlag("huddle-settings", { tokens: 128, model: "quick" }). The default sets the expected JSON type and is returned while flags load, when the flag has no value, or when the value has a different JSON type.
- Pass null as the default to accept any JSON value, then check its type before using it.
- Use the value as returned. Don't replace false, 0, empty strings or null with your default using truthiness checks such as value || fallback.
- Defaults must be plain JSON: no functions, Dates, undefined or circular references.
- The SDK checks only the top-level JSON type. It doesn't check object fields or fill in missing fields from your default, so validate nested values yourself when it matters.
- There's no fallbackFlags option. To choose the value used when flags can't be fetched, pass it as the read's default.

## Generated types

After configuring the project, run reflag flags types to generate declarations from your flags. Regenerate them when flags change. Declarations are checked at compile time only.

Example generated shape:

\`\`\`typescript
import "@reflag/react-sdk";
declare module "@reflag/react-sdk" {
  interface Flags {
    huddles: boolean;
    "huddle-settings": { tokens: number; model: string };
  }
}
\`\`\`

## React

Wrap the app in ReflagProvider with the publishable key and the user and company context. Never put a secret key in browser code.

\`\`\`tsx
import { useFlag } from "@reflag/react-sdk";

function HuddleButton() {
  const enabled = useFlag("huddles");
  const settings = useFlag("huddle-settings", { tokens: 128, model: "quick" });
  if (!enabled) return null;
  return <button>{settings.model}: {settings.tokens} tokens</button>;
}
\`\`\`

useFlag never suspends. Use useFlagSuspense inside a Suspense boundary to wait for flags. Use useTrack and useSendFeedback for tracking and feedback.

## Node.js

Initialize the client, then pass the context with each read or bind a client to it. The default is the third argument to client.getFlag and the second argument to a bound client's getFlag.

\`\`\`typescript
import { ReflagClient } from "@reflag/node-sdk";

const client = new ReflagClient({ secretKey: process.env.REFLAG_SECRET_KEY! });
await client.initialize();
const context = { user: { id: "user_123" }, company: { id: "company_456" } };
const enabled = client.getFlag(context, "huddles");
const bound = client.bindClient(context);
const settings = bound.getFlag("huddle-settings", { tokens: 128, model: "quick" });
\`\`\`

Use getFlagRemote to evaluate on Reflag's servers instead. getFlags returns every flag's value, and missing flags are undefined, so prefer getFlag with a default for individual flags.

## Vue and Browser

Vue's useFlag takes the same defaults and returns a ref; read settings.value.model for an object flag. The Browser SDK's client.getFlag(key, defaultValue) returns the value itself.

## Further resources

- [Documentation](https://docs.reflag.com)
- [Repository](https://github.com/reflagcom/javascript)
- Prefer the installed package's README and type declarations for the exact SDK version in use.
`.trim();
