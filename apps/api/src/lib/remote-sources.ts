import { Readable, Transform } from "node:stream";
import type { ReadableStream as NodeWebReadableStream } from "node:stream/web";
import type { S3StorageModule } from "@snapotter/enterprise";
import { XMLParser } from "fast-xml-parser";
import { env } from "../config.js";
import type { Env } from "./env.js";

type S3SourceBrowser = ReturnType<S3StorageModule["createS3SourceBrowser"]>;

export type RemoteSourceId = "webdav" | "s3";

export interface RemoteSourceSummary {
  id: RemoteSourceId;
  type: RemoteSourceId;
  name: string;
}

export interface RemoteBrowseEntry {
  name: string;
  path: string;
  type: "directory" | "file";
  size: number;
  lastModified: string | null;
  contentType: string | null;
}

export interface RemoteBrowseResult {
  path: string;
  entries: RemoteBrowseEntry[];
  nextCursor: string | null;
}

export interface RemoteDownloadStream {
  stream: Readable;
  size: number | null;
  contentType: string | null;
}

export interface WebDavSourceConfig {
  baseUrl: string;
  username: string;
  password: string;
}

const MAX_REMOTE_PATH_CHARS = 2048;
const MAX_PROPFIND_XML_BYTES = 5 * 1024 * 1024;
const MAX_PROPFIND_RESPONSES = 10_000;
const WEBDAV_TIMEOUT_MS = 15_000;
const WEBDAV_DOWNLOAD_CONNECT_TIMEOUT_MS = 15_000;

const PROPFIND_BODY = `<?xml version="1.0" encoding="utf-8"?>
<d:propfind xmlns:d="DAV:">
  <d:prop>
    <d:resourcetype/>
    <d:getcontentlength/>
    <d:getlastmodified/>
    <d:getcontenttype/>
    <d:displayname/>
  </d:prop>
</d:propfind>`;

export class RemoteSourceError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly details?: Record<string, unknown>;

  constructor(
    message: string,
    statusCode: number,
    code: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "RemoteSourceError";
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function tryDecodeSegment(segment: string): string | null {
  if (!segment.includes("%")) return segment;
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

function validateAndSplitSegments(rawPath: string): string[] {
  if (rawPath.length > MAX_REMOTE_PATH_CHARS) {
    throw new RemoteSourceError("Remote path is too long", 400, "INVALID_REMOTE_PATH");
  }
  // `?` and `#` are legal in file names. Every segment is percent-encoded before
  // it reaches a WebDAV URL, and S3 keys take them literally, so they stay.
  if (rawPath.includes("\\") || hasControlChars(rawPath)) {
    throw new RemoteSourceError("Invalid remote path", 400, "INVALID_REMOTE_PATH");
  }
  const stripped = rawPath.replace(/^\/+|\/+$/g, "");
  if (stripped === "") return [];

  const segments = stripped.split("/");
  for (const segment of segments) {
    if (!segment || segment === "." || segment === "..") {
      throw new RemoteSourceError("Invalid remote path", 400, "INVALID_REMOTE_PATH");
    }
    const decoded = tryDecodeSegment(segment);
    if (
      decoded !== null &&
      (decoded === "." ||
        decoded === ".." ||
        decoded.includes("/") ||
        decoded.includes("\\") ||
        hasControlChars(decoded))
    ) {
      throw new RemoteSourceError("Invalid remote path", 400, "INVALID_REMOTE_PATH");
    }
  }
  return segments;
}

/**
 * Normalize a relative directory path under a configured remote source.
 * Returns "" for root or "folder/subfolder" with no leading or trailing slash.
 */
export function normalizeRemoteBrowsePath(rawPath = ""): string {
  return validateAndSplitSegments(rawPath).join("/");
}

/**
 * Normalize a relative file path under a configured remote source.
 * Rejects empty/root paths and directory paths ending with "/".
 */
export function normalizeRemoteFilePath(rawPath: string): { path: string; filename: string } {
  if (!rawPath || rawPath.endsWith("/")) {
    throw new RemoteSourceError("A remote file path is required", 400, "INVALID_REMOTE_PATH");
  }
  const segments = validateAndSplitSegments(rawPath);
  if (segments.length === 0) {
    throw new RemoteSourceError("A remote file path is required", 400, "INVALID_REMOTE_PATH");
  }
  return {
    path: segments.join("/"),
    filename: segments[segments.length - 1],
  };
}

function parseBaseWebDavUrl(rawBaseUrl: string): { origin: string; basePathname: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawBaseUrl.trim());
  } catch {
    throw new RemoteSourceError("Remote storage is misconfigured", 502, "REMOTE_UPSTREAM_ERROR");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new RemoteSourceError("Remote storage is misconfigured", 502, "REMOTE_UPSTREAM_ERROR");
  }
  const basePathname = parsed.pathname.endsWith("/") ? parsed.pathname : `${parsed.pathname}/`;
  return { origin: parsed.origin, basePathname };
}

