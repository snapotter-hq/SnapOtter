import { en, type TranslationKeys } from "@snapotter/shared";
import { getDistinctId } from "@/lib/analytics";
import { appUrl } from "@/lib/app-url";
import { featureIncompatibleMessage, featureNotInstalledMessage } from "@/lib/bundle-i18n";
import { currentLocale, currentTranslations } from "@/lib/current-translations";
import { fileTooLargeMessage } from "@/lib/upload-limit";
import { createXhrWatchdog } from "@/lib/xhr-watchdog";
import { useConnectionStore } from "@/stores/connection-store";

const API_BASE = appUrl("/api");

export interface FeatureNotInstalledError {
  type: "feature_not_installed";
  feature: string;
  featureName: string;
  estimatedSize: string;
  /**
   * "remote-unreachable", "remote-unauthorized", "remote-runtime-missing", or
   * "remote-bundle-missing" when the AI worker is the cause.
   */
  compatibilityReason: string;
}

export interface FeatureIncompatibleError {
  type: "feature_incompatible";
  feature: string;
  featureName: string;
  compatibilityReason: string;
}

/**
 * Reads a failed answer's JSON body: `error`, then `details`, then `message`.
 * Only string `error` and `message` count, so an object-valued one can never
 * reach the screen as "[object Object]" (#1858). `fallback` is what a body
 * that names no reason reads as.
 */
export function parseApiError(
  body: unknown,
  fallbackStatus: number,
  fallback = `Processing failed: ${fallbackStatus}`,
): string | FeatureNotInstalledError | FeatureIncompatibleError {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return fallback;
  }
  const record = body as Record<string, unknown>;
  const feature = typeof record.feature === "string" ? record.feature : "";
  const featureName = typeof record.featureName === "string" ? record.featureName : "";
  if (record.code === "FEATURE_NOT_INSTALLED" && (feature.length > 0 || featureName.length > 0)) {
    return {
      type: "feature_not_installed",
      feature,
      featureName,
      estimatedSize: typeof record.estimatedSize === "string" ? record.estimatedSize : "",
      compatibilityReason:
        typeof record.compatibilityReason === "string" ? record.compatibilityReason : "",
    };
  }
  if (record.code === "FEATURE_INCOMPATIBLE" && (feature.length > 0 || featureName.length > 0)) {
    return {
      type: "feature_incompatible",
      feature,
      featureName,
      compatibilityReason:
        typeof record.compatibilityReason === "string" ? record.compatibilityReason : "",
    };
  }

  const error = typeof record.error === "string" ? record.error : "";
  const message = typeof record.message === "string" ? record.message : "";
  const details = record.details;
  let detailsStr = "";
  if (typeof details === "string") {
    detailsStr = details;
  } else if (Array.isArray(details)) {
    detailsStr = details
      .map((d) => {
        if (typeof d === "string") return d;
        if (d && typeof d === "object" && !Array.isArray(d)) {
          const itemObj = d as Record<string, unknown>;
          const itemMessage = itemObj.message;
          if (typeof itemMessage === "string" && itemMessage) {
            let itemPath = itemObj.path;
            if (Array.isArray(itemPath)) {
              itemPath = itemPath
                .filter((p) => typeof p === "string" || typeof p === "number")
                .join(".");
            }
            return typeof itemPath === "string" && itemPath
              ? `${itemPath}: ${itemMessage}`
              : itemMessage;
          }
        }
        return JSON.stringify(d);
      })
      .join("; ");
  } else if (details) {
    detailsStr = JSON.stringify(details);
  }
  // The API's error handler sends a 4xx's message as both fields, and masks
  // unhandled 5xx responses as "Internal server error".
  const primary = error === "Internal server error" ? "" : error;
  const cleanMessage = message === "Internal server error" ? "" : message;
  if (!detailsStr || detailsStr === error || detailsStr === "Internal server error") {
    return primary || cleanMessage || fallback;
  }
  return primary ? `${primary}: ${detailsStr}` : detailsStr;
}

