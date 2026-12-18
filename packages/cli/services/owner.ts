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

export type OwnerFields =
  | { ownerUserId: string | null; ownerEmail?: undefined }
  | { ownerEmail: string; ownerUserId?: undefined };

/**
 * Turn an `--owner` value into the flag API's owner field:
 * - `""` clears the owner,
 * - `me` is the signed-in user,
 * - an email is matched by the API among the organization's members,
 * - anything else is a Reflag user ID.
 */
export async function resolveOwner(value: string): Promise<OwnerFields> {
  const owner = value.trim();
  if (!owner) return { ownerUserId: null };
  if (owner.toLowerCase() === "me") {
    return { ownerUserId: (await getCurrentUser()).id };
  }
  if (owner.includes("@")) return { ownerEmail: owner };
  return { ownerUserId: owner };
}