function buildWebDavTargetUrl(
  rawBaseUrl: string,
  normalizedRelativePath: string,
  isDirectory: boolean,
): { targetUrl: string; origin: string; basePathname: string } {
  const { origin, basePathname } = parseBaseWebDavUrl(rawBaseUrl);
  const encodedSuffix = normalizedRelativePath
    ? normalizedRelativePath
        .split("/")
        .map((segment) => encodeURIComponent(segment))
        .join("/")
    : "";
  const suffixWithSlash =
    encodedSuffix === "" ? "" : isDirectory ? `${encodedSuffix}/` : encodedSuffix;
  const target = new URL(`${basePathname}${suffixWithSlash}`, origin);
  if (target.origin !== origin || !target.pathname.startsWith(basePathname)) {
    throw new RemoteSourceError("Invalid remote path", 400, "INVALID_REMOTE_PATH");
  }
  return { targetUrl: target.toString(), origin, basePathname };
}

function buildWebDavHeaders(
  cfg: WebDavSourceConfig,
  extra: Record<string, string>,
): Record<string, string> {
  const headers: Record<string, string> = { ...extra };
  if (cfg.username) {
    const token = Buffer.from(`${cfg.username}:${cfg.password}`, "utf8").toString("base64");
    headers.Authorization = `Basic ${token}`;
  }
  return headers;
}

function composeSignal(timeoutMs: number, signal?: AbortSignal): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  return signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
}

/**
 * Execute an HTTP request against the operator-configured WebDAV base URL
 * without following cross-origin or out-of-prefix redirects.
 */
async function fetchWebDav(
  targetUrl: string,
  origin: string,
  basePathname: string,
  init: RequestInit,
): Promise<Response> {
  let currentUrl = targetUrl;
  for (let hop = 0; hop < 2; hop++) {
    let response: Response;
    try {
      response = await fetch(currentUrl, { ...init, redirect: "manual" });
    } catch (err) {
      if ((init.signal as AbortSignal | undefined)?.aborted) {
        const reason = (init.signal as AbortSignal).reason;
        if (reason instanceof Error && reason.name === "TimeoutError") {
          throw new RemoteSourceError("Remote storage timed out", 504, "REMOTE_UPSTREAM_TIMEOUT");
        }
      }
      if (err instanceof Error && err.name === "TimeoutError") {
        throw new RemoteSourceError("Remote storage timed out", 504, "REMOTE_UPSTREAM_TIMEOUT");
      }
      throw new RemoteSourceError(
        "Remote storage could not be reached",
        502,
        "REMOTE_UPSTREAM_ERROR",
      );
    }

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      void response.body?.cancel().catch(() => {});
      if (!location || hop > 0) {
        throw new RemoteSourceError(
          "Remote storage returned an unsupported redirect",
          502,
          "REMOTE_UPSTREAM_ERROR",
        );
      }
      let nextTarget: URL;
      try {
        nextTarget = new URL(location, currentUrl);
      } catch {
        throw new RemoteSourceError(
          "Remote storage returned an invalid redirect",
          502,
          "REMOTE_UPSTREAM_ERROR",
        );
      }
      if (
        nextTarget.origin !== origin ||
        !nextTarget.pathname.startsWith(basePathname) ||
        nextTarget.search !== "" ||
        nextTarget.hash !== ""
      ) {
        throw new RemoteSourceError(
          "Remote storage redirect left the configured base path",
          502,
          "REMOTE_UPSTREAM_ERROR",
        );
      }
      currentUrl = nextTarget.toString();
      continue;
    }

    return response;
  }

  throw new RemoteSourceError(
    "Remote storage returned too many redirects",
    502,
    "REMOTE_UPSTREAM_ERROR",
  );
}

