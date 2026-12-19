import { appUrl, BASE_PATH } from "@/lib/app-url";

/**
 * The progress-stream URL for a job. A restricted no-login instance answers
 * its 202 with a per-job `?token=` capability in `progressUrl` (#6417); the
 * caller passes it once the async response arrives, and the plain UUID URL is
 * the fallback for sync-run early streams and every other instance.
 */
export function jobProgressUrl(jobId: string, progressUrl?: string | null): string {
  return appUrl(progressUrl ?? `/api/v1/jobs/${jobId}/progress`);
}

/**
 * Keep only a same-origin API path. Callers that already ran the response
 * through resolveServerUrls hand over a path with BASE_PATH in front; strip it
 * so jobProgressUrl does not prefix the deployment path twice.
 */
function normalizeProgressUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.length === 0) return null;
  if (value.startsWith("/api/")) return value;
  if (BASE_PATH && value.startsWith(`${BASE_PATH}/api/`)) return value.slice(BASE_PATH.length);
  return null;
}

/** Read a server-issued progress URL from a parsed JSON response body. */
export function progressUrlFromPayload(payload: unknown): string | null {
  if (!payload || typeof payload !== "object") return null;
  return normalizeProgressUrl((payload as { progressUrl?: unknown }).progressUrl);
}

/** Read a server-issued progress URL from a raw response body. */
export function progressUrlFromResponseText(text: unknown): string | null {
  if (typeof text !== "string" || text.length === 0) return null;
  try {
    return progressUrlFromPayload(JSON.parse(text));
  } catch {
    return null;
  }
}