/**
 * The text a tool panel shows for a non-2xx answer it posted for itself
 * (#1858): parseApiError's reading of the body, the translated install
 * message for FEATURE_NOT_INSTALLED, or the panel's own `fallback` when the
 * body is not a JSON object or names no reason. Takes `unknown` because the
 * body comes straight from JSON.parse or res.json(); pass null when it did not
 * parse. A 413 reads as the translated file-too-large message whatever the
 * body: the API's own 413 and a reverse proxy's HTML body-size page mean the
 * same thing to the user, as they do in useToolProcessor (#1341, #1916). A
 * body that names the limit in `details` still gets it named (#5435). A
 * caller on a route whose 413 means something else (the storage quota's
 * STORAGE_QUOTA_EXCEEDED) handles it before calling this, as review-panel.tsx
 * does.
 */
export function failedAnswerMessage(
  t: TranslationKeys,
  body: unknown,
  status: number,
  fallback: string,
  toolName?: string,
): string {
  if (status === 413) return fileTooLargeMessage(t, body);
  if (!body || typeof body !== "object" || Array.isArray(body)) return fallback;
  const record = body as Record<string, unknown>;
  if (record.canceled === true) return t.errors.canceled;
  const parsed = parseApiError(record, status, fallback);
  if (typeof parsed === "string") {
    const code = typeof record.code === "string" ? record.code : undefined;
    return translatedCodeMessage(t, code, status) ?? fallback;
  }
  return parsed.type === "feature_incompatible"
    ? featureIncompatibleMessage(t, parsed)
    : featureNotInstalledMessage(t, parsed, toolName);
}

// ── Auth Headers ───────────────────────────────────────────────

function getBrowserStorage(): Storage | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch (error) {
    console.warn("Browser storage access denied. Authentication state will not persist.", error);
    return null;
  }
}

function getToken(): string {
  try {
    return getBrowserStorage()?.getItem("snapotter-token") || "";
  } catch {
    return "";
  }
}

// Skip Authorization header when no token exists.
// An empty Bearer token breaks forward-auth proxies (e.g. Authelia).
export function formatHeaders(init?: HeadersInit): Headers {
  const headers = new Headers(init);
  const token = getToken();
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  const distinctId = getDistinctId();
  if (distinctId) {
    headers.set("X-PostHog-Distinct-Id", distinctId);
  }
  return headers;
}

/**
 * A request the API answered with a non-2xx status. `message` is translated
 * from `code` or `status` (or the generic text), so reading it is safe for
 * UI. The server's English `error` text stays in `body` for logs (#4285).
 * `body` is the parsed JSON, or `{}`.
 */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string | undefined,
    readonly body: Record<string, unknown>,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

/**
 * Translated text for a server answer, from its code or its status. Returns
 * undefined when nothing maps, so the caller shows its own translated fallback.
 * Server English never comes back from here (#4285).
 */
export function translatedCodeMessage(
  t: TranslationKeys,
  code: string | undefined,
  status: number,
): string | undefined {
  const table: Partial<Record<string, string>> = {
    ...t.errors.codes,
    "ai-remote-unauthorized": t.errors.remoteWorkerUnauthorized,
    AUTH_REQUIRED: t.errors.sessionEnded,
    FORBIDDEN: t.errors.forbidden,
    IP_NOT_ALLOWED: t.auth.ipNotAllowed,
  };
  if (code !== undefined && table[code]) return table[code];
  // A rate limiter's 429 carries no code.
  if (status === 429) return t.errors.tooManyRequests;
  return undefined;
}

/**
 * Translated copy for a failed request: the message `byCode` gives the
 * error's code, then the refusals any request can meet (an ended session,
 * a missing permission, a disallowed IP, a rate limit), else `fallback`.
 * Never the server's English text (#1445).
 */
export function apiErrorMessage(
  t: TranslationKeys,
  err: unknown,
  byCode: Partial<Record<string, string>>,
  fallback: string,
): string {
  if (err instanceof ApiError) {
    const own = err.code !== undefined ? byCode[err.code] : undefined;
    if (own) return own;
    const translated = translatedCodeMessage(t, err.code, err.status);
    if (translated) return translated;
  }
  // The screen shows only the translated fallback, so keep the server's
  // reason where someone debugging can find it.
  console.warn("Request failed:", err);
  return fallback;
}

// What fetch() rejects with when no answer came back: Chromium, Firefox, Safari.
const FETCH_FAILURE = /failed to fetch|networkerror|load failed|network error/i;