function decodePathnameSegments(pathname: string): string[] | null {
  const trimmed = pathname.replace(/^\/+|\/+$/g, "");
  if (!trimmed) return [];
  const out: string[] = [];
  for (const part of trimmed.split("/")) {
    try {
      const decoded = decodeURIComponent(part);
      if (
        !decoded ||
        decoded === "." ||
        decoded === ".." ||
        decoded.includes("/") ||
        decoded.includes("\\")
      ) {
        return null;
      }
      out.push(decoded);
    } catch {
      return null;
    }
  }
  return out;
}

const xmlParser = new XMLParser({
  processEntities: false,
  ignoreAttributes: false,
  removeNSPrefix: true,
  parseTagValue: false,
  trimValues: true,
  isArray: (name) => name === "response" || name === "propstat",
});

/**
 * Entity expansion is off in the parser, and any DOCTYPE is refused, so only
 * the five predefined XML entities and numeric references can appear. Decode
 * those by hand: servers such as Apache mod_dav write `&amp;` inside hrefs.
 */
export function decodeXmlText(value: string): string {
  return value.replace(
    /&(lt|gt|amp|quot|apos|#\d{1,7}|#x[0-9a-f]{1,6});/gi,
    (match, ref: string) => {
      const lower = ref.toLowerCase();
      if (lower === "lt") return "<";
      if (lower === "gt") return ">";
      if (lower === "amp") return "&";
      if (lower === "quot") return '"';
      if (lower === "apos") return "'";
      const codePoint = lower.startsWith("#x")
        ? Number.parseInt(lower.slice(2), 16)
        : Number.parseInt(lower.slice(1), 10);
      return codePoint > 0 && codePoint <= 0x10ffff ? String.fromCodePoint(codePoint) : match;
    },
  );
}

function pickOkProp(propstats: unknown): Record<string, unknown> | null {
  if (!Array.isArray(propstats) || propstats.length === 0) return null;
  let fallback: Record<string, unknown> | null = null;
  for (const item of propstats) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const prop = rec.prop;
    if (!prop || typeof prop !== "object") continue;
    const propObj = prop as Record<string, unknown>;
    fallback ??= propObj;
    const status = typeof rec.status === "string" ? rec.status : "";
    if (!status || /\b2\d\d\b/.test(status)) {
      return propObj;
    }
  }
  return fallback;
}

/**
 * Parse a WebDAV 207 Multi-Status XML payload into normalized directory and
 * file entries scoped strictly to `subPath` under `rawBaseUrl`.
 */
