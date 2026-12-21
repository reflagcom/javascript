import {
  chmod,
  mkdir,
  open,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { dirname } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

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

/**
 * Whether `current` is still the session `expected` describes: the same OAuth
 * client and refresh token. Used to commit a refresh only if no other process
 * rotated, replaced or removed the session meanwhile.
 */
export function isSameSession(
  current: StoredCredentials | undefined,
  expected: StoredCredentials | undefined,
) {
  if (!current || !expected) return current === expected;
  return (
    current.clientId === expected.clientId &&
    current.refreshToken === expected.refreshToken &&
    (current.refreshToken !== undefined ||
      current.accessToken === expected.accessToken)
  );
}

export type SetCredentialsOptions = {
  /**
   * Only write if the stored session is still this one (see `isSameSession`).
   * `null` expects no stored session.
   */
  expect?: StoredCredentials | null;
};

export type AuthStoreOptions = {
  file?: string;
  legacyFile?: string;
  /** A lock older than this was left by a crashed process. */
  staleLockMs?: number;
  /** Give up waiting for the lock after this long. */
  lockTimeoutMs?: number;
};

export class LockTimeoutError extends Error {
  constructor(lockFile: string) {
    super(
      `Timed out waiting for another Reflag CLI command to save credentials. If none is running, delete ${lockFile} and try again.`,
    );
    this.name = "LockTimeoutError";
  }
}

function isRunning(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: it exists but belongs to someone else.
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

export class AuthStore {
  protected credentials: Map<string, StoredCredentials> = new Map();
  protected apiKey: string | undefined;
  protected readonly file: string;
  protected readonly legacyFile: string;
  protected readonly lockFile: string;
  protected readonly staleLockMs: number;
  protected readonly lockTimeoutMs: number;

  constructor({
    file = AUTH_FILE,
    legacyFile = LEGACY_AUTH_FILE,
    staleLockMs = 10_000,
    lockTimeoutMs = 15_000,
  }: AuthStoreOptions = {}) {
    this.file = file;
    this.legacyFile = legacyFile;
    this.lockFile = `${file}.lock`;
    this.staleLockMs = staleLockMs;
    this.lockTimeoutMs = lockTimeoutMs;
  }

  async initialize() {
    try {
      this.credentials = parseAuthFile(await readFile(this.file, "utf-8"));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        // Not signed in with this version yet: import a 2.0.x login. It is
        // saved to the new file on the next change and the old file is left
        // as is for older CLI versions.
        this.credentials = await this.readLegacy();
      }
      // Otherwise the file is unreadable: treat as signed out.
      return;
    }
    // Older versions created the file with default permissions.
    await chmod(this.file, 0o600).catch(() => {
      // Not supported on every platform (e.g. Windows); best effort.
    });
  }

  protected async readLegacy() {
    try {
      return parseAuthFile(await readFile(this.legacyFile, "utf-8"));
    } catch {
      // No legacy file either: signed out.
      return new Map<string, StoredCredentials>();
    }
  }

  /**
   * Re-read one session from disk, e.g. after another CLI process may have
   * rotated its refresh token.
   */
  async reload(baseUrl: string): Promise<StoredCredentials | undefined> {
    try {
      const onDisk = parseAuthFile(await readFile(this.file, "utf-8"));
      const credentials = onDisk.get(baseUrl);
      if (credentials) this.credentials.set(baseUrl, credentials);
      else this.credentials.delete(baseUrl);
      return credentials;
    } catch {
      return this.credentials.get(baseUrl);
    }
  }

  /**
   * Run `fn` holding `${file}.lock`, so read-modify-write cycles of the
   * credentials file by concurrent CLI processes don't interleave. The lock
   * is held only for local file access, never across network calls.
   */
  protected async withLock<T>(fn: () => Promise<T>): Promise<T> {
    await mkdir(dirname(this.lockFile), { recursive: true });
    const deadline = Date.now() + this.lockTimeoutMs;
    for (let attempt = 0; ; attempt++) {
      try {
        const handle = await open(this.lockFile, "wx", 0o600);
        try {
          await handle.writeFile(String(process.pid));
        } finally {
          await handle.close();
        }
        break;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      }
      if (await this.removeStaleLock()) continue;
      if (Date.now() >= deadline) throw new LockTimeoutError(this.lockFile);
      await sleep(Math.min(10 * 2 ** attempt, 200) * (0.5 + Math.random()));
    }
    try {
      return await fn();
    } finally {
      await rm(this.lockFile, { force: true });
    }
  }

  /** Remove a lock left by a crashed process. Returns whether it did. */
  protected async removeStaleLock() {
    try {
      const { mtimeMs } = await stat(this.lockFile);
      let stale = Date.now() - mtimeMs > this.staleLockMs;
      if (!stale) {
        // The owner writes its pid right after creating the file.
        const pid = Number(await readFile(this.lockFile, "utf-8"));
        stale = Number.isInteger(pid) && pid > 0 && !isRunning(pid);
      }
      if (!stale) return false;
      // Move it aside first, so only one waiter removes this lock.
      const aside = `${this.lockFile}.${process.pid}.stale`;
      await rename(this.lockFile, aside);
      await rm(aside, { force: true });
      return true;
    } catch (error) {
      // Released or removed meanwhile: try again right away.
      return (error as NodeJS.ErrnoException).code === "ENOENT";
    }
  }

  /** Read the stored sessions. Call with the lock held. */
  protected async readLocked() {
    try {
      return parseAuthFile(await readFile(this.file, "utf-8"));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return this.readLegacy();
      }
      // Unreadable or corrupt: start over, as `initialize` does.
      return new Map<string, StoredCredentials>();
    }
  }

  protected async write(credentials: Map<string, StoredCredentials>) {
    await mkdir(dirname(this.file), { recursive: true });
    // The file holds bearer and refresh tokens. Write a new private file and
    // replace the old one, so tokens never land in a file others could read.
    const temp = `${this.file}.${process.pid}.tmp`;
    try {
      await writeFile(temp, serializeAuthFile(credentials), {
        mode: 0o600,
        flag: "wx",
      });
      await rename(temp, this.file);
    } catch (error) {
      await rm(temp, { force: true });
      throw error;
    }
  }

  /** Whether CLI 2.0.x's file still holds a login for `baseUrl`. */
  async hasLegacyLogin(baseUrl: string) {
    try {
      return parseAuthFile(await readFile(this.legacyFile, "utf-8")).has(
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

  /**
   * Save (or with `null`, remove) the session for `baseUrl`. Sessions for
   * other base URLs are re-read from disk and kept as they are there.
   *
   * With `expect`, the write happens only if the stored session is still the
   * expected one. Returns `false` if it wasn't; the store then holds the
   * session found on disk (see `getCredentials`).
   */
  async setCredentials(
    baseUrl: string,
    credentials: StoredCredentials | null,
    { expect }: SetCredentialsOptions = {},
  ): Promise<boolean> {
    return this.withLock(async () => {
      const onDisk = await this.readLocked();
      if (
        expect !== undefined &&
        !isSameSession(onDisk.get(baseUrl), expect ?? undefined)
      ) {
        this.credentials = onDisk;
        return false;
      }
      if (credentials) onDisk.set(baseUrl, credentials);
      else onDisk.delete(baseUrl);
      await this.write(onDisk);
      this.credentials = onDisk;
      return true;
    });
  }

  useApiKey(key: string) {
    this.apiKey = key;
  }

  isUsingApiKey() {
    return !!this.apiKey;
  }
}

export const authStore = new AuthStore();
