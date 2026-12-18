import { z } from "zod";

import type {
  CreateFlagRequest,
  FlagHeader,
  Schema0,
  UpdateEntityFlagsBody,
  UpdateFlagRequest,
} from "@reflag/management-sdk";

import { authRequest } from "../utils/auth.js";
import type { FlagForTypes } from "../utils/gen.js";
import type { JSONValue } from "../utils/json.js";
import { getApi } from "./api.js";

export type Flag = FlagHeader;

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

/** All active flags of an app, sorted by key. */
export async function listFlags(appId: string): Promise<Flag[]> {
  const { data, totalCount } = await getApi().listFlags({ appId });
  if (data.length !== totalCount) {
    throw new Error("Received an incomplete flag list");
  }
  return [...data].sort((a, b) => a.key.localeCompare(b.key));
}

/** Find one flag by key (or ID). */
export async function getFlag(appId: string, keyOrId: string): Promise<Flag> {
  const flags = await listFlags(appId);
  const flag =
    flags.find(({ key }) => key === keyOrId) ??
    flags.find(({ id }) => id === keyOrId);
  if (!flag) {
    throw new Error(
      `Flag '${keyOrId}' was not found. Archived flags are not listed; use \`reflag flags list\` to see active flags.`,
    );
  }
  return flag;
}

/** Collect current variant values from every production environment for type inference. */
export async function listFlagValues(
  appId: string,
  productionIds: readonly string[],
): Promise<FlagForTypes[]> {
  if (!productionIds.length) throw new Error("No production environment found");

  const production = new Set(productionIds);
  const sortedProductionIds = [...production].sort();
  const data = await listFlags(appId);
  const flags: FlagForTypes[] = [];
  for (const { id, key, flagType } of data) {
    if (flagType === "boolean") {
      flags.push({ key, flagType });
      continue;
    }
    // Variant values per environment aren't part of the public management
    // API yet, so this uses the endpoint the Reflag app uses.
    const { flagId, versions } = MultivariateVersionsSchema.parse(
      await authRequest(
        `/apps/${encodeURIComponent(appId)}/flags/${encodeURIComponent(id)}/targeting`,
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

export async function createFlag(appId: string, flag: CreateFlagRequest) {
  const { flag: created } = await getApi().createFlag({
    appId,
    flagType: "boolean",
    ...flag,
  });
  return created;
}

export async function updateFlag(
  appId: string,
  flagKey: string,
  update: UpdateFlagRequest,
) {
  if (!Object.values(update).some((value) => value !== undefined)) {
    throw new Error("Nothing to update. Pass at least one change option.");
  }
  const { flag } = await getApi().updateFlag({ appId, flagKey, ...update });
  return flag;
}

export async function getFlagTargeting(
  appId: string,
  flagKey: string,
  envId: string,
) {
  return getApi().getFlagTargeting({ appId, flagKey, envId });
}

export type EntityKind = "company" | "user";

export async function getEntityFlags(
  kind: EntityKind,
  appId: string,
  envId: string,
  entityId: string,
) {
  const api = getApi();
  const { data } =
    kind === "company"
      ? await api.getCompanyFlags({ appId, envId, companyId: entityId })
      : await api.getUserFlags({ appId, envId, userId: entityId });
  return [...data].sort((a, b) => a.key.localeCompare(b.key));
}

export async function updateEntityFlags(
  kind: EntityKind,
  appId: string,
  envId: string,
  entityId: string,
  body: UpdateEntityFlagsBody,
) {
  const api = getApi();
  return kind === "company"
    ? api.updateCompanyFlags({ appId, envId, companyId: entityId, ...body })
    : api.updateUserFlags({ appId, envId, userId: entityId, ...body });
}

export async function upsertEntity(
  kind: EntityKind,
  appId: string,
  envId: string,
  entityId: string,
  { name, attributes }: { name?: string; attributes?: Record<string, Schema0> },
) {
  const api = getApi();
  return kind === "company"
    ? api.upsertCompany({
        appId,
        envId,
        companyId: entityId,
        name,
        attributes,
      })
    : api.upsertUser({ appId, envId, userId: entityId, name, attributes });
}

export async function deleteEntity(
  kind: EntityKind,
  appId: string,
  envId: string,
  entityId: string,
  { deleteUsers }: { deleteUsers?: boolean } = {},
) {
  const api = getApi();
  if (kind === "company") {
    await api.deleteCompany({
      appId,
      envId,
      companyId: entityId,
      // The API deletes the company's users unless told otherwise.
      deleteUsers: deleteUsers ?? false,
    });
  } else {
    await api.deleteUser({ appId, envId, userId: entityId });
  }
}