export function parseWebDavPropfindXml(
  xml: string,
  rawBaseUrl: string,
  subPath: string,
): RemoteBrowseEntry[] {
  if (/<!(?:DOCTYPE|ENTITY)\b/i.test(xml)) {
    throw new RemoteSourceError(
      "Remote storage returned disallowed XML declarations",
      502,
      "REMOTE_UPSTREAM_ERROR",
    );
  }

  let parsed: unknown;
  try {
    parsed = xmlParser.parse(xml);
  } catch {
    throw new RemoteSourceError(
      "Remote storage returned malformed XML",
      502,
      "REMOTE_UPSTREAM_ERROR",
    );
  }

  const multistatus =
    parsed && typeof parsed === "object"
      ? ((parsed as Record<string, unknown>).multistatus as Record<string, unknown> | undefined)
      : undefined;
  if (!multistatus || typeof multistatus !== "object") {
    throw new RemoteSourceError(
      "Remote storage did not return a WebDAV multistatus payload",
      502,
      "REMOTE_UPSTREAM_ERROR",
    );
  }

  const rawResponses = multistatus.response;
  const responses = Array.isArray(rawResponses) ? rawResponses : [];
  if (responses.length > MAX_PROPFIND_RESPONSES) {
    throw new RemoteSourceError(
      "Remote folder contains too many entries to list",
      502,
      "REMOTE_UPSTREAM_ERROR",
    );
  }

  const { origin, basePathname } = parseBaseWebDavUrl(rawBaseUrl);
  const baseSegments = decodePathnameSegments(basePathname);
  if (!baseSegments) {
    throw new RemoteSourceError("Remote storage is misconfigured", 502, "REMOTE_UPSTREAM_ERROR");
  }
  const cleanSubPath = normalizeRemoteBrowsePath(subPath);
  const requestedSegments = cleanSubPath
    ? [...baseSegments, ...cleanSubPath.split("/")]
    : baseSegments;

  const directories: RemoteBrowseEntry[] = [];
  const files: RemoteBrowseEntry[] = [];
  const seenNames = new Set<string>();

  for (const item of responses) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const rawHref = Array.isArray(rec.href) ? rec.href[0] : rec.href;
    if (typeof rawHref !== "string" || !rawHref.trim()) continue;

    let hrefUrl: URL;
    try {
      hrefUrl = new URL(decodeXmlText(rawHref.trim()), origin);
    } catch {
      continue;
    }
    if (hrefUrl.origin !== origin) continue;

    const entrySegments = decodePathnameSegments(hrefUrl.pathname);
    if (!entrySegments) continue;

    if (entrySegments.length < requestedSegments.length) continue;
    let prefixMatches = true;
    for (let i = 0; i < requestedSegments.length; i++) {
      if (entrySegments[i] !== requestedSegments[i]) {
        prefixMatches = false;
        break;
      }
    }
    if (!prefixMatches) continue;

    const prop = pickOkProp(rec.propstat);
    const resourceType = prop?.resourcetype;
    const isCollection =
      (typeof resourceType === "object" &&
        resourceType !== null &&
        Object.hasOwn(resourceType, "collection")) ||
      hrefUrl.pathname.endsWith("/");

    // Self entry for the requested directory itself.
    if (entrySegments.length === requestedSegments.length) {
      if (cleanSubPath !== "" && prop && !isCollection) {
        throw new RemoteSourceError("Remote path is not a folder", 400, "INVALID_REMOTE_PATH");
      }
      continue;
    }

    // Depth: 1 only lists direct children.
    if (entrySegments.length !== requestedSegments.length + 1) continue;

    const childName = entrySegments[entrySegments.length - 1];
    if (!childName || hasControlChars(childName) || seenNames.has(childName)) continue;
    seenNames.add(childName);

    const rawLength = prop?.getcontentlength;
    const parsedLength =
      typeof rawLength === "string" || typeof rawLength === "number"
        ? Number.parseInt(String(rawLength), 10)
        : 0;
    const size =
      !isCollection && Number.isFinite(parsedLength) && parsedLength >= 0 ? parsedLength : 0;

    const rawLastModified = prop?.getlastmodified;
    const parsedMtime =
      typeof rawLastModified === "string" ? Date.parse(rawLastModified) : Number.NaN;
    const lastModified = Number.isFinite(parsedMtime) ? new Date(parsedMtime).toISOString() : null;

    const rawContentType = prop?.getcontenttype;
    const contentType =
      !isCollection && typeof rawContentType === "string"
        ? rawContentType.split(";")[0]?.trim() || null
        : null;

    const entry: RemoteBrowseEntry = {
      name: childName,
      path: cleanSubPath ? `${cleanSubPath}/${childName}` : childName,
      type: isCollection ? "directory" : "file",
      size,
      lastModified,
      contentType,
    };

    if (isCollection) directories.push(entry);
    else files.push(entry);
  }

  const collator = new Intl.Collator("en", { sensitivity: "base", numeric: true });
  directories.sort((a, b) => collator.compare(a.name, b.name));
  files.sort((a, b) => collator.compare(a.name, b.name));
  return [...directories, ...files];
}

async function readBoundedText(response: Response, maxBytes: number): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new RemoteSourceError(
          "Remote folder listing exceeded maximum XML size",
          502,
          "REMOTE_UPSTREAM_ERROR",
        );
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks).toString("utf8");
}

