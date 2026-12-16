import { Readable } from "node:stream";
import {
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  type GetObjectCommandOutput,
  HeadBucketCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { Upload } from "@aws-sdk/lib-storage";

export const S3_CONNECTION_TIMEOUT_MS = 10_000;
export const S3_SOCKET_TIMEOUT_MS = 30_000;

export interface S3Config {
  bucket: string;
  region: string;
  endpoint: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle: boolean;
  prefix: string;
  connectionTimeout?: number;
  socketTimeout?: number;
  requestTimeout?: number;
}

let config: S3Config | null = null;
let client: S3Client | null = null;

export function configureS3(opts: S3Config): void {
  config = opts;
  client = null; // Reset so next getClient() picks up new config
}

function cfg(): S3Config {
  if (!config) {
    throw new Error("S3 storage not configured. Call configureS3() first.");
  }
  return config;
}

function buildS3Client(c: S3Config): S3Client {
  const connectionTimeout = c.connectionTimeout ?? S3_CONNECTION_TIMEOUT_MS;
  const socketTimeout = c.socketTimeout ?? S3_SOCKET_TIMEOUT_MS;
  const requestTimeout = c.requestTimeout ?? 0;
  const instance = new S3Client({
    region: c.region,
    endpoint: c.endpoint || undefined,
    forcePathStyle: c.forcePathStyle,
    credentials: {
      accessKeyId: c.accessKeyId,
      secretAccessKey: c.secretAccessKey,
    },
    requestHandler: {
      connectionTimeout,
      socketTimeout,
      ...(requestTimeout > 0 ? { requestTimeout, throwOnRequestTimeout: true } : {}),
    },
  });
  instance.middlewareStack?.add(
    (next) => async (args) => {
      const result = await next(args);
      armResponseBodyTimeoutFor(
        (result.response as { body?: unknown } | undefined)?.body,
        socketTimeout,
      );
      return result;
    },
    { step: "deserialize", priority: "low", name: "armResponseBodyTimeoutMiddleware" },
  );
  return instance;
}

function getClient(): S3Client {
  if (!client) {
    client = buildS3Client(cfg());
  }
  return client;
}

function fileKey(storedName: string): string {
  const prefix = cfg().prefix ? `${cfg().prefix}/` : "";
  return `${prefix}files/${storedName}`;
}

function thumbKey(storedName: string): string {
  const prefix = cfg().prefix ? `${cfg().prefix}/` : "";
  return `${prefix}thumbs/${storedName}.thumb.jpg`;
}

const armedResponseBodies = new WeakSet<object>();

function armResponseBodyTimeoutFor<T>(body: T, socketTimeout: number): T {
  if (typeof body !== "object" || body === null || armedResponseBodies.has(body)) {
    return body;
  }
  const readable = body as {
    setTimeout?: (msecs: number, callback: () => void) => unknown;
    destroy?: (err?: Error) => void;
    listenerCount?: (event: string) => number;
    once?: (event: string, listener: () => void) => void;
    socket?: unknown;
  };
  if (
    socketTimeout > 0 &&
    typeof readable.setTimeout === "function" &&
    (!("socket" in readable) || Boolean(readable.socket))
  ) {
    armedResponseBodies.add(body);
    readable.setTimeout(socketTimeout, () => {
      const timeoutError = Object.assign(
        new Error(`S3 response body stream timed out after ${socketTimeout} ms of inactivity`),
        { name: "TimeoutError", code: "ETIMEDOUT" },
      );
      if (typeof readable.listenerCount === "function" && readable.listenerCount("error") === 0) {
        readable.once?.("error", () => {});
      }
      readable.destroy?.(timeoutError);
    });
  }
  return body;
}

function armResponseBodyTimeout<T>(body: T): T {
  return armResponseBodyTimeoutFor(body, cfg().socketTimeout ?? S3_SOCKET_TIMEOUT_MS);
}

function requireObjectBody(response: GetObjectCommandOutput, key: string) {
  if (!response.Body) {
    throw new Error(`S3 object response for ${key} did not include a body`);
  }
  return armResponseBodyTimeout(response.Body);
}

export async function checkConnection(): Promise<void> {
  try {
    await getClient().send(new HeadBucketCommand({ Bucket: cfg().bucket }));
  } catch (err) {
    // HEAD responses carry no body, so the SDK deserializes a missing-bucket
    // 404 from HeadBucket as NotFound rather than NoSuchBucket. HeadBucket has
    // no object key, so any missing-object 404 shape here means the bucket
    // itself is gone (#996).
    if (isMissingObjectError(err)) {
      (err as { name?: string }).name = "NoSuchBucket";
    }
    throw err;
  }
}

/**
 * True when a getObject/getObjectStream rejection is S3 reporting the object
 * missing: NoSuchKey, or an unmodeled 404 from an S3-compatible store (the
 * SDK stamps every dispatched error with $metadata). NoSuchBucket also
 * arrives as HTTP 404 but means the whole bucket is gone, a storage outage
 * rather than a missing file, so it stays a fault. Caveat: that carve-out
 * only works for GetObject and HeadBucket (checkConnection) callers. HEAD
 * responses carry no body, so for HeadObject the SDK yields the same
 * NotFound/404 shape whether the key or the whole bucket is missing, and
 * callers that probe with HeadObject disambiguate a miss via checkConnection.
 * Service faults (AccessDenied, credential rejection, 5xx) and errors that
 * did not come from the SDK return false.
 */
const ALLOWED_NOT_FOUND_KEYS: ReadonlySet<string> = new Set([
  "name",
  "message",
  "stack",
  "cause",
  "$fault",
  "$retryable",
  "$metadata",
  "$response",
]);

export function isMissingObjectError(error: unknown): boolean {
  if (typeof error !== "object" || error === null || !("$metadata" in error)) return false;
  const e = error as {
    name?: string;
    message?: unknown;
    code?: unknown;
    Code?: unknown;
    $metadata?: { httpStatusCode?: number };
    $response?: { headers?: Record<string, unknown> };
  };
  if (typeof e.code === "string" || "$responseBodyText" in error) {
    return false;
  }
  if (e.name === "NoSuchKey") return true;
  if (e.name !== "NotFound" || e.$metadata?.httpStatusCode !== 404) return false;
  const headers = e.$response?.headers;
  if (headers && typeof headers === "object") {
    for (const [k, v] of Object.entries(headers)) {
      if (
        k.toLowerCase() === "content-type" &&
        typeof v === "string" &&
        /^\s*(?:text\/html|application\/xhtml\+xml)\b/i.test(v)
      ) {
        return false;
      }
    }
  }
  if (e.Code === "NotFound") return true;
  if (
    typeof e.message === "string" &&
    e.message !== "" &&
    e.message !== "UnknownError" &&
    e.message !== "NotFound"
  ) {
    return false;
  }
  return Object.keys(error).every((k) => ALLOWED_NOT_FOUND_KEYS.has(k));
}

export async function putObject(storedName: string, buffer: Buffer): Promise<void> {
  await getClient().send(
    new PutObjectCommand({
      Bucket: cfg().bucket,
      Key: fileKey(storedName),
      Body: buffer,
    }),
  );
}

export async function getObject(storedName: string, signal?: AbortSignal): Promise<Buffer> {
  signal?.throwIfAborted();
  const key = fileKey(storedName);
  const command = new GetObjectCommand({
    Bucket: cfg().bucket,
    Key: key,
  });
  let response: GetObjectCommandOutput;
  try {
    response = await (signal
      ? getClient().send(command, { abortSignal: signal })
      : getClient().send(command));
  } catch (err) {
    const errName = (err as { name?: unknown } | null)?.name;
    const errCode = (err as { code?: unknown } | null)?.code;
    if (
      signal?.aborted &&
      (err === signal.reason ||
        errName === "AbortError" ||
        errName === "RequestAbortedError" ||
        errCode === "ECONNRESET")
    ) {
      throw signal.reason instanceof Error
        ? signal.reason
        : Object.assign(new Error("The operation was aborted"), { name: "AbortError" });
    }
    throw err;
  }
  const body = requireObjectBody(response, key);
  const abortBody = () => {
    const reason =
      signal?.reason instanceof Error
        ? signal.reason
        : Object.assign(new Error("The operation was aborted"), { name: "AbortError" });
    const readable = body as {
      listenerCount?: (event: string) => number;
      once?: (event: string, listener: () => void) => void;
      destroy?: (err?: Error) => void;
    };
    if (typeof readable.listenerCount === "function" && readable.listenerCount("error") === 0) {
      readable.once?.("error", () => {});
    }
    readable.destroy?.(reason);
  };
  if (signal?.aborted) {
    abortBody();
    signal.throwIfAborted();
  }
  signal?.addEventListener("abort", abortBody, { once: true });
  try {
    const bytes = await body.transformToByteArray();
    signal?.throwIfAborted();
    return Buffer.from(bytes);
  } finally {
    signal?.removeEventListener("abort", abortBody);
  }
}

export async function getObjectStream(storedName: string): Promise<Readable> {
  const key = fileKey(storedName);
  const response = await getClient().send(
    new GetObjectCommand({
      Bucket: cfg().bucket,
      Key: key,
    }),
  );
  return requireObjectBody(response, key) as Readable;
}

/**
 * S3's DeleteObject succeeds for a key that isn't there, so a failure here is a
 * real one (AccessDenied, expired credentials, a missing bucket, the network)
 * and must reach the caller rather than orphan the object (#1455). Some
 * S3-compatible stores do answer a missing key with NoSuchKey or a 404; that is
 * the one "already gone" case let through.
 */
export async function deleteObject(storedName: string): Promise<void> {
  try {
    await getClient().send(
      new DeleteObjectCommand({
        Bucket: cfg().bucket,
        Key: fileKey(storedName),
      }),
    );
  } catch (err) {
    if (!isMissingObjectError(err)) throw err;
  }
}

export async function getThumbnail(storedName: string): Promise<Buffer | null> {
  try {
    const key = thumbKey(storedName);
    const response = await getClient().send(
      new GetObjectCommand({
        Bucket: cfg().bucket,
        Key: key,
      }),
    );
    return Buffer.from(await requireObjectBody(response, key).transformToByteArray());
  } catch (err) {
    if (isMissingObjectError(err)) return null;
    throw err;
  }
}

function sniffThumbnailContentType(buffer: Buffer): "image/webp" | "image/png" | "image/jpeg" {
  if (
    buffer.length >= 12 &&
    buffer[0] === 0x52 &&
    buffer[1] === 0x49 &&
    buffer[2] === 0x46 &&
    buffer[3] === 0x46 &&
    buffer[8] === 0x57 &&
    buffer[9] === 0x45 &&
    buffer[10] === 0x42 &&
    buffer[11] === 0x50
  ) {
    return "image/webp";
  }
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return "image/png";
  }
  return "image/jpeg";
}

