import os from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const CLIENT_VERSION_HEADER_NAME = "reflag-sdk-version";
export const CLIENT_VERSION_HEADER_VALUE = (version: string) =>
  `cli/${version}`;

export const CONFIG_FILE_NAME = "reflag.config.json";
/** Credentials (with refresh tokens) written by CLI 2.1 and later. */
export const AUTH_FILE = join(os.homedir(), ".reflag-credentials.json");
/**
 * Line-based token file of CLI 2.0.x. Read to import an existing login, but
 * never written, so an older project-local CLI can keep using it.
 */
export const LEGACY_AUTH_FILE = join(os.homedir(), ".reflag-auth");
export const SCHEMA_URL = `https://unpkg.com/@reflag/cli@latest/schema.json`;

export const DEFAULT_BASE_URL = "https://app.reflag.com";
export const DEFAULT_API_URL = `${DEFAULT_BASE_URL}/api`;
/**
 * Authorization server that the default Reflag API advertises. Signing in
 * anywhere else needs the user's confirmation.
 */
export const DEFAULT_OAUTH_ISSUER = "https://clerk.reflag.com";
export const DEFAULT_TYPES_OUTPUT = join("gen", "flags.d.ts");
export const TYPE_FORMATS = ["react", "node", "vue"] as const;
export type TypeFormat = (typeof TYPE_FORMATS)[number];

export const DEFAULT_AUTH_TIMEOUT = 60000; // 60 seconds

export const MODULE_ROOT = fileURLToPath(import.meta.url).substring(
  0,
  fileURLToPath(import.meta.url).lastIndexOf("cli") + 3,
);
