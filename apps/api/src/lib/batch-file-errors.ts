import { stripInternalPaths } from "./errors.js";

/**
 * One file's batch failure, keyed like `fileResults` so the web app can attach
 * the reason to the upload that produced it (#4199). The code is what a panel
 * keys its next step on (NO_TEXT_LAYER offers OCR); the message is what a
 * failed entry says instead of the generic "not found in batch results".
 */
export interface BatchFileError {
  error: string;
  code?: string;
}

/**
 * Build the upload-index map from the finalize manifest. A manifest entry is a
 * failure exactly when it has no output; its `index` is the flow index, so the
 * flow-to-upload remap keeps the entry aligned with `fileResults` (#645).
 */
export function buildFileErrors(
  manifest: Array<{ index: number; outputRef?: string; error?: string; code?: string }>,
  fileIndexMap: number[] | null,
): Record<string, BatchFileError> {
  const fileErrors: Record<string, BatchFileError> = {};
  for (const entry of manifest) {
    if (entry.outputRef || !entry.error) continue;
    const uploadIndex = String(fileIndexMap?.[entry.index] ?? entry.index);
    fileErrors[uploadIndex] = {
      error: entry.error,
      ...(entry.code && { code: entry.code }),
    };
  }
  return fileErrors;
}

/**
 * Fold the uploads that failed input preparation into the map. They never
 * became flow children, so `buildFileErrors` (which reads the finalize
 * manifest) cannot see them; their reason and upload index ride in the
 * finalize's `preFailureFaults` instead (#5737). A fault without an index
 * comes from a job queued before the route recorded one, and is skipped
 * rather than guessed at.
 */
export function mergePreFailureFileErrors(
  fileErrors: Record<string, BatchFileError>,
  preFailureFaults: unknown,
): Record<string, BatchFileError> {
  if (!Array.isArray(preFailureFaults)) return fileErrors;
  const merged = { ...fileErrors };
  for (const fault of preFailureFaults as Array<{
    originalIndex?: unknown;
    error?: unknown;
    code?: unknown;
  }>) {
    if (!Number.isInteger(fault?.originalIndex)) continue;
    if (typeof fault.error !== "string" || fault.error === "") continue;
    merged[String(fault.originalIndex)] = {
      error: stripInternalPaths(fault.error),
      ...(typeof fault.code === "string" && fault.code !== "" && { code: fault.code }),
    };
  }
  return merged;
}

/** A single friendlyError message is a sentence or two; keep the header finite. */
const MAX_FILE_ERROR_CHARS = 240;
const TRUNCATED_SUFFIX = "...";

/**
 * X-File-Errors travels in a response header, where a mixed batch of failures
 * has less room than the files themselves. The durable result keeps the full
 * map; the header truncates each message and drops trailing entries once it
 * would overflow, so a failed file falls back to the generic text rather than
 * the whole response breaking. Mirrors how X-File-Notes bounds its warnings
 * (#5704).
 */
const MAX_FILE_ERRORS_HEADER_CHARS = 6_000;

export function compactFileErrors(
  fileErrors: Record<string, BatchFileError>,
): Record<string, BatchFileError> {
  const bounded: Record<string, BatchFileError> = {};
  for (const [key, entry] of Object.entries(fileErrors)) {
    bounded[key] = {
      error:
        entry.error.length > MAX_FILE_ERROR_CHARS
          ? `${entry.error.slice(0, MAX_FILE_ERROR_CHARS - TRUNCATED_SUFFIX.length)}${TRUNCATED_SUFFIX}`
          : entry.error,
      ...(entry.code && { code: entry.code }),
    };
  }
  if (JSON.stringify(bounded).length <= MAX_FILE_ERRORS_HEADER_CHARS) return bounded;

  const fitting: Record<string, BatchFileError> = {};
  let size = 2; // the enclosing braces
  for (const [key, entry] of Object.entries(bounded)) {
    const chunk = JSON.stringify({ [key]: entry }).slice(1, -1);
    if (size + chunk.length + 1 > MAX_FILE_ERRORS_HEADER_CHARS) break;
    fitting[key] = entry;
    size += chunk.length + 1;
  }
  return fitting;
}
