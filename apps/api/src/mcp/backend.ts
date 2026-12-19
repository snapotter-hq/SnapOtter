import { randomUUID } from "node:crypto";
import { extname } from "node:path";
import { mimeForExt } from "@snapotter/shared";
import { sanitizeFilename } from "../lib/filename.js";
import { validateFetchUrl } from "../lib/ssrf.js";

export type McpTransportMode = "http" | "stdio";

export interface McpApiResponse {
  status: number;
  headers: Headers;
  body: Buffer;
}

export interface LoadedInputFile {
  filename: string;
  contentType: string;
  buffer: Buffer;
}

export interface JobSettlement {
  jobId: string;
  status: "completed";
  result: Record<string, unknown>;
}

export interface McpApiTransport {
  mode: McpTransportMode;
  baseUrl?: string;
  request: (opts: {
    method: string;
    path: string;
    headers?: Record<string, string>;
    body?: Buffer | string;
  }) => Promise<McpApiResponse>;
  /**
   * Optional direct job waiter (used by the in-process Fastify HTTP route to
   * watch the jobs table directly without spinning HTTP poll requests). When
   * omitted, the server polls GET /api/v1/jobs/:jobId over `request()`.
   */
  waitForJob?: (jobId: string, timeoutMs: number) => Promise<JobSettlement>;
  isBundleInstalled?: (
    bundleId: string,
    toolId: string,
  ) => Promise<boolean | null> | boolean | null;
  /**
   * Present only on the local stdio CLI transport (`stdio-transport.ts`). Never
   * attached on the server-side HTTP `/api/v1/mcp` route.
   */
  readLocalFile?: (filePath: string) => Promise<LoadedInputFile>;
  writeLocalFile?: (
    outputPath: string,
    fallbackFilename: string,
    bytes: Buffer,
  ) => Promise<{ path: string; bytes: number }>;
}

export class McpToolCallError extends Error {
  readonly code?: string;
  readonly reason?: string;
  readonly status?: number;
  readonly details?: unknown;

  constructor(
    message: string,
    opts?: {
      code?: string;
      reason?: string;
      status?: number;
      details?: unknown;
      cause?: unknown;
    },
  ) {
    super(message, opts?.cause ? { cause: opts.cause } : undefined);
    this.name = "McpToolCallError";
    this.code = opts?.code;
    this.reason = opts?.reason;
    this.status = opts?.status;
    this.details = opts?.details;
  }
}

export interface MultipartField {
  name: string;
  value: string;
}

export interface MultipartFilePart {
  fieldName: string;
  filename: string;
  contentType?: string;
  buffer: Buffer;
}

function escapeMultipartToken(value: string): string {
  return value.replace(/[\r\n"]/g, "_");
}

/**
 * Assemble an RFC 7578 multipart/form-data payload as a single Buffer so the
 * exact same framing works across in-process `app.inject()` and `fetch()`.
 */
export function buildMultipartBody(
  fields: readonly MultipartField[],
  files: readonly MultipartFilePart[],
): { body: Buffer; contentType: string } {
  const boundary = `----SnapOtterMcpBoundary${randomUUID().replace(/-/g, "")}`;
  const chunks: Buffer[] = [];

  for (const field of fields) {
    const safeName = escapeMultipartToken(field.name);
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${safeName}"\r\n\r\n`,
        "utf8",
      ),
    );
    chunks.push(Buffer.from(field.value, "utf8"));
    chunks.push(Buffer.from("\r\n", "utf8"));
  }

  for (const file of files) {
    const safeField = escapeMultipartToken(file.fieldName);
    const safeFilename = escapeMultipartToken(sanitizeFilename(file.filename || "file"));
    const ext = extname(safeFilename).toLowerCase().replace(/^\./, "");
    const mime = file.contentType || (ext ? mimeForExt(ext) : "application/octet-stream");
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${safeField}"; filename="${safeFilename}"\r\nContent-Type: ${escapeMultipartToken(mime)}\r\n\r\n`,
        "utf8",
      ),
    );
    chunks.push(file.buffer);
    chunks.push(Buffer.from("\r\n", "utf8"));
  }

  chunks.push(Buffer.from(`--${boundary}--\r\n`, "utf8"));
  return {
    body: Buffer.concat(chunks),
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
}

