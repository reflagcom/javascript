import { promises as fs } from "fs";
import path from "path";
import { setTimeout as delay } from "timers/promises";

import type {
  FlagDefinition,
  FlagValue,
  FlagsFallbackProvider,
  FlagsFallbackProviderContext,
  FlagsFallbackSnapshot,
} from "./types";
import { isObject } from "./utils";

export type FileFallbackProviderOptions = {
  /**
   * Directory where per-environment snapshots are stored.
   *
   * @defaultValue `path.join(process.cwd(), ".reflag")`
   */
  directory?: string;
};

export type S3FallbackProviderOptions = {
  /**
   * Bucket where snapshots are stored.
   */
  bucket: string;

  /**
   * Optional S3 client. A default client is created when omitted.
   */
  client?: {
    send(command: unknown): Promise<any>;
  };

  /**
   * Prefix for generated per-environment keys.
   *
   * @defaultValue `reflag/flags-fallback`
   */
  keyPrefix?: string;
};

export type GCSLegacyClient = {
  bucket(name: string): {
    file(path: string): {
      exists(): Promise<[boolean]>;
      download(): Promise<[Uint8Array]>;
      save(body: string, options: { contentType: string }): Promise<unknown>;
    };
  };
};

export type GCSGoogleApisClient = {
  objects: {
    get(
      params: {
        bucket: string;
        object: string;
        alt?: string;
      },
      options?: {
        responseType?: "arraybuffer";
      },
    ): Promise<{
      data: unknown;
    }>;
    insert(params: {
      bucket: string;
      name: string;
      uploadType: "media";
      media: {
        mimeType: string;
        body: string;
      };
    }): Promise<unknown>;
  };
};

export type GCSFallbackProviderClient = GCSLegacyClient | GCSGoogleApisClient;

export type GCSFallbackProviderOptions = {
  /**
   * Bucket where snapshots are stored.
   */
  bucket: string;

  /**
   * Optional GCS client. A default client is created when omitted.
   *
   * Accepts either a legacy `bucket().file()` client or a generated
   * `@googleapis/storage` client.
   *
   * TODO(next major): Replace this with a simpler object-store interface.
   */
  client?: GCSFallbackProviderClient;

  /**
   * Prefix for generated per-environment keys.
   *
   * @defaultValue `reflag/flags-fallback`
   */
  keyPrefix?: string;
};

type GCSObjectStore = {
  exists(bucket: string, objectPath: string): Promise<boolean>;
  download(bucket: string, objectPath: string): Promise<Uint8Array>;
  save(
    bucket: string,
    objectPath: string,
    body: string,
    options: { contentType: string },
  ): Promise<unknown>;
};

export type RedisFallbackProviderOptions = {
  /**
   * Optional Redis client. When omitted, a client is created using `REDIS_URL`.
   */
  client?: {
    get(key: string): Promise<string | null | undefined>;
    set(key: string, value: string): Promise<unknown>;
  };

  /**
   * Optional node-redis-compatible script executor for a supplied client.
   * Return the Redis script result so the provider can retry write conflicts.
   * Without it, custom clients check the stored version with `get` before
   * `set`, but cannot prevent races between writers.
   */
  eval?: (
    script: string,
    options: { keys: string[]; arguments: string[] },
  ) => Promise<unknown>;

  /**
   * Prefix for generated per-environment keys.
   *
   * @defaultValue `reflag:flags-fallback`
   */
  keyPrefix?: string;
};

// Validate the envelope in Node. Redis only writes if the exact value we
// validated is still stored. A missing ARGV[2] means we read an absent key.
const compareAndSetRedisSnapshot = `
if redis.call('GET', KEYS[1]) ~= (ARGV[2] or false) then
    return 0
end
redis.call('SET', KEYS[1], ARGV[1])
return 1
`;

export type StaticFallbackProviderOptions = {
  /**
   * Static fallback flags keyed by flag key.
   */
  flags: Record<string, FlagValue>;
};

function defaultSnapshotName(secretKeyHash: string) {
  return `flags-fallback-v2-${secretKeyHash.slice(0, 16)}.json`;
}