export async function browseWebDavSource(
  cfg: WebDavSourceConfig,
  rawSubPath: string,
  opts: { limit?: number; cursor?: string; signal?: AbortSignal } = {},
): Promise<RemoteBrowseResult> {
  const cleanSubPath = normalizeRemoteBrowsePath(rawSubPath);
  const limit = Math.max(1, Math.min(500, opts.limit ?? 200));
  let offset = 0;
  if (opts.cursor !== undefined && opts.cursor !== "") {
    if (!/^\d+$/.test(opts.cursor)) {
      throw new RemoteSourceError("Invalid pagination cursor", 400, "INVALID_REMOTE_PATH");
    }
    offset = Number.parseInt(opts.cursor, 10);
  }

  const { targetUrl, origin, basePathname } = buildWebDavTargetUrl(cfg.baseUrl, cleanSubPath, true);
  const response = await fetchWebDav(targetUrl, origin, basePathname, {
    method: "PROPFIND",
    headers: buildWebDavHeaders(cfg, {
      Depth: "1",
      "Content-Type": "application/xml; charset=utf-8",
      Accept: "application/xml, text/xml",
    }),
    body: PROPFIND_BODY,
    signal: composeSignal(WEBDAV_TIMEOUT_MS, opts.signal),
  });

  if (response.status === 404) {
    void response.body?.cancel().catch(() => {});
    throw new RemoteSourceError("Remote folder not found", 404, "REMOTE_NOT_FOUND");
  }
  if (response.status === 401 || response.status === 403) {
    void response.body?.cancel().catch(() => {});
    throw new RemoteSourceError(
      "Remote storage rejected the configured credentials",
      502,
      "REMOTE_UPSTREAM_ERROR",
    );
  }
  if (response.status !== 207 && response.status !== 200) {
    void response.body?.cancel().catch(() => {});
    throw new RemoteSourceError(
      `Remote storage returned HTTP ${response.status}`,
      502,
      "REMOTE_UPSTREAM_ERROR",
    );
  }

  const xml = await readBoundedText(response, MAX_PROPFIND_XML_BYTES);
  const allEntries = parseWebDavPropfindXml(xml, cfg.baseUrl, cleanSubPath);
  const page = allEntries.slice(offset, offset + limit);
  const nextCursor = offset + limit < allEntries.length ? String(offset + limit) : null;

  return {
    path: cleanSubPath,
    entries: page,
    nextCursor,
  };
}

export function createByteLimitStream(source: Readable, maxBytes: number): Readable {
  if (!(maxBytes > 0)) return source;
  let seen = 0;
  const limiter = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      seen += chunk.length;
      if (seen > maxBytes) {
        const err = new RemoteSourceError(
          `Remote file exceeds the maximum allowed size (${maxBytes} bytes)`,
          413,
          "PAYLOAD_TOO_LARGE",
          { limitBytes: maxBytes },
        );
        source.destroy(err);
        callback(err);
        return;
      }
      callback(null, chunk);
    },
  });
  source.on("error", (err) => {
    if (!limiter.destroyed) limiter.destroy(err);
  });
  limiter.on("close", () => {
    if (!source.destroyed) source.destroy();
  });
  source.pipe(limiter);
  return limiter;
}