export function parseJsonResponse<T = Record<string, unknown>>(res: McpApiResponse): T {
  const text = res.body.toString("utf8");
  let parsed: unknown = {};
  if (text.length > 0) {
    try {
      parsed = JSON.parse(text);
    } catch {
      if (res.status >= 400) {
        throw new McpToolCallError(`API request failed with HTTP ${res.status}`, {
          status: res.status,
          code: "BAD_REQUEST",
        });
      }
      throw new McpToolCallError(`API returned non-JSON response (HTTP ${res.status})`, {
        status: res.status,
        code: "INTERNAL_ERROR",
      });
    }
  }

  if (res.status >= 400) {
    const errObj =
      parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {};
    const message =
      typeof errObj.error === "string" && errObj.error.length > 0
        ? errObj.error
        : `API request failed with HTTP ${res.status}`;
    throw new McpToolCallError(message, {
      status: res.status,
      code: typeof errObj.code === "string" ? errObj.code : undefined,
      details:
        errObj.details ??
        (errObj.feature
          ? {
              feature: errObj.feature,
              featureName: errObj.featureName,
              estimatedSize: errObj.estimatedSize,
            }
          : undefined),
    });
  }

  return parsed as T;
}

const MIME_TO_DEFAULT_EXT: Readonly<Record<string, string>> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "image/avif": ".avif",
  "image/svg+xml": ".svg",
  "image/tiff": ".tiff",
  "image/bmp": ".bmp",
  "application/pdf": ".pdf",
  "application/json": ".json",
  "text/plain": ".txt",
  "text/csv": ".csv",
  "text/html": ".html",
  "text/markdown": ".md",
  "audio/mpeg": ".mp3",
  "audio/wav": ".wav",
  "audio/flac": ".flac",
  "audio/ogg": ".ogg",
  "video/mp4": ".mp4",
  "video/webm": ".webm",
  "application/zip": ".zip",
};

interface FetchUrlsRouteResponse {
  results?: Array<
    | {
        success: true;
        url: string;
        filename: string;
        contentType: string;
        size: number;
        downloadUrl: string;
      }
    | {
        success: false;
        url: string;
        error?: string;
        code?: string;
      }
  >;
}

/**
 * Fetch a remote input URL safely by pre-validating its scheme and DNS/IP range
 * with `validateFetchUrl` (blocking loopback, RFC1918, link-local metadata, and
 * IPv6 private CIDRs) and delegating the actual download to SnapOtter's
 * `/api/v1/fetch-urls` endpoint (which enforces pinned-IP `safeFetch` across
 * redirects, `MAX_URL_FETCH_SIZE`, `URL_FETCH_CONCURRENCY`, SVG sanitization,
 * and `requireFileAccess`).
 */
export async function fetchUrlInputSafely(
  url: string,
  transport: McpApiTransport,
  overrideFilename?: string,
): Promise<LoadedInputFile> {
  try {
    await validateFetchUrl(url);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new McpToolCallError(`Refused or failed to fetch URL: ${msg}`, {
      code: "VALIDATION_ERROR",
      status: 400,
      cause: err,
    });
  }

  const stageRes = await transport.request({
    method: "POST",
    path: "/api/v1/fetch-urls",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ urls: [url] }),
  });
  const stageBody = parseJsonResponse<FetchUrlsRouteResponse>(stageRes);
  const item = stageBody.results?.[0];
  if (!item) {
    throw new McpToolCallError("URL fetch returned no result entry", {
      code: "INTERNAL_ERROR",
      status: 500,
    });
  }
  if (!item.success) {
    throw new McpToolCallError(
      `Refused or failed to fetch URL: ${item.error || "URL fetch failed"}`,
      {
        code: typeof item.code === "string" ? item.code : "BAD_REQUEST",
        status: 400,
      },
    );
  }

  const dlRes = await transport.request({
    method: "GET",
    path: item.downloadUrl,
  });
  if (dlRes.status >= 400) {
    parseJsonResponse(dlRes);
  }
  if (dlRes.body.length === 0) {
    throw new McpToolCallError("URL returned an empty response body", {
      code: "VALIDATION_ERROR",
      status: 400,
    });
  }

  const contentType =
    item.contentType?.split(";")[0]?.trim().toLowerCase() || "application/octet-stream";
  let derivedName = overrideFilename
    ? sanitizeFilename(overrideFilename.slice(0, 200))
    : sanitizeFilename(item.filename);
  if (!extname(derivedName) && MIME_TO_DEFAULT_EXT[contentType]) {
    derivedName = `${derivedName}${MIME_TO_DEFAULT_EXT[contentType]}`;
  }

  return {
    filename: derivedName,
    contentType,
    buffer: dlRes.body,
  };
}

