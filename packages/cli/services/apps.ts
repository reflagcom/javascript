import type {
  App as ApiApp,
  Environment as ApiEnvironment,
} from "@reflag/management-sdk";

import { authStore } from "../stores/auth.js";
import { configStore } from "../stores/config.js";
import { authRequest } from "../utils/auth.js";
import type { KeyFormat } from "../utils/gen.js";
import { getApi } from "./api.js";

type EnvironmentSummary = { id: string; name: string; isProduction: boolean };

type AppSummary = {
  id: string;
  name: string;
  demo: boolean;
  environments: EnvironmentSummary[];
};

type OrgSummary = {
  id: string;
  name: string;
  featureKeyFormat: KeyFormat;
};

export type Organization = OrgSummary & {
  apps: AppSummary[];
  /**
   * False for organizations a Reflag staff account can access without being
   * a member. Absent for API keys.
   */
  userIsMember?: boolean;
};
export type AppListItem = AppSummary & { org: OrgSummary };

/** Full app details from the management API: environments, stages and segments. */
export type App = ApiApp;
export type Environment = ApiEnvironment;

let organizations: Promise<Organization[]> | undefined;
const appCache = new Map<string, Promise<App>>();

async function fetchOrganizations(): Promise<Organization[]> {
  if (authStore.isUsingApiKey()) {
    // An API key is bound to one app; listApps returns just that app.
    const { data } = await getApi().listApps();
    const byOrg = new Map<string, Organization>();
    for (const { org, flagKeyFormat, ...app } of data) {
      const entry = byOrg.get(org.id) ?? {
        ...org,
        featureKeyFormat: flagKeyFormat,
        apps: [],
      };
      entry.apps.push(app);
      byOrg.set(org.id, entry);
    }
    return [...byOrg.values()];
  }

  // Personal sign-ins use the membership list rather than `listApps`, which
  // for Reflag staff returns every organization's apps.
  const { data } = await authRequest<{ data: Organization[] }>("/orgs");
  return data;
}

/**
 * Organizations (with their apps) you belong to, or the one pinned by
 * `orgId`. Pinning can select any accessible organization, including ones
 * Reflag staff can open without membership; listing never includes those.
 */
export async function listOrganizations(): Promise<Organization[]> {
  const orgs = await (organizations ??= fetchOrganizations());
  const orgId = configStore.getConfig("orgId");
  if (orgId === undefined) {
    return orgs.filter(({ userIsMember }) => userIsMember !== false);
  }

  const org = orgs.find(({ id }) => id === orgId);
  if (!org) {
    throw new Error(
      `Organization '${orgId}' was not found or is not accessible. Check --org-id or orgId in reflag.config.json.`,
    );
  }
  return [org];
}

export async function listApps(): Promise<AppListItem[]> {
  return (await listOrganizations()).flatMap(
    ({ id, name, featureKeyFormat, apps }) =>
      apps.map((app) => ({ ...app, org: { id, name, featureKeyFormat } })),
  );
}

/** Load one app by ID with a single request, without listing every organization. */
export async function getApp(id: string): Promise<App> {
  let pending = appCache.get(id);
  if (!pending) {
    pending = loadApp(id);
    appCache.set(id, pending);
  }
  return pending;
}

async function loadApp(id: string): Promise<App> {
  const orgId = configStore.getConfig("orgId");
  const scope = orgId === undefined ? "" : ` in organization '${orgId}'`;
  const notFound = () =>
    new Error(
      `App '${id}' was not found or is not accessible${scope}. Use \`reflag apps list\` to see available apps.`,
    );

  let app: App;
  try {
    app = await getApi().getApp({ appId: id });
  } catch (error) {
    const status = (error as { status?: number }).status;
    if (status === 403 || status === 404) throw notFound();
    throw error;
  }

  if (orgId !== undefined && app.org.id !== orgId) throw notFound();
  return app;
}

/**
 * Resolve an environment by ID or (case-insensitive) name. Without a
 * selector, use the app's production environment.
 */
export function resolveEnvironment(app: App, selector?: string): Environment {
  if (selector !== undefined) {
    if (!selector.trim()) {
      throw new Error(
        "--env is empty. Pass an environment name or ID, or leave the option out to use production.",
      );
    }
    const needle = selector.trim().toLowerCase();
    const env =
      app.environments.find(({ id }) => id === selector.trim()) ??
      app.environments.find(({ name }) => name.toLowerCase() === needle);
    if (!env) {
      throw new Error(
        `Environment '${selector}' was not found in app '${app.name}'. Available: ${app.environments
          .map(({ name, id }) => `${name} (${id})`)
          .join(", ")}.`,
      );
    }
    return env;
  }

  const production = app.environments.filter((env) => env.isProduction);
  if (production.length === 1) return production[0];
  if (!production.length) {
    throw new Error(
      `App '${app.name}' has no production environment. Pass --env to choose one.`,
    );
  }
  throw new Error(
    `App '${app.name}' has several production environments (${production
      .map(({ name }) => name)
      .join(", ")}). Pass --env to choose one.`,
  );
}