export async function putThumbnail(storedName: string, buffer: Buffer): Promise<void> {
  await getClient().send(
    new PutObjectCommand({
      Bucket: cfg().bucket,
      Key: thumbKey(storedName),
      Body: buffer,
      ContentType: sniffThumbnailContentType(buffer),
    }),
  );
}

export async function deleteThumbnail(storedName: string): Promise<void> {
  try {
    await getClient().send(
      new DeleteObjectCommand({
        Bucket: cfg().bucket,
        Key: thumbKey(storedName),
      }),
    );
  } catch (err) {
    if (!isMissingObjectError(err)) throw err;
  }
}

// ---------------------------------------------------------------------------
// Generic object operations for uploads/ and outputs/ processing artifacts.
// Called by apps/api/src/lib/object-storage.ts when STORAGE_MODE=s3.
// Keys are passed verbatim (e.g. "outputs/<jobId>/result.png") and joined
// with the configured S3_PREFIX, consistent with fileKey/thumbKey above.
// ---------------------------------------------------------------------------

export interface GenericObjectInfo {
  key: string;
  size: number;
  mtimeMs: number;
}

function genericKey(key: string): string {
  const prefix = cfg().prefix ? `${cfg().prefix}/` : "";
  return `${prefix}${key}`;
}

export async function putGenericObject(key: string, data: Buffer): Promise<void> {
  await getClient().send(
    new PutObjectCommand({
      Bucket: cfg().bucket,
      Key: genericKey(key),
      Body: data,
    }),
  );
}