function snapshotFilePath(
  context: FlagsFallbackProviderContext,
  directory = path.join(process.cwd(), ".reflag"),
) {
  return path.join(directory, defaultSnapshotName(context.secretKeyHash));
}

function trimTrailingCharacter(value: string, character: string) {
  let endIndex = value.length;
  while (endIndex > 0 && value[endIndex - 1] === character) {
    endIndex -= 1;
  }
  return value.slice(0, endIndex);
}

function snapshotObjectKey(
  context: FlagsFallbackProviderContext,
  keyPrefix = "reflag/flags-fallback",
) {
  return `${trimTrailingCharacter(keyPrefix, "/")}/${defaultSnapshotName(context.secretKeyHash)}`;
}

function snapshotRedisKey(
  context: FlagsFallbackProviderContext,
  keyPrefix = "reflag:flags-fallback",
) {
  return `${trimTrailingCharacter(keyPrefix, ":")}:v2:${context.secretKeyHash.slice(0, 16)}`;
}

export function isFlagsFallbackSnapshot(
  value: unknown,
): value is FlagsFallbackSnapshot {
  return (
    isObject(value) &&
    value.version === 2 &&
    typeof value.savedAt === "string" &&
    Number.isFinite(Date.parse(value.savedAt)) &&
    (value.source === undefined || value.source === "static") &&
    (value.flagStateVersion === undefined ||
      (Number.isSafeInteger(value.flagStateVersion) &&
        value.flagStateVersion >= 0)) &&
    Array.isArray(value.flags) &&
    Array.isArray(value.segments)
  );
}

async function readBodyAsString(body: unknown) {
  if (typeof body === "string") return body;
  if (body instanceof Uint8Array) return Buffer.from(body).toString("utf-8");
  if (body instanceof ArrayBuffer) return Buffer.from(body).toString("utf-8");
  if (ArrayBuffer.isView(body)) {
    return Buffer.from(body.buffer, body.byteOffset, body.byteLength).toString(
      "utf-8",
    );
  }
  if (body && typeof body === "object") {
    if (
      "transformToString" in body &&
      typeof body.transformToString === "function"
    ) {
      return await body.transformToString();
    }
  }
  return undefined;
}

function parseSnapshot(raw: string) {
  const parsed = JSON.parse(raw);
  return isFlagsFallbackSnapshot(parsed) ? parsed : undefined;
}

function storedSnapshotVersion(raw: string | undefined) {
  try {
    return (raw ? parseSnapshot(raw)?.flagStateVersion : undefined) ?? -1;
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return -1; // A corrupt snapshot must not block recovery.
  }
}

function isNotFoundError(error: any) {
  return (
    error?.code === 404 ||
    error?.status === 404 ||
    error?.response?.status === 404 ||
    error?.$metadata?.httpStatusCode === 404
  );
}

function staticFlagDefinition(key: string, value: FlagValue): FlagDefinition {
  return {
    key,
    sourceVersionId: `static:${key}`,
    variants: { default: value },
    rules: [
      {
        id: "default",
        filter: { type: "constant", value: true },
        result: { type: "variant", variantKey: "default" },
      },
    ],
  };
}

async function createDefaultS3Client() {
  const { S3Client } = await import("@aws-sdk/client-s3");
  return new S3Client({});
}

function createLegacyGCSObjectStore(client: GCSLegacyClient): GCSObjectStore {
  return {
    async exists(bucket, objectPath) {
      const [exists] = await client.bucket(bucket).file(objectPath).exists();
      return exists;
    },

    async download(bucket, objectPath) {
      const [contents] = await client
        .bucket(bucket)
        .file(objectPath)
        .download();
      return contents;
    },

    async save(bucket, objectPath, body, options) {
      return client.bucket(bucket).file(objectPath).save(body, options);
    },
  };
}

