import type { TranslationKeys } from "@snapotter/shared";
import { format } from "@/lib/format";

export const BYTES_PER_MB = 1024 * 1024;

/** 0 and anything that isn't a positive finite number mean unlimited. */
export function parseMaxUploadSizeMb(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

/** "100 MB", or "1 KB" for a cap below a megabyte, matching the API's wording. */
export function formatUploadLimitMb(limitMb: number): string {
  if (limitMb < 1) return `${Math.ceil(limitMb * 1024)} KB`;
  return `${Number.isInteger(limitMb) ? limitMb : Number(limitMb.toFixed(1))} MB`;
}

/**
 * The cap from a 413 body's `details`, or 0 when the body isn't ours (a
 * reverse proxy's HTML page, an empty body, or an API answer that names no
 * limit because the instance is unlimited).
 */
export function uploadLimitFromErrorBody(body: unknown): number {
  const details =
    body && typeof body === "object" && !Array.isArray(body)
      ? (body as Record<string, unknown>).details
      : null;
  if (!details || typeof details !== "object" || Array.isArray(details)) return 0;
  return parseMaxUploadSizeMb((details as Record<string, unknown>).maxUploadSizeMb);
}

/**
 * The translated too-large message. Names the limit when the API sent one;
 * falls back to the generic sentence for a proxy 413 or an unnamed cap.
 */
export function fileTooLargeMessage(t: TranslationKeys, body: unknown): string {
  const limitMb = uploadLimitFromErrorBody(body);
  return limitMb > 0
    ? format(t.errors.fileTooLargeWithLimit, { limit: formatUploadLimitMb(limitMb) })
    : t.errors.fileTooLarge;
}