export async function putGenericObjectStream(
  key: string,
  source: AsyncIterable<Buffer>,
  signal?: AbortSignal,
): Promise<void> {
  const upload = new Upload({
    client: getClient(),
    params: {
      Bucket: cfg().bucket,
      Key: genericKey(key),
      // @aws-sdk/lib-storage Upload only accepts string|Uint8Array|Buffer|Readable|
      // ReadableStream|Blob. A bare AsyncIterable (the counter() generator from
      // object-storage.putObjectStream) is none of those, so S3 uploads failed with
      // "Body Data is unsupported format". Wrap it in a real Node Readable.
      Body: Readable.from(source),
    },
  });
  const abortUpload = () => {
    void upload.abort().catch(() => {});
  };
  signal?.addEventListener("abort", abortUpload, { once: true });
  if (signal?.aborted) abortUpload();
  try {
    await upload.done();
    signal?.throwIfAborted();
  } catch (err) {
    const errName = (err as { name?: unknown } | null)?.name;
    if (
      signal?.aborted &&
      signal.reason instanceof Error &&
      (err === signal.reason || errName === "AbortError" || errName === "RequestAbortedError")
    ) {
      throw signal.reason;
    }
    throw err;
  } finally {
    signal?.removeEventListener("abort", abortUpload);
  }
}

