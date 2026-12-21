import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  utimes,
  writeFile,
} from "node:fs/promises";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  AuthStore,
  LockTimeoutError,
  parseAuthFile,
  type StoredCredentials,
} from "../stores/auth.js";

let dir: string;
let file: string;

const session = (accessToken: string, refreshToken = `r-${accessToken}`) =>
  ({
    accessToken,
    refreshToken,
    clientId: "client",
  }) satisfies StoredCredentials;

const newStore = async (options = {}) => {
  const store = new AuthStore({
    file,
    legacyFile: join(dir, "legacy"),
    ...options,
  });
  await store.initialize();
  return store;
};

// Above the default pid_max, so no process has it.
const deadOwner = `2147483646\n${hostname()}`;

const age = async (path: string, ms: number) => {
  const then = new Date(Date.now() - ms);
  await utimes(path, then, then);
};

const readStored = async () => parseAuthFile(await readFile(file, "utf-8"));

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "reflag-auth-store-"));
  file = join(dir, "credentials.json");
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("AuthStore", () => {
  it("keeps sessions other processes saved for other base URLs", async () => {
    const a = await newStore();
    const b = await newStore();

    await a.setCredentials("https://a.example", session("a"));
    await b.setCredentials("https://b.example", session("b"));

    const stored = await readStored();
    expect(stored.get("https://a.example")?.accessToken).toBe("a");
    expect(stored.get("https://b.example")?.accessToken).toBe("b");
  });

  it("loses no write when many stores save at once", async () => {
    const stores = await Promise.all(
      Array.from({ length: 8 }, () => newStore()),
    );
    await Promise.all(
      stores.flatMap((store, i) =>
        [0, 1, 2].map((j) =>
          store.setCredentials(`https://${i}-${j}.example`, session(`${i}`)),
        ),
      ),
    );

    expect((await readStored()).size).toBe(24);
    expect(await readdir(dir)).toEqual(["credentials.json"]);
  });

  it("removes only its own base URL's session", async () => {
    const a = await newStore();
    await a.setCredentials("https://a.example", session("a"));
    const b = await newStore();
    await b.setCredentials("https://b.example", session("b"));

    await a.setCredentials("https://a.example", null);

    expect([...(await readStored()).keys()]).toEqual(["https://b.example"]);
  });

  it("doesn't save over a session renewed meanwhile", async () => {
    const original = session("old", "r1");
    const a = await newStore();
    await a.setCredentials("https://a.example", original);
    const b = await newStore();

    const renewed = session("renewed-by-b", "r2");
    await expect(
      b.setCredentials("https://a.example", renewed, { expect: original }),
    ).resolves.toBe(true);

    await expect(
      a.setCredentials("https://a.example", session("stale", "r3"), {
        expect: original,
      }),
    ).resolves.toBe(false);
    expect((await readStored()).get("https://a.example")).toEqual(renewed);
    // The refusing store now holds what is on disk.
    expect(a.getCredentials("https://a.example")).toEqual(renewed);
  });

  it("doesn't save a refresh over a logout done meanwhile", async () => {
    const original = session("old");
    const a = await newStore();
    await a.setCredentials("https://a.example", original);
    const b = await newStore();
    await b.setCredentials("https://a.example", null);

    await expect(
      a.setCredentials("https://a.example", session("new"), {
        expect: original,
      }),
    ).resolves.toBe(false);
    expect(await readStored()).toEqual(new Map());
    expect(a.getCredentials("https://a.example")).toBeUndefined();
  });

  it("recovers an old lock whose owner never wrote its pid", async () => {
    const lock = `${file}.lock`;
    await writeFile(lock, "");
    await age(lock, 60_000);
    const store = await newStore({ staleLockMs: 10_000, lockTimeoutMs: 1000 });

    await store.setCredentials("https://a.example", session("a"));

    expect((await readStored()).has("https://a.example")).toBe(true);
    expect(await readdir(dir)).toEqual(["credentials.json"]);
  });

  it("doesn't take an old lock from a process that still runs", async () => {
    const lock = `${file}.lock`;
    await writeFile(lock, String(process.pid));
    await age(lock, 60_000);
    const store = await newStore({ staleLockMs: 10_000, lockTimeoutMs: 100 });

    await expect(
      store.setCredentials("https://a.example", session("a")),
    ).rejects.toBeInstanceOf(LockTimeoutError);
    await expect(readFile(lock, "utf-8")).resolves.toBe(String(process.pid));
  });

  it("recovers a lock abandoned far longer than any write takes", async () => {
    const lock = `${file}.lock`;
    await writeFile(lock, String(process.pid));
    await age(lock, 60 * 60_000);
    const store = await newStore({ lockTimeoutMs: 1000 });

    await store.setCredentials("https://a.example", session("a"));

    expect((await readStored()).has("https://a.example")).toBe(true);
  });

  it("serializes writers that recover the same dead lock", async () => {
    for (let round = 0; round < 10; round++) {
      await rm(file, { force: true });
      await writeFile(`${file}.lock`, deadOwner);
      const stores = await Promise.all(
        Array.from({ length: 6 }, () => newStore({ lockTimeoutMs: 5000 })),
      );
      await Promise.all(
        stores.map((store, i) =>
          store.setCredentials(`https://${i}.example`, session(`${i}`)),
        ),
      );
      expect((await readStored()).size).toBe(6);
      expect(await readdir(dir)).toEqual(["credentials.json"]);
    }
  });

  it("waits while another waiter reclaims a lock", async () => {
    await writeFile(`${file}.lock`, deadOwner);
    await writeFile(`${file}.lock.reclaim`, String(process.pid));
    const store = await newStore({ lockTimeoutMs: 100 });

    await expect(
      store.setCredentials("https://a.example", session("a")),
    ).rejects.toBeInstanceOf(LockTimeoutError);
  });

  it("recovers from a crash while reclaiming a lock", async () => {
    await writeFile(`${file}.lock`, deadOwner);
    await writeFile(`${file}.lock.reclaim`, "2147483646");
    await age(`${file}.lock.reclaim`, 60_000);
    const store = await newStore({ lockTimeoutMs: 1000 });

    await store.setCredentials("https://a.example", session("a"));

    expect(await readdir(dir)).toEqual(["credentials.json"]);
  });

  it.skipIf(process.getuid?.() === 0 || process.platform === "win32")(
    "doesn't drop saved sessions when the file can't be read",
    async () => {
      const store = await newStore();
      await store.setCredentials("https://a.example", session("a"));
      await chmod(file, 0o000);

      try {
        await expect(
          store.setCredentials("https://b.example", session("b")),
        ).rejects.toThrow();
      } finally {
        await chmod(file, 0o600);
      }
      expect([...(await readStored()).keys()]).toEqual(["https://a.example"]);
      expect(await readdir(dir)).toEqual(["credentials.json"]);
    },
  );

  it("replaces a corrupt file, so signing in repairs it", async () => {
    await writeFile(file, "{ not json");
    const store = await newStore();

    await store.setCredentials("https://a.example", session("a"));

    expect([...(await readStored()).keys()]).toEqual(["https://a.example"]);
  });

  it("recovers a lock whose process has exited", async () => {
    await writeFile(`${file}.lock`, deadOwner);
    const store = await newStore({ lockTimeoutMs: 1000 });

    await store.setCredentials("https://a.example", session("a"));

    expect((await readStored()).has("https://a.example")).toBe(true);
  });

  it("doesn't reclaim a lock by pid for another host", async () => {
    await writeFile(`${file}.lock`, "2147483646\nanother-host");
    const store = await newStore({ lockTimeoutMs: 100 });

    await expect(
      store.setCredentials("https://a.example", session("a")),
    ).rejects.toBeInstanceOf(LockTimeoutError);
  });

  it("recovers an abandoned lock from another host", async () => {
    const lock = `${file}.lock`;
    await writeFile(lock, "2147483646\nanother-host");
    await age(lock, 60 * 60_000);
    const store = await newStore({ lockTimeoutMs: 1000 });

    await store.setCredentials("https://a.example", session("a"));

    expect((await readStored()).has("https://a.example")).toBe(true);
  });

  it("doesn't save over a renewal that kept the refresh token", async () => {
    const original = session("old", "r1");
    const a = await newStore();
    await a.setCredentials("https://a.example", original);
    const b = await newStore();

    const renewed = session("renewed-by-b", "r1");
    await expect(
      b.setCredentials("https://a.example", renewed, { expect: original }),
    ).resolves.toBe(true);

    await expect(
      a.setCredentials("https://a.example", session("stale", "r1"), {
        expect: original,
      }),
    ).resolves.toBe(false);
    await expect(
      a.setCredentials("https://a.example", null, { expect: original }),
    ).resolves.toBe(false);
    expect((await readStored()).get("https://a.example")).toEqual(renewed);
  });

  it("waits for a held lock", async () => {
    const lock = `${file}.lock`;
    await writeFile(lock, String(process.pid));
    const store = await newStore();
    setTimeout(() => void rm(lock), 100);

    await store.setCredentials("https://a.example", session("a"));

    expect((await readStored()).has("https://a.example")).toBe(true);
  });

  it("gives up on a lock that stays held", async () => {
    await writeFile(`${file}.lock`, String(process.pid));
    const store = await newStore({ lockTimeoutMs: 100 });

    await expect(
      store.setCredentials("https://a.example", session("a")),
    ).rejects.toBeInstanceOf(LockTimeoutError);
  });

  it("releases the lock when saving fails", async () => {
    const store = await newStore();
    // A directory where the file should be makes the write fail.
    await mkdir(file);

    await expect(
      store.setCredentials("https://a.example", session("a")),
    ).rejects.toThrow();
    expect(await readdir(dir)).toEqual(["credentials.json"]);

    await rm(file, { recursive: true });
    await store.setCredentials("https://a.example", session("a"));
    expect((await readStored()).has("https://a.example")).toBe(true);
  });

  it("carries a 2.0 login over on the first save", async () => {
    await writeFile(join(dir, "legacy"), "https://old.example|legacy-token\n");
    const store = await newStore();

    await store.setCredentials("https://a.example", session("a"));

    const stored = await readStored();
    expect(stored.get("https://old.example")).toEqual({
      accessToken: "legacy-token",
    });
    expect(stored.has("https://a.example")).toBe(true);
  });
});