const POLL_INITIAL_MS = 100;
const POLL_MAX_MS = 1500;
export const DEFAULT_JOB_WAIT_TIMEOUT_MS = 300_000;
export const MAX_JOB_WAIT_TIMEOUT_MS = 1_800_000;

function sleep(ms: number): Promise<void> {
  return new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
}

export async function pollJobViaApi(
  transport: McpApiTransport,
  jobId: string,
  timeoutMs: number,
): Promise<JobSettlement> {
  if (transport.waitForJob) {
    return transport.waitForJob(jobId, timeoutMs);
  }

  const deadline = Date.now() + timeoutMs;
  let delay = POLL_INITIAL_MS;

  for (;;) {
    const res = await transport.request({
      method: "GET",
      path: `/api/v1/jobs/${encodeURIComponent(jobId)}`,
    });
    const job = parseJsonResponse<{
      jobId: string;
      status: string;
      result?: Record<string, unknown>;
      error?: { message?: string; code?: string };
    }>(res);

    if (job.status === "completed") {
      return {
        jobId,
        status: "completed",
        result: job.result ?? {},
      };
    }

    if (job.status === "failed" || job.status === "canceled") {
      throw new McpToolCallError(job.error?.message || `Job ${jobId} ${job.status}`, {
        code: job.error?.code ?? (job.status === "canceled" ? "CANCELED" : "UNPROCESSABLE_ENTITY"),
        details: { jobId, status: job.status },
      });
    }

    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      throw new McpToolCallError(
        `Timed out after ${Math.round(timeoutMs / 1000)}s waiting for job ${jobId} to finish`,
        {
          code: "PROCESSING_TIMEOUT",
          status: 422,
          details: { jobId, status: job.status },
        },
      );
    }

    await sleep(Math.min(delay, remaining));
    delay = Math.min(delay * 2, POLL_MAX_MS);
  }
}

export function normalizeServerBaseUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error(`Invalid SNAPOTTER_API_URL "${rawUrl}": expected an http:// or https:// URL`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Invalid SNAPOTTER_API_URL "${rawUrl}": protocol must be http or https`);
  }
  if (parsed.search || parsed.hash) {
    throw new Error("SNAPOTTER_API_URL must not contain a query string or fragment");
  }
  return parsed;
}

/**
 * Resolve a root-relative API path (like `/api/v1/files`) against a configured
 * server base URL while preserving any sub-path prefix (`/snapotter`).
 */
export function resolveApiUrl(base: URL, pathOrUrl: string): URL {
  if (/^[a-z][a-z0-9+.-]*:/i.test(pathOrUrl)) {
    return new URL(pathOrUrl);
  }
  const prefix = base.pathname === "/" ? "" : base.pathname.replace(/\/+$/, "");
  const normalizedPath = pathOrUrl.startsWith("/") ? pathOrUrl : `/${pathOrUrl}`;
  const alreadyPrefixed = prefix.length > 0 && normalizedPath.startsWith(`${prefix}/`);
  return new URL(`${alreadyPrefixed ? "" : prefix}${normalizedPath}`, base.origin);
}