export async function getGenericObjectStream(
  key: string,
  range?: { start: number; end?: number },
): Promise<Readable> {
  const fullKey = genericKey(key);
  const params: { Bucket: string; Key: string; Range?: string } = {
    Bucket: cfg().bucket,
    Key: fullKey,
  };
  if (range) {
    params.Range = `bytes=${range.start}-${range.end ?? ""}`;
  }
  const response = await getClient().send(new GetObjectCommand(params));
  return requireObjectBody(response, fullKey) as Readable;
}

export async function getGenericObjectSize(key: string): Promise<number> {
  const response = await getClient().send(
    new HeadObjectCommand({
      Bucket: cfg().bucket,
      Key: genericKey(key),
    }),
  );
  return response.ContentLength ?? 0;
}

export async function deleteGenericObject(key: string): Promise<void> {
  try {
    await getClient().send(
      new DeleteObjectCommand({
        Bucket: cfg().bucket,
        Key: genericKey(key),
      }),
    );
  } catch (err) {
    if (!isMissingObjectError(err)) throw err;
  }
}

export async function deleteGenericPrefix(prefix: string): Promise<void> {
  const fullPrefix = genericKey(prefix.endsWith("/") ? prefix : `${prefix}/`);
  let continuationToken: string | undefined;
  do {
    const list = await getClient().send(
      new ListObjectsV2Command({
        Bucket: cfg().bucket,
        Prefix: fullPrefix,
        ContinuationToken: continuationToken,
      }),
    );
    const keys = (list.Contents ?? []).map((o) => o.Key).filter((k): k is string => !!k);
    if (keys.length > 0) {
      // DeleteObjects supports up to 1000 keys per call
      for (let i = 0; i < keys.length; i += 1000) {
        const batch = keys.slice(i, i + 1000);
        const deleteResult = await getClient().send(
          new DeleteObjectsCommand({
            Bucket: cfg().bucket,
            Delete: { Objects: batch.map((Key) => ({ Key })) },
          }),
        );
        if (deleteResult.Errors && deleteResult.Errors.length > 0) {
          const summary = deleteResult.Errors.map((e) => `${e.Key}: ${e.Code}`).join(", ");
          throw Object.assign(new Error(`S3 DeleteObjects partial failure: ${summary}`), {
            $metadata: deleteResult.$metadata ?? {},
          });
        }
      }
    }
    continuationToken = list.IsTruncated ? list.NextContinuationToken : undefined;
  } while (continuationToken);
}

