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
import { hostname } from "node:os";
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
 * client, refresh token and access token. The access token tells renewals
 * apart when the server keeps the refresh token. Used to commit a refresh
 * only if no other process renewed, replaced or removed the session meanwhile.
 */
export function isSameSession(
  current: StoredCredentials | undefined,
  expected: StoredCredentials | undefined,
) {
  if (!current || !expected) return current === expected;
  return (
    current.clientId === expected.clientId &&
    current.refreshToken === expected.refreshToken &&
    current.accessToken === expected.accessToken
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
  /**
   * A lock whose owner never wrote its pid and that is older than this was
   * left by a crash. A lock whose owner has exited is stale right away.
   */
  staleLockMs?: number;
  /**
   * A lock older than this is stale even if a process with its pid runs (the
   * pid was reused, or the lock was taken on another host). Holders keep the
   * lock for milliseconds, so this only ever reclaims abandoned locks.
   */
  abandonedLockMs?: number;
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
  protected readonly reclaimFile: string;
  protected readonly staleLockMs: number;
  protected readonly abandonedLockMs: number;
  protected readonly lockTimeoutMs: number;

  constructor({
    file = AUTH_FILE,
    legacyFile = LEGACY_AUTH_FILE,
    staleLockMs = 10_000,
    abandonedLockMs = 5 * 60_000,
    lockTimeoutMs = 15_000,
  }: AuthStoreOptions = {}) {
    this.file = file;
    this.legacyFile = legacyFile;
    this.lockFile = `${file}.lock`;
    this.reclaimFile = `${file}.lock.reclaim`;
    this.staleLockMs = staleLockMs;
    this.abandonedLockMs = abandonedLockMs;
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
        this.credentials = await this.readLegacy().catch(
          // Unreadable: signed out.
          () => new Map<string, StoredCredentials>(),
        );
      }
      // Otherwise the file is unreadable: treat as signed out.
      return;
    }
    // Older versions created the file with default permissions.
    await chmod(this.file, 0o600).catch(() => {
      // Not supported on every platform (e.g. Windows); best effort.
    });
  }

  /** Read CLI 2.0.x's file. Throws if it exists but can't be read. */
  protected async readLegacy() {
    let content: string;
    try {
      content = await readFile(this.legacyFile, "utf-8");
    } catch (error) {
      // No legacy file either: signed out.
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return new Map<string, StoredCredentials>();
      }
      throw error;
    }
    try {
      return parseAuthFile(content);
    } catch {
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
    let ino: number;
    for (let attempt = 0; ; attempt++) {
      try {
        const handle = await open(this.lockFile, "wx", 0o600);
        try {
          await handle.writeFile(`${process.pid}\n${hostname()}`);
          ({ ino } = await handle.stat());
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
      // Remove the lock only if it is still ours.
      const current = await stat(this.lockFile).catch(() => undefined);
      if (current?.ino === ino) await rm(this.lockFile, { force: true });
    }
  }

  /**
   * Look at the lock file. Returns `undefined` if there is none, otherwise
   * what identifies this lock and whether its owner is gone.
   */
  protected async inspectLock() {
    try {
      const { ino, mtimeMs } = await stat(this.lockFile);
      const content = await readFile(this.lockFile, "utf-8");
      const age = Date.now() - mtimeMs;
      // The owner writes its pid and host right after creating the file.
      const [pidText = "", host] = content.split("\n");
      const pid = Number(pidText);
      const stale = !(Number.isInteger(pid) && pid > 0)
        ? age > this.staleLockMs
        : age > this.abandonedLockMs ||
          // A pid only says something about processes on this machine. Even
          // here, a container may not see the pid of a live owner outside it
          // (and vice versa); it usually has a hostname of its own, though.
          (host === hostname() && !isRunning(pid));
      return { ino, mtimeMs, content, stale };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw error;
    }
  }

  /**
   * Remove a lock left by a crashed process. Returns whether the lock is
   * gone, so taking it can be tried again right away.
   *
   * Waiters reclaim one at a time, under `${file}.lock.reclaim`, and remove
   * the lock only if it is still the one they found stale. A waiter that
   * decided late can't remove a lock another waiter took meanwhile.
   */
  protected async removeStaleLock() {
    const inspected = await this.inspectLock();
    if (!inspected) return true;
    if (!inspected.stale) return false;
    try {
      await writeFile(this.reclaimFile, String(process.pid), {
        flag: "wx",
        mode: 0o600,
      });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      // Another waiter is reclaiming. It holds this for a moment only: an
      // old one was left by a crash.
      const reclaim = await stat(this.reclaimFile).catch(() => undefined);
      if (reclaim && Date.now() - reclaim.mtimeMs > this.staleLockMs) {
        await rm(this.reclaimFile, { force: true });
      }
      return false;
    }
    try {
      const current = await this.inspectLock();
      if (!current) return true;
      if (
        current.ino !== inspected.ino ||
        current.mtimeMs !== inspected.mtimeMs ||
        current.content !== inspected.content
      ) {
        // Replaced meanwhile: decide again on the next attempt.
        return false;
      }
      await rm(this.lockFile, { force: true });
      return true;
    } finally {
      await rm(this.reclaimFile, { force: true });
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
      // Corrupt content can't be fixed by trying again: start over, as
      // `initialize` does, so signing in repairs the file. A failed read
      // (e.g. EACCES or EIO) aborts the write rather than drop sessions.
      if (error instanceof SyntaxError) {
        return new Map<string, StoredCredentials>();
      }
      throw error;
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
