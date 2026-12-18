import { z } from "zod";

import { authStore } from "../stores/auth.js";
import { authRequest } from "../utils/auth.js";

const BootstrapSchema = z.object({
  user: z.object({ id: z.string(), email: z.string().nullish() }).nullish(),
});

/** The signed-in Reflag user. Only called when needed, e.g. for `--owner me`. */
export async function getCurrentUser() {
  if (authStore.isUsingApiKey()) {
    throw new Error(
      "`--owner me` needs a personal login; an API key doesn't belong to a user.",
    );
  }
  const { user } = BootstrapSchema.parse(await authRequest("/bootstrap"));
  if (!user) throw new Error("Could not determine the signed-in user.");
  return user;
}

/**
 * Resolve an `--owner` value for the flag APIs: `""` clears the owner, `me`
 * is the signed-in user, anything else is a Reflag user ID.
 */
export async function resolveOwnerUserId(
  value: string,
): Promise<string | null> {
  const owner = value.trim();
  if (!owner) return null;
  if (owner.toLowerCase() === "me") return (await getCurrentUser()).id;
  if (owner.includes("@")) {
    throw new Error(
      "Setting an owner by email isn't supported by the API yet. Use `--owner me`, or the owner's Reflag user ID.",
    );
  }
  return owner;
}