export async function listGenericObjects(prefix: string): Promise<GenericObjectInfo[]> {
  const fullPrefix = genericKey(prefix.endsWith("/") ? prefix : `${prefix}/`);
  const s3Prefix = cfg().prefix ? `${cfg().prefix}/` : "";
  const out: GenericObjectInfo[] = [];
  let continuationToken: string | undefined;
  do {
    const list = await getClient().send(
      new ListObjectsV2Command({
        Bucket: cfg().bucket,
        Prefix: fullPrefix,
        ContinuationToken: continuationToken,
      }),
    );
    for (const obj of list.Contents ?? []) {
      if (!obj.Key) continue;
      // Strip the S3_PREFIX to return keys in the caller's namespace
      const key =
        s3Prefix && obj.Key.startsWith(s3Prefix) ? obj.Key.slice(s3Prefix.length) : obj.Key;
      out.push({
        key,
        size: obj.Size ?? 0,
        mtimeMs: obj.LastModified ? obj.LastModified.getTime() : 0,
      });
    }
    continuationToken = list.IsTruncated ? list.NextContinuationToken : undefined;
  } while (continuationToken);
  return out;
}

// Lists the top-level "job directories" under a prefix (uploads/ or outputs/).
// Uses ListObjectsV2 with Delimiter="/" to get CommonPrefixes. S3 does not
// store directory mtime, so we set mtimeMs=0. The TTL sweeper should instead
// rely on the jobs table's updatedAt column for expiry decisions; this listing
// only provides the directory keys for matching against job records.
export async function listGenericJobDirs(
  prefix: "uploads" | "outputs",
): Promise<GenericObjectInfo[]> {
  const fullPrefix = genericKey(`${prefix}/`);
  const s3Prefix = cfg().prefix ? `${cfg().prefix}/` : "";
  const out: GenericObjectInfo[] = [];
  let continuationToken: string | undefined;
  do {
    const list = await getClient().send(
      new ListObjectsV2Command({
        Bucket: cfg().bucket,
        Prefix: fullPrefix,
        Delimiter: "/",
        ContinuationToken: continuationToken,
      }),
    );
    for (const cp of list.CommonPrefixes ?? []) {
      if (!cp.Prefix) continue;
      // Strip S3_PREFIX and trailing slash to normalize: "outputs/jobId"
      let key =
        s3Prefix && cp.Prefix.startsWith(s3Prefix) ? cp.Prefix.slice(s3Prefix.length) : cp.Prefix;
      key = key.replace(/\/$/, "");
      out.push({ key, size: 0, mtimeMs: 0 });
    }
    continuationToken = list.IsTruncated ? list.NextContinuationToken : undefined;
  } while (continuationToken);
  return out;
}

export interface S3BrowseEntry {
  name: string;
  path: string;
  type: "directory" | "file";
  size: number;
  lastModified: string | null;
  contentType: string | null;
}

export interface S3BrowseResult {
  path: string;
  entries: S3BrowseEntry[];
  nextCursor: string | null;
}

export interface S3SourceDownload {
  stream: Readable;
  size: number | null;
  contentType: string | null;
}

export interface S3SourceBrowser {
  browse(
    subPath: string,
    opts?: { limit?: number; cursor?: string; signal?: AbortSignal },
  ): Promise<S3BrowseResult>;
  openDownload(
    filePath: string,
    opts?: { maxBytes?: number; signal?: AbortSignal },
  ): Promise<S3SourceDownload>;
  destroy(): void;
}

function trimSlashes(value: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && value[start] === "/") start++;
  while (end > start && value[end - 1] === "/") end--;
  return value.slice(start, end);
}

/**
 * Isolated read-only S3 browser for remote tool inputs (#170). Holds its own
 * S3Client so an instance running STORAGE_MODE=s3 on one bucket can expose a
 * separate bucket or prefix as a user-browsable input source without touching
 * the backing-store singleton configured by configureS3().
 */