export async function openWebDavDownload(
  cfg: WebDavSourceConfig,
  rawFilePath: string,
  opts: { maxBytes?: number; signal?: AbortSignal; connectTimeoutMs?: number } = {},
): Promise<RemoteDownloadStream> {
  const { path: cleanPath } = normalizeRemoteFilePath(rawFilePath);
  const { targetUrl, origin, basePathname } = buildWebDavTargetUrl(cfg.baseUrl, cleanPath, false);
  // The timeout only covers reaching the server and getting headers back. An
  // AbortSignal.timeout would also abort the body, cutting off any large file
  // that takes longer than the timeout to stream.
  const connect = new AbortController();
  const timer = setTimeout(
    () => connect.abort(new DOMException("Remote storage timed out", "TimeoutError")),
    opts.connectTimeoutMs ?? WEBDAV_DOWNLOAD_CONNECT_TIMEOUT_MS,
  );
  let response: Response;
  try {
    response = await fetchWebDav(targetUrl, origin, basePathname, {
      method: "GET",
      headers: buildWebDavHeaders(cfg, {}),
      signal: opts.signal ? AbortSignal.any([opts.signal, connect.signal]) : connect.signal,
    });
  } finally {
    clearTimeout(timer);
  }

  if (response.status === 404) {
    void response.body?.cancel().catch(() => {});
    throw new RemoteSourceError("Remote file not found", 404, "REMOTE_NOT_FOUND");
  }
  if (response.status === 401 || response.status === 403) {
    void response.body?.cancel().catch(() => {});
    throw new RemoteSourceError(
      "Remote storage rejected the configured credentials",
      502,
      "REMOTE_UPSTREAM_ERROR",
    );
  }
  if (!response.ok) {
    void response.body?.cancel().catch(() => {});
    throw new RemoteSourceError(
      `Remote storage returned HTTP ${response.status}`,
      502,
      "REMOTE_UPSTREAM_ERROR",
    );
  }

  const hasContentEncoding = Boolean(response.headers.get("content-encoding"));
  const rawLength = response.headers.get("content-length");
  const parsedLength = rawLength !== null ? Number.parseInt(rawLength, 10) : Number.NaN;
  const declaredSize =
    !hasContentEncoding && Number.isFinite(parsedLength) && parsedLength >= 0 ? parsedLength : null;

  const maxBytes = opts.maxBytes ?? 0;
  if (maxBytes > 0 && declaredSize !== null && declaredSize > maxBytes) {
    void response.body?.cancel().catch(() => {});
    throw new RemoteSourceError(
      `Remote file exceeds the maximum allowed size (${maxBytes} bytes)`,
      413,
      "PAYLOAD_TOO_LARGE",
      { limitBytes: maxBytes },
    );
  }

  if (!response.body) {
    throw new RemoteSourceError(
      "Remote storage returned an empty body",
      502,
      "REMOTE_UPSTREAM_ERROR",
    );
  }

  const rawReadable = Readable.fromWeb(response.body as unknown as NodeWebReadableStream);
  const stream = maxBytes > 0 ? createByteLimitStream(rawReadable, maxBytes) : rawReadable;
  const contentType = response.headers.get("content-type")?.split(";")[0]?.trim() || null;

  return {
    stream,
    size: declaredSize,
    contentType,
  };
}

let cachedS3Browser: { key: string; browser: S3SourceBrowser } | null = null;

function s3ConfigKey(currentEnv: Env): string {
  return JSON.stringify([
    currentEnv.S3_SOURCE_BUCKET,
    currentEnv.S3_SOURCE_REGION,
    currentEnv.S3_SOURCE_ENDPOINT,
    currentEnv.S3_SOURCE_ACCESS_KEY_ID,
    currentEnv.S3_SOURCE_SECRET_ACCESS_KEY,
    currentEnv.S3_SOURCE_FORCE_PATH_STYLE,
    currentEnv.S3_SOURCE_PREFIX,
  ]);
}

export async function getS3SourceBrowser(currentEnv: Env = env): Promise<S3SourceBrowser> {
  const key = s3ConfigKey(currentEnv);
  if (cachedS3Browser && cachedS3Browser.key === key) {
    return cachedS3Browser.browser;
  }
  const { loadS3Storage } = await import("@snapotter/enterprise");
  const mod = await loadS3Storage();
  cachedS3Browser?.browser.destroy();
  const browser = mod.createS3SourceBrowser({
    bucket: currentEnv.S3_SOURCE_BUCKET,
    region: currentEnv.S3_SOURCE_REGION,
    endpoint: currentEnv.S3_SOURCE_ENDPOINT,
    accessKeyId: currentEnv.S3_SOURCE_ACCESS_KEY_ID,
    secretAccessKey: currentEnv.S3_SOURCE_SECRET_ACCESS_KEY,
    forcePathStyle: currentEnv.S3_SOURCE_FORCE_PATH_STYLE,
    prefix: currentEnv.S3_SOURCE_PREFIX,
  });
  cachedS3Browser = { key, browser };
  return browser;
}

export function resetS3SourceBrowserCache(): void {
  cachedS3Browser?.browser.destroy();
  cachedS3Browser = null;
}
