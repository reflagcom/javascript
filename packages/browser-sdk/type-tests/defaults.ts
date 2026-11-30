import { FlagValue, ReflagClient } from "@reflag/browser-sdk";

declare const client: ReflagClient;
const _enabled: boolean = client.getFlag("release");
const _model: string = client.getFlag("model", "quick");
const settings = client.getFlag("settings", {
  model: "quick",
  limits: [1],
} as const);
settings.model = "quality";
settings.limits.push(2);
const _arbitrary: FlagValue = client.getFlag("nullable", null);
const _values: Record<string, FlagValue | undefined> = client.getFlags();

// @ts-expect-error bare reads no longer return wrappers
const { isEnabled: _isEnabled } = client.getFlag("release");
interface Settings {
  model: string;
  limits: number[];
}
const fallback: Settings = { model: "quick", limits: [1] };
const _interface: Settings = client.getFlag("settings", fallback);
// @ts-expect-error literal defaults widen to string, not a specific authored variant
const _literal: "quick" = client.getFlag("model", "quick");

for (const flag of client.getOptInFlags()) {
  const _on: boolean = flag.value;
  // @ts-expect-error opt-in entries use value instead of isEnabled
  void flag.isEnabled;
}
// @ts-expect-error getFeatures was removed; use getFlags
client.getFeatures();