/**
 * Message to show for a caught error. A failed connection reads as the
 * translated network message, because the browser's own text is English. A server answer goes through
 * apiErrorMessage, so the server's English text never reaches the screen.
 * Any other error keeps its own message, as it did before.
 */
export function userErrorMessage(t: TranslationKeys, err: unknown, fallback: string): string {
  if (err instanceof ApiError) return apiErrorMessage(t, err, {}, fallback);
  if (err instanceof TypeError && FETCH_FAILURE.test(err.message)) return t.errors.networkFailed;
  return err instanceof Error && err.message.trim() ? err.message : fallback;
}

/**
 * Text for a reason the server wrote in English and sent without a code we can
 * translate. An English reader gets the reason itself, which is often the only
 * clue to what is wrong with the file. Everyone else gets `fallback`, already
 * translated, and the reason goes to the console (#4285).
 */
export function serverDetailMessage(detail: string | null | undefined, fallback: string): string {
  if (!detail || detail === fallback) return fallback;
  if (currentLocale() === "en") return detail;
  console.warn("Server reason:", detail);
  return fallback;
}

export async function throwWithMessage(res: Response): Promise<never> {
  let body: Record<string, unknown> = {};
  try {
    const parsed = await res.json();
    if (parsed && typeof parsed === "object") body = parsed as Record<string, unknown>;
  } catch (error) {
    // response wasn't JSON; use the default message, but keep the parse
    // failure visible for proxies and gateways that answer with HTML (#4062)
    console.warn(`Failed to parse non-2xx API response (status: ${res.status}):`, error);
  }
  const code = typeof body.code === "string" ? body.code : undefined;
  // The message shown to anyone who reads err.message is translated. The
  // server's English text stays in body.error for logs.
  const t = currentTranslations();
  throw new ApiError(
    translatedCodeMessage(t, code, res.status) ?? t.errors.generic,
    res.status,
    code,
    body,
  );
}

export async function apiGet<T>(path: string, options?: { signal?: AbortSignal }): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      headers: formatHeaders(),
      ...(options?.signal ? { signal: options.signal } : {}),
    });
  } catch (error) {
    if (error instanceof TypeError) {
      useConnectionStore.getState().setDisconnected();
    }
    throw error;
  }
  if (!res.ok) await throwWithMessage(res);
  return res.json();
}

export async function apiPost<T>(path: string, body?: unknown): Promise<T> {
  const headers =
    body !== undefined ? formatHeaders({ "Content-Type": "application/json" }) : formatHeaders();
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method: "POST",
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch (error) {
    if (error instanceof TypeError) {
      useConnectionStore.getState().setDisconnected();
    }
    throw error;
  }
  if (!res.ok) await throwWithMessage(res);
  return res.json();
}

export async function apiPut<T>(path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method: "PUT",
      headers: formatHeaders({ "Content-Type": "application/json" }),
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch (error) {
    if (error instanceof TypeError) {
      useConnectionStore.getState().setDisconnected();
    }
    throw error;
  }
  if (!res.ok) await throwWithMessage(res);
  return res.json();
}

export async function apiPatch<T>(path: string, body: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method: "PATCH",
      headers: formatHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify(body),
    });
  } catch (error) {
    if (error instanceof TypeError) {
      useConnectionStore.getState().setDisconnected();
    }
    throw error;
  }
  if (!res.ok) await throwWithMessage(res);
  return res.json();
}

export async function apiDelete<T>(path: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method: "DELETE",
      headers: formatHeaders(),
    });
  } catch (error) {
    if (error instanceof TypeError) {
      useConnectionStore.getState().setDisconnected();
    }
    throw error;
  }
  if (!res.ok) await throwWithMessage(res);
  return res.json();
}

export function setToken(token: string) {
  getBrowserStorage()?.setItem("snapotter-token", token);
}

export function clearToken() {
  getBrowserStorage()?.removeItem("snapotter-token");
}

// ── File Upload / Download ──────────────────────────────────────