function createGoogleApisGCSObjectStore(
  client: GCSGoogleApisClient,
): GCSObjectStore {
  return {
    async exists(bucket, objectPath) {
      try {
        await client.objects.get({
          bucket,
          object: objectPath,
        });
        return true;
      } catch (error) {
        if (isNotFoundError(error)) {
          return false;
        }
        throw error;
      }
    },

    async download(bucket, objectPath) {
      const response = await client.objects.get(
        {
          bucket,
          object: objectPath,
          alt: "media",
        },
        {
          responseType: "arraybuffer",
        },
      );

      if (response.data instanceof Uint8Array) {
        return response.data;
      }
      if (response.data instanceof ArrayBuffer) {
        return new Uint8Array(response.data);
      }

      throw new TypeError("Unexpected GCS download response body format");
    },

    async save(bucket, objectPath, body, options) {
      await client.objects.insert({
        bucket,
        name: objectPath,
        uploadType: "media",
        media: {
          mimeType: options.contentType,
          body,
        },
      });
    },
  };
}

function isGoogleApisGCSClient(
  client: GCSFallbackProviderClient,
): client is GCSGoogleApisClient {
  return (
    "objects" in client &&
    isObject(client.objects) &&
    typeof client.objects.get === "function" &&
    typeof client.objects.insert === "function"
  );
}

function createGCSObjectStore(
  client: GCSFallbackProviderClient,
): GCSObjectStore {
  if (isGoogleApisGCSClient(client)) {
    return createGoogleApisGCSObjectStore(client);
  }

  return createLegacyGCSObjectStore(client);
}

async function createDefaultGCSObjectStore(): Promise<GCSObjectStore> {
  const { auth, storage } = await import("@googleapis/storage");
  return createGoogleApisGCSObjectStore(
    storage({
      version: "v1",
      auth: new auth.GoogleAuth({
        scopes: ["https://www.googleapis.com/auth/devstorage.read_write"],
      }),
    }),
  );
}

export function createStaticFallbackProvider({
  flags,
}: StaticFallbackProviderOptions): FlagsFallbackProvider {
  return {
    async load() {
      return {
        version: 2,
        source: "static",
        savedAt: new Date().toISOString(),
        flags: Object.entries(flags).map(([key, value]) =>
          staticFlagDefinition(key, value),
        ),
        segments: [],
      };
    },

    async save() {
      // no-op
    },
  };
}

async function loadFileSnapshot(filePath: string) {
  try {
    return parseSnapshot(await fs.readFile(filePath, "utf-8"));
  } catch (error: any) {
    if (error?.code === "ENOENT") return undefined;
    throw error;
  }
}

async function acquireFileLock(lockPath: string) {
  for (let attempt = 0; ; attempt++) {
    try {
      await fs.mkdir(lockPath);
      return;
    } catch (error: any) {
      // Do not steal a stale-looking lock: its writer may still resume.
      if (error?.code !== "EEXIST" || attempt >= 100) throw error;
      await delay(20);
    }
  }
}

