import { readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import { join } from "node:path";

import { gt } from "semver";

import { MODULE_ROOT } from "./constants.js";

const UPDATE_CHECK_FILE = join(os.homedir(), ".reflag-cli-update-check.json");
const UPDATE_CHECK_TTL_MS = 24 * 60 * 60 * 1000;
const UPDATE_CHECK_TIMEOUT_MS = 1500;

export async function current() {
  try {
    const packageJsonPath = join(MODULE_ROOT, "package.json");
    const packageJsonContent = await readFile(packageJsonPath, "utf-8");
    const packageInfo: {
      version: string;
      name: string;
    } = JSON.parse(packageJsonContent);

    return {
      version: packageInfo.version,
      name: packageInfo.name,
    };
  } catch (error) {
    throw new Error(
      `Failed to read current version: ${error instanceof Error ? error.message : "Unknown error"}`,
    );
  }
}

async function getLatestVersionFromNpm(packageName: string): Promise<string> {
  const response = await fetch(`https://registry.npmjs.org/${packageName}`, {
    headers: { accept: "application/vnd.npm.install-v1+json" },
    signal: AbortSignal.timeout(UPDATE_CHECK_TIMEOUT_MS),
  });

  if (!response.ok) {
    throw new Error(
      `Failed to fetch package info: ${response.status} ${response.statusText}`,
    );
  }

  const data = (await response.json()) as { "dist-tags": { latest: string } };
  return data["dist-tags"].latest;
}

type UpdateCheckCache = { checkedAt: number; latestVersion: string };

async function readCache(): Promise<UpdateCheckCache | undefined> {
  try {
    const cache = JSON.parse(
      await readFile(UPDATE_CHECK_FILE, "utf-8"),
    ) as UpdateCheckCache;
    if (
      typeof cache.latestVersion === "string" &&
      Date.now() - cache.checkedAt < UPDATE_CHECK_TTL_MS
    ) {
      return cache;
    }
  } catch {
    // Missing or unreadable cache.
  }
  return undefined;
}

/**
 * Compare the installed version with the latest on npm. The npm lookup runs
 * at most once a day and is skipped in CI or with REFLAG_NO_UPDATE_CHECK.
 */
export async function checkLatest() {
  const { version: currentVersion, name: packageName } = await current();

  if (process.env.CI || process.env.REFLAG_NO_UPDATE_CHECK) {
    return {
      currentVersion,
      latestVersion: currentVersion,
      isNewerAvailable: false,
    };
  }

  let latestVersion = (await readCache())?.latestVersion;
  if (!latestVersion) {
    latestVersion = await getLatestVersionFromNpm(packageName);
    await writeFile(
      UPDATE_CHECK_FILE,
      JSON.stringify({ checkedAt: Date.now(), latestVersion }),
    ).catch(() => {
      // Caching is an optimization only.
    });
  }

  return {
    currentVersion,
    latestVersion,
    isNewerAvailable: gt(latestVersion, currentVersion),
  };
}
