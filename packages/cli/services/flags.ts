import { z } from "zod";

import { authRequest } from "../utils/auth.js";
import type { FlagForTypes } from "../utils/gen.js";
import type { JSONValue } from "../utils/json.js";
import { EnvironmentQuerySchema } from "../utils/schemas.js";

const FlagSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  key: z.string().min(1),
  flagType: z.enum(["boolean", "multivariate"]),
  stage: z.object({ name: z.string() }).optional(),
});
const FlagsResponseSchema = z.object({
  data: z.array(FlagSchema),
  totalCount: z.number().int().nonnegative(),
});
const MultivariateVersionsSchema = z.object({
  flagId: z.string(),
  flagType: z.literal("multivariate"),
  versions: z.array(
    z.object({
      environment: z.object({ id: z.string() }),
      currentVersion: z.boolean(),
      variants: z.record(z.string(), z.json()),
    }),
  ),
});

export const FlagsQuerySchema = EnvironmentQuerySchema.extend({
  sortBy: z
    .enum(["key", "name", "stage"])
    .default("key")
    .describe("Field to sort flags by"),
  sortOrder: z.enum(["asc", "desc"]).default("asc").describe("Sort direction"),
}).strict();
export const FlagCreateSchema = z
  .object({
    name: z.string().min(1, "Flag name is required"),
    key: z.string().min(1, "Flag key is required"),
    description: z.string().optional(),
  })
  .strict();
const flagsPath = (appId: string) => `/apps/${encodeURIComponent(appId)}/flags`;

export async function listFlags(
  appId: string,
  query: z.input<typeof FlagsQuerySchema>,
) {
  const response = await authRequest(flagsPath(appId), {
    params: FlagsQuerySchema.parse(query),
  });
  return FlagsResponseSchema.parse(response);
}

/** Collect current variant values from every production environment for type inference. */
export async function listFlagValues(
  appId: string,
  productionIds: readonly string[],
): Promise<FlagForTypes[]> {
  const [envId] = productionIds;
  if (!envId) throw new Error("No production environment found");

  const production = new Set(productionIds);
  const sortedProductionIds = [...production].sort();
  const { data, totalCount } = await listFlags(appId, { envId });
  if (data.length !== totalCount) {
    throw new Error("Cannot generate types from an incomplete flag list");
  }
  const flags: FlagForTypes[] = [];
  for (const { id, key, flagType } of data) {
    if (flagType === "boolean") {
      flags.push({ key, flagType });
      continue;
    }
    const { flagId, versions } = MultivariateVersionsSchema.parse(
      await authRequest(
        `${flagsPath(appId)}/${encodeURIComponent(id)}/targeting`,
      ),
    );
    const byEnvironment = new Map<string, JSONValue[]>();
    const unexpected = () =>
      new Error(
        `Unexpected current-version response for flag ${JSON.stringify(key)}`,
      );
    if (flagId !== id) throw unexpected();
    for (const { environment, currentVersion, variants } of versions) {
      if (!production.has(environment.id)) continue;
      if (!currentVersion || byEnvironment.has(environment.id))
        throw unexpected();
      // A variant key can have a different value in each environment.
      byEnvironment.set(environment.id, Object.values(variants));
    }
    flags.push({
      key,
      flagType,
      values: sortedProductionIds.flatMap(
        (productionId) => byEnvironment.get(productionId) ?? [],
      ),
    });
  }
  return flags;
}

export async function createFlag(
  appId: string,
  flag: z.input<typeof FlagCreateSchema>,
) {
  const response = await authRequest(flagsPath(appId), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      source: "event",
      flagType: "boolean",
      ...FlagCreateSchema.parse(flag),
    }),
  });
  return z.object({ flag: FlagSchema }).parse(response).flag;
}