export function createFileFallbackProvider({
  directory,
}: FileFallbackProviderOptions = {}): FlagsFallbackProvider {
  return {
    load(context) {
      return loadFileSnapshot(snapshotFilePath(context, directory));
    },

    async save(context, snapshot) {
      const resolvedPath = snapshotFilePath(context, directory);
      await fs.mkdir(path.dirname(resolvedPath), { recursive: true });
      const tempPath = `${resolvedPath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const lockPath = `${resolvedPath}.lock`;
      try {
        await fs.writeFile(tempPath, JSON.stringify(snapshot), "utf-8");
        await acquireFileLock(lockPath);
        try {
          const current = await loadFileSnapshot(resolvedPath).catch(
            (error) => {
              if (!(error instanceof SyntaxError)) throw error;
              return undefined; // A corrupt file must not block recovery.
            },
          );
          if (
            (snapshot.flagStateVersion ?? -1) >=
            (current?.flagStateVersion ?? -1)
          ) {
            await fs.rename(tempPath, resolvedPath);
          }
        } finally {
          await fs.rmdir(lockPath);
        }
      } finally {
        await fs.rm(tempPath, { force: true });
      }
    },
  };
}

export function createS3FallbackProvider({
  bucket,
  client,
  keyPrefix,
}: S3FallbackProviderOptions): FlagsFallbackProvider {
  let defaultClient:
    | {
        send(command: unknown): Promise<any>;
      }
    | undefined;

  const getClient = async () => {
    defaultClient ??= client ?? (await createDefaultS3Client());
    return defaultClient;
  };

  return {
    async load(context) {
      const s3 = await getClient();
      const { GetObjectCommand } = await import("@aws-sdk/client-s3");

      try {
        const response = await s3.send(
          new GetObjectCommand({
            Bucket: bucket,
            Key: snapshotObjectKey(context, keyPrefix),
          }),
        );

        const body = await readBodyAsString(response.Body);
        if (!body) return undefined;

        return parseSnapshot(body);
      } catch (error: any) {
        if (error?.name === "NoSuchKey" || isNotFoundError(error)) {
          return undefined;
        }
        throw error;
      }
    },

    async save(context, snapshot) {
      const s3 = await getClient();
      const { PutObjectCommand } = await import("@aws-sdk/client-s3");

      await s3.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: snapshotObjectKey(context, keyPrefix),
          Body: JSON.stringify(snapshot),
          ContentType: "application/json",
        }),
      );
    },
  };
}

export function createGCSFallbackProvider({
  bucket,
  client,
  keyPrefix,
}: GCSFallbackProviderOptions): FlagsFallbackProvider {
  let defaultClient: GCSObjectStore | undefined;

  const getClient = async () => {
    defaultClient ??= client
      ? createGCSObjectStore(client)
      : await createDefaultGCSObjectStore();
    return defaultClient;
  };

  return {
    async load(context) {
      const storage = await getClient();
      const objectKey = snapshotObjectKey(context, keyPrefix);
      const exists = await storage.exists(bucket, objectKey);
      if (!exists) {
        return undefined;
      }

      const contents = await storage.download(bucket, objectKey);
      return parseSnapshot(Buffer.from(contents).toString("utf-8"));
    },

    async save(context, snapshot) {
      const storage = await getClient();
      await storage.save(
        bucket,
        snapshotObjectKey(context, keyPrefix),
        JSON.stringify(snapshot),
        {
          contentType: "application/json",
        },
      );
    },
  };
}

export function createRedisFallbackProvider({
  client,
  eval: evaluate,
  keyPrefix,
}: RedisFallbackProviderOptions = {}): FlagsFallbackProvider {
  let defaultClient:
    | ReturnType<typeof import("@redis/client").createClient>
    | undefined;
  let connectPromise: Promise<unknown> | undefined;

  const getDefaultClient = async () => {
    if (!process.env.REDIS_URL) {
      throw new Error(
        "fallbackProviders.redis() requires REDIS_URL to be set when no client is provided",
      );
    }

    if (!defaultClient) {
      const { createClient } = await import("@redis/client");
      defaultClient ??= createClient({ url: process.env.REDIS_URL });
    }

    if (!defaultClient.isOpen) {
      connectPromise ??= defaultClient.connect();
      await connectPromise;
    }

    return defaultClient;
  };

  const getWriter = async () => {
    if (client) return { redis: client, evaluate };
    const redis = await getDefaultClient();
    return { redis, evaluate: redis.eval.bind(redis) };
  };

  return {
    async load(context) {
      const redis = client ?? (await getDefaultClient());
      const raw = await redis.get(snapshotRedisKey(context, keyPrefix));
      if (!raw) {
        return undefined;
      }

      return parseSnapshot(raw);
    },

    async save(context, snapshot) {
      const key = snapshotRedisKey(context, keyPrefix);
      const payload = JSON.stringify(snapshot);
      const version = snapshot.flagStateVersion ?? -1;

      const { redis, evaluate: runScript } = await getWriter();

      for (let attempt = 0; ; attempt++) {
        const raw = (await redis.get(key)) ?? undefined;
        if (version < storedSnapshotVersion(raw)) return;

        if (!runScript) {
          // Preserve the get/set client API. This check is best effort, not atomic.
          await redis.set(key, payload);
          return;
        }

        const result = await runScript(compareAndSetRedisSnapshot, {
          keys: [key],
          arguments: raw === undefined ? [payload] : [payload, raw],
        });
        if (result === 1) return;
        if (result !== 0) {
          throw new Error("Unexpected Redis fallback script result");
        }
        if (attempt >= 9) {
          throw new Error("Redis fallback snapshot kept changing during save");
        }
        await delay(5);
      }
    },
  };
}