export function createS3SourceBrowser(opts: S3Config): S3SourceBrowser {
  const sourceClient = buildS3Client(opts);
  const socketTimeout = opts.socketTimeout ?? S3_SOCKET_TIMEOUT_MS;
  const cleanPrefix = trimSlashes(opts.prefix.trim());
  const baseDir = cleanPrefix ? `${cleanPrefix}/` : "";

  return {
    async browse(subPath, browseOpts = {}) {
      const cleanSubPath = trimSlashes(subPath);
      const targetPrefix = cleanSubPath ? `${baseDir}${cleanSubPath}/` : baseDir;
      const maxKeys = Math.max(1, Math.min(500, browseOpts.limit ?? 200));
      const command = new ListObjectsV2Command({
        Bucket: opts.bucket,
        Prefix: targetPrefix,
        Delimiter: "/",
        MaxKeys: maxKeys,
        ...(browseOpts.cursor ? { ContinuationToken: browseOpts.cursor } : {}),
      });
      const list = await (browseOpts.signal
        ? sourceClient.send(command, { abortSignal: browseOpts.signal })
        : sourceClient.send(command));

      const directories: S3BrowseEntry[] = [];
      for (const cp of list.CommonPrefixes ?? []) {
        if (!cp.Prefix?.startsWith(targetPrefix)) continue;
        const name = cp.Prefix.slice(targetPrefix.length).replace(/\/+$/, "");
        if (!name || name.includes("/") || name === "." || name === "..") continue;
        directories.push({
          name,
          path: cleanSubPath ? `${cleanSubPath}/${name}` : name,
          type: "directory",
          size: 0,
          lastModified: null,
          contentType: null,
        });
      }

      const files: S3BrowseEntry[] = [];
      for (const obj of list.Contents ?? []) {
        if (!obj.Key || obj.Key === targetPrefix || !obj.Key.startsWith(targetPrefix)) continue;
        const name = obj.Key.slice(targetPrefix.length);
        if (!name || name.includes("/") || name === "." || name === "..") continue;
        files.push({
          name,
          path: cleanSubPath ? `${cleanSubPath}/${name}` : name,
          type: "file",
          size: obj.Size ?? 0,
          lastModified: obj.LastModified ? obj.LastModified.toISOString() : null,
          contentType: null,
        });
      }

      const collator = new Intl.Collator("en", { sensitivity: "base", numeric: true });
      directories.sort((a, b) => collator.compare(a.name, b.name));
      files.sort((a, b) => collator.compare(a.name, b.name));

      return {
        path: cleanSubPath,
        entries: [...directories, ...files],
        nextCursor:
          list.IsTruncated && list.NextContinuationToken ? list.NextContinuationToken : null,
      };
    },

    async openDownload(filePath, downloadOpts = {}) {
      const cleanFile = trimSlashes(filePath);
      const fullKey = `${baseDir}${cleanFile}`;
      const command = new GetObjectCommand({
        Bucket: opts.bucket,
        Key: fullKey,
      });
      const response = await (downloadOpts.signal
        ? sourceClient.send(command, { abortSignal: downloadOpts.signal })
        : sourceClient.send(command));
      const size = typeof response.ContentLength === "number" ? response.ContentLength : null;
      if (
        downloadOpts.maxBytes !== undefined &&
        downloadOpts.maxBytes > 0 &&
        size !== null &&
        size > downloadOpts.maxBytes
      ) {
        (response.Body as { destroy?: () => void } | undefined)?.destroy?.();
        throw Object.assign(
          new Error(`Object exceeds the maximum allowed size (${downloadOpts.maxBytes} bytes)`),
          {
            statusCode: 413 as const,
            code: "PAYLOAD_TOO_LARGE" as const,
            limitBytes: downloadOpts.maxBytes,
          },
        );
      }
      if (!response.Body) {
        throw new Error(`S3 object response for ${fullKey} did not include a body`);
      }
      return {
        stream: armResponseBodyTimeoutFor(response.Body, socketTimeout) as Readable,
        size,
        contentType: response.ContentType?.split(";")[0]?.trim() || null,
      };
    },

    destroy() {
      sourceClient.destroy();
    },
  };
}
