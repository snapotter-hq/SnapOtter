/**
 * One file's batch failure, keyed like `fileResults` (#4199). The code is what
 * a panel keys its next step on (NO_TEXT_LAYER offers OCR); the message is what
 * a failed entry says instead of the generic "not found in batch results".
 */
export interface BatchFileError {
  error: string;
  code?: string;
}

/**
 * A batch's failure map, from the durable result or the X-File-Errors header.
 * Anything that isn't an object of `{ error }` entries is dropped rather than
 * trusted, so the results still settle and a malformed entry keeps the generic
 * text it had before.
 */
export function asFileErrors(value: unknown): Record<string, BatchFileError> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const fileErrors: Record<string, BatchFileError> = {};
  for (const [key, raw] of Object.entries(value)) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const entry = raw as Record<string, unknown>;
    if (typeof entry.error !== "string" || entry.error.trim() === "") continue;
    fileErrors[key] =
      typeof entry.code === "string" && entry.code !== ""
        ? { error: entry.error, code: entry.code }
        : { error: entry.error };
  }
  return fileErrors;
}

/**
 * Decode the batch route's X-File-Errors header. A missing header (a server
 * from before #4199) is no reasons. Anything that doesn't decode to an object
 * is logged and treated as no reasons, so the results still settle.
 */
export function parseFileErrorsHeader(header: string | null): Record<string, BatchFileError> {
  if (header == null) return {};
  try {
    return asFileErrors(JSON.parse(decodeURIComponent(header)));
  } catch (err) {
    console.warn("Ignoring unparseable X-File-Errors", err);
  }
  return {};
}
