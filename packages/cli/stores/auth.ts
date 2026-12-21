import {
  chmod,
  mkdir,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { dirname } from "node:path";

import { AUTH_FILE, LEGACY_AUTH_FILE } from "../utils/constants.js";

/**
 * Credentials obtained through the OAuth flow for one Reflag base URL.
 *
 * `refreshToken`, `clientId` and `tokenEndpoint` let the CLI renew an expired
 * access token without opening the browser again.
 */
export type StoredCredentials = {
  accessToken: string;
  /** Epoch milliseconds. Absent for tokens saved by older CLI versions. */
  expiresAt?: number;
  refreshToken?: string;
  clientId?: string;
  tokenEndpoint?: string;
  revocationEndpoint?: string;
  /**
   * API URL the user signed in for. Personal tokens are only sent to, and
   * renewed for, this API.
   */
  apiUrl?: string;
  /**
   * Origin of the authorization server the user signed in with (and, for
   * servers other than Reflag's, confirmed). Tokens are only refreshed and
   * revoked at endpoints under it. Absent for sessions saved by CLI 2.1.x.
   */
  issuer?: string;
};

type AuthFile = {
  version: 2;
  credentials: Record<string, StoredCredentials>;
};

/**
 * Parse the auth file. Supports the current JSON format and the legacy
 * `baseUrl|token` line format written by CLI versions up to 2.0.x.
 */
export function parseAuthFile(content: string): Map<string, StoredCredentials> {
  const trimmed = content.trim();
  if (!trimmed) return new Map();

  if (trimmed.startsWith("{")) {
    const parsed = JSON.parse(trimmed) as Partial<AuthFile>;
    return new Map(
      Object.entries(parsed.credentials ?? {}).filter(
        ([, creds]) => typeof creds?.accessToken === "string",
      ),
    );
  }

  return new Map(
    trimmed
      .split("\n")
      .map((line) => {
        // Split on the last "|" only: tokens never contain it, but be safe.
        const separator = line.lastIndexOf("|");
        return [line.slice(0, separator), line.slice(separator + 1)] as const;
      })
      .filter(([baseUrl, token]) => baseUrl && token)
      .map(([baseUrl, accessToken]) => [baseUrl, { accessToken }]),
  );
}

export function serializeAuthFile(
  credentials: Map<string, StoredCredentials>,
): string {
  const file: AuthFile = {
    version: 2,
    credentials: Object.fromEntries(credentials),
  };
  return JSON.stringify(file, null, 2);
}

class AuthStore {
  protected credentials: Map<string, StoredCredentials> = new Map();
  protected apiKey: string | undefined;

  async initialize() {
    try {
      this.credentials = parseAuthFile(await readFile(AUTH_FILE, "utf-8"));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        // Not signed in with this version yet: import a 2.0.x login. It is
        // saved to the new file on the next change and the old file is left
        // as is for older CLI versions.
        try {
          this.credentials = parseAuthFile(
            await readFile(LEGACY_AUTH_FILE, "utf-8"),
          );
        } catch {
          // No legacy file either: signed out.
        }
      }
      // Otherwise the file is unreadable: treat as signed out.
      return;
    }
    // Older versions created the file with default permissions.
    await chmod(AUTH_FILE, 0o600).catch(() => {
      // Not supported on every platform (e.g. Windows); best effort.
    });
  }

  /**
   * Re-read one session from disk, e.g. after another CLI process may have
   * rotated its refresh token.
   */
  async reload(baseUrl: string): Promise<StoredCredentials | undefined> {
    try {
      const onDisk = parseAuthFile(await readFile(AUTH_FILE, "utf-8"));
      const credentials = onDisk.get(baseUrl);
      if (credentials) this.credentials.set(baseUrl, credentials);
      else this.credentials.delete(baseUrl);
      return credentials;
    } catch {
      return this.credentials.get(baseUrl);
    }
  }

  protected async save() {
    await mkdir(dirname(AUTH_FILE), { recursive: true });
    // The file holds bearer and refresh tokens. Write a new private file and
    // replace the old one, so tokens never land in a file others could read.
    const temp = `${AUTH_FILE}.${process.pid}.tmp`;
    try {
      await writeFile(temp, serializeAuthFile(this.credentials), {
        mode: 0o600,
        flag: "wx",
      });
      await rename(temp, AUTH_FILE);
    } catch (error) {
      await rm(temp, { force: true });
      throw error;
    }
  }

  /** Whether CLI 2.0.x's file still holds a login for `baseUrl`. */
  async hasLegacyLogin(baseUrl: string) {
    try {
      return parseAuthFile(await readFile(LEGACY_AUTH_FILE, "utf-8")).has(
        baseUrl,
      );
    } catch {
      return false;
    }
  }

  getToken(baseUrl: string) {
    return {
      token: this.apiKey || this.credentials.get(baseUrl)?.accessToken,
      isApiKey: !!this.apiKey,
    };
  }

  getCredentials(baseUrl: string): StoredCredentials | undefined {
    return this.credentials.get(baseUrl);
  }

  async setCredentials(baseUrl: string, credentials: StoredCredentials | null) {
    if (credentials) {
      this.credentials.set(baseUrl, credentials);
    } else {
      this.credentials.delete(baseUrl);
    }
    await this.save();
  }

  useApiKey(key: string) {
    this.apiKey = key;
  }

  isUsingApiKey() {
    return !!this.apiKey;
  }
}

export const authStore = new AuthStore();