export async function apiUpload(files: File[]): Promise<{
  jobId: string;
  files: Array<{ name: string; size: number; format: string }>;
}> {
  const formData = new FormData();
  for (const f of files) formData.append("files", f);
  let res: Response;
  try {
    res = await fetch(appUrl("/api/v1/upload"), {
      method: "POST",
      headers: formatHeaders(),
      body: formData,
    });
  } catch (error) {
    if (error instanceof TypeError) {
      useConnectionStore.getState().setDisconnected();
    }
    throw error;
  }
  if (!res.ok) await throwWithMessage(res);
  return res.json();
}

export function getDownloadUrl(jobId: string, filename: string): string {
  return appUrl(`/api/v1/download/${jobId}/${filename}`);
}

// ── Persistent File Management ──────────────────────────────────

export interface UserFile {
  id: string;
  originalName: string;
  mimeType: string;
  size: number;
  width: number | null;
  height: number | null;
  version: number;
  toolChain: string[];
  createdAt: string;
}

export interface UserFileDetail extends UserFile {
  versions: Array<{
    id: string;
    version: number;
    size: number;
    toolChain: string[];
    createdAt: string;
  }>;
}

export async function apiListFiles(params?: {
  search?: string;
  limit?: number;
  offset?: number;
}): Promise<{ files: UserFile[]; total: number }> {
  const searchParams = new URLSearchParams();
  if (params?.search) searchParams.set("search", params.search);
  if (params?.limit) searchParams.set("limit", String(params.limit));
  if (params?.offset) searchParams.set("offset", String(params.offset));
  const qs = searchParams.toString();
  return apiGet(`/v1/files${qs ? `?${qs}` : ""}`);
}

export async function apiGetFileDetails(id: string): Promise<UserFileDetail> {
  const res = await apiGet<{ file: UserFile; versions: UserFileDetail["versions"] }>(
    `/v1/files/${id}`,
  );
  return { ...res.file, versions: res.versions };
}

export function apiUploadUserFiles(
  files: File[],
  onProgress?: (percent: number) => void,
  t: TranslationKeys = en,
): Promise<{ files: Array<{ id: string; originalName: string; size: number; version: number }> }> {
  return new Promise((resolve, reject) => {
    const formData = new FormData();
    for (const f of files) formData.append("files", f);

    const xhr = new XMLHttpRequest();
    xhr.open("POST", appUrl("/api/v1/files/upload"));
    const watchdog = createXhrWatchdog(xhr, 120_000);

    const headers = formatHeaders();
    headers.forEach((value, key) => {
      if (key.toLowerCase() !== "content-type") {
        xhr.setRequestHeader(key, value);
      }
    });

    xhr.upload.onprogress = (e) => {
      watchdog.onUploadProgress(e);
      if (onProgress && e.lengthComputable) {
        onProgress(Math.round((e.loaded / e.total) * 100));
      }
    };

    xhr.upload.onload = () => {
      watchdog.onUploadLoad();
    };

    xhr.onload = () => {
      watchdog.clear();
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          resolve(JSON.parse(xhr.responseText));
        } catch (error) {
          // Keep the parse failure and the raw body visible: a proxy can
          // answer 2xx with an HTML error page instead of JSON (#4062).
          console.warn(
            "Failed to parse upload response:",
            error,
            xhr.responseText.substring(0, 200),
          );
          reject(new Error(t.errors.invalidResponse));
        }
      } else {
        let body: Record<string, unknown> | null = null;
        try {
          const parsed: unknown = JSON.parse(xhr.responseText);
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            body = parsed as Record<string, unknown>;
          }
        } catch (error) {
          // Keep the parse failure and the raw body visible: a proxy can
          // answer with an HTML error page instead of JSON (#4062).
          console.warn(
            `Failed to parse upload error response (status: ${xhr.status}):`,
            error,
            xhr.responseText.substring(0, 200),
          );
        }
        if (xhr.status === 413) {
          const code = typeof body?.code === "string" ? body.code : undefined;
          reject(new Error(translatedCodeMessage(t, code, 413) ?? t.errors.fileTooLarge));
          return;
        }
        const message = body
          ? failedAnswerMessage(t, body, xhr.status, t.errors.failedWithStatus)
          : t.errors.failedWithStatus;
        reject(new Error(message));
      }
    };

    xhr.onerror = () => {
      watchdog.clear();
      useConnectionStore.getState().setDisconnected();
      reject(new TypeError(t.errors.networkFailed));
    };

    xhr.ontimeout = () => {
      watchdog.clear();
      reject(new Error(t.errors.uploadTimeout));
    };

    xhr.onabort = () => {
      watchdog.clear();
    };

    watchdog.send(formData);
  });
}

export async function apiDeleteUserFiles(ids: string[]): Promise<{ deleted: number }> {
  let res: Response;
  try {
    res = await fetch(appUrl("/api/v1/files"), {
      method: "DELETE",
      headers: formatHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ ids }),
    });
  } catch (error) {
    if (error instanceof TypeError) {
      useConnectionStore.getState().setDisconnected();
    }
    throw error;
  }
  if (!res.ok) await throwWithMessage(res);
  return res.json();
}

/** Undo apiDeleteUserFiles: restores each id's whole version chain (#5436). */
export async function apiRestoreUserFiles(ids: string[]): Promise<{ restored: number }> {
  let res: Response;
  try {
    res = await fetch(appUrl("/api/v1/files/restore"), {
      method: "POST",
      headers: formatHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ ids }),
    });
  } catch (error) {
    if (error instanceof TypeError) {
      useConnectionStore.getState().setDisconnected();
    }
    throw error;
  }
  if (!res.ok) await throwWithMessage(res);
  return res.json();
}

/** Fetch several library files as one ZIP, in the order given. */
export async function apiDownloadUserFiles(ids: string[]): Promise<Blob> {
  let res: Response;
  try {
    res = await fetch(appUrl("/api/v1/files/download"), {
      method: "POST",
      headers: formatHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ ids }),
    });
  } catch (error) {
    if (error instanceof TypeError) {
      useConnectionStore.getState().setDisconnected();
    }
    throw error;
  }
  if (!res.ok) await throwWithMessage(res);
  return res.blob();
}

export function getFileThumbnailUrl(id: string): string {
  return appUrl(`/api/v1/files/${id}/thumbnail`);
}

export function getFileDownloadUrl(id: string): string {
  return appUrl(`/api/v1/files/${id}/download`);
}

export type RemoteSourceId = "webdav" | "s3";

export interface RemoteSource {
  id: RemoteSourceId;
  type: RemoteSourceId;
  name: string;
}

export interface RemoteEntry {
  name: string;
  path: string;
  type: "directory" | "file";
  size: number;
  lastModified: string | null;
  contentType: string | null;
}

export interface RemoteListing {
  sourceId: RemoteSourceId;
  path: string;
  entries: RemoteEntry[];
  nextCursor: string | null;
}

/**
 * The dropzone asks for this on every tool page, so it stays quiet: no
 * connection-banner side effect, and any failure reads as "no sources".
 */
export async function apiListRemoteSources(): Promise<RemoteSource[]> {
  try {
    const res = await fetch(`${API_BASE}/v1/remote-sources`, { headers: formatHeaders() });
    if (!res.ok) return [];
    const body = (await res.json()) as { sources?: RemoteSource[] };
    return Array.isArray(body.sources) ? body.sources : [];
  } catch {
    return [];
  }
}

export function apiBrowseRemoteSource(
  sourceId: RemoteSourceId,
  path: string,
  cursor?: string,
): Promise<RemoteListing> {
  const params = new URLSearchParams({ path });
  if (cursor) params.set("cursor", cursor);
  return apiGet(`/v1/remote-sources/${sourceId}/browse?${params.toString()}`);
}

export function getRemoteSourceDownloadUrl(sourceId: RemoteSourceId, path: string): string {
  const params = new URLSearchParams({ path });
  return appUrl(`/api/v1/remote-sources/${sourceId}/download?${params.toString()}`);
}

export function getFilePreviewUrl(id: string): string {
  return appUrl(`/api/v1/files/${id}/preview`);
}

export async function apiDownloadBlob(jobId: string, filename: string): Promise<Blob> {
  let res: Response;
  try {
    res = await fetch(getDownloadUrl(jobId, filename), {
      headers: formatHeaders(),
    });
  } catch (error) {
    if (error instanceof TypeError) {
      useConnectionStore.getState().setDisconnected();
    }
    throw error;
  }
  if (!res.ok) await throwWithMessage(res);
  return res.blob();
}
