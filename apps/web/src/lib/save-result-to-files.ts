import { isSafeMessageError, SafeError } from "@snapotter/shared";
import { captureHandledError } from "@/lib/analytics";
import { formatHeaders } from "@/lib/api";
import { appUrl } from "@/lib/app-url";
import { isIgnoredError } from "@/lib/sentry-scrub";
import type { SaveFailure } from "@/stores/save-to-files-store";

/**
 * Save failures about the user's own account (signed out, not allowed, over
 * quota). The caller still shows them; there's nothing in them to fix.
 */
const UNREPORTED_SAVE_STATUSES = new Set([401, 403, 413]);

/** What a failed library upload was about. Only 413s have a reason to show. */
async function uploadFailure(res: Response): Promise<SaveFailure> {
  if (res.status !== 413) return "generic";
  // Both the quota and the upload size limit answer 413; only the quota
  // carries this code. A reverse proxy's 413 is an HTML page: the size limit.
  if (!res.headers.get("content-type")?.includes("application/json")) return "tooLarge";
  try {
    const body: unknown = await res.json();
    return (body as { code?: unknown } | null)?.code === "STORAGE_QUOTA_EXCEEDED"
      ? "quota"
      : "tooLarge";
  } catch {
    // Our JSON answer, cut off before it could be read: it may have been the
    // quota, so don't claim a reason, and leave the retry open.
    return "generic";
  }
}

/**
 * Fetches a finished result and uploads it to the user's library. Never
 * throws: a failure is reported once and comes back as its reason.
 */
export async function saveResultToFiles(opts: {
  url: string;
  filename: string;
  /** Empty takes the type the server answered with. */
  fileType: string;
  toolId: string;
}): Promise<{ ok: true } | { ok: false; failure: SaveFailure }> {
  let failure: SaveFailure = "generic";
  try {
    const res = await fetch(opts.url);
    // An expired or missing result answers with an error page. Uploading
    // that body would put a broken file in the library and say "Saved"
    // (#1286). The message stays constant; captureHandledError tags the
    // statusCode as status_code (#1351).
    if (!res.ok) {
      if (res.status === 404 || res.status === 410) failure = "expired";
      throw new SafeError("Save to Files could not fetch the result", {
        code: `save-result-fetch-${res.status}`,
        statusCode: res.status,
      });
    }
    const blob = await res.blob();
    const formData = new FormData();
    // Record which tool produced this file so the library shows it under
    // "Tools Used" (append before the file so the field is parsed first).
    if (opts.toolId) formData.append("toolId", opts.toolId);
    formData.append("file", new File([blob], opts.filename, { type: opts.fileType || blob.type }));
    const uploadRes = await fetch(appUrl("/api/v1/files/upload"), {
      method: "POST",
      headers: formatHeaders(),
      body: formData,
    });
    if (!uploadRes.ok) {
      failure = await uploadFailure(uploadRes);
      throw new SafeError("Save to Files upload failed", {
        code: `save-upload-${uploadRes.status}`,
        statusCode: uploadRes.status,
      });
    }
    return { ok: true };
  } catch (err) {
    console.error("Save to Files failed", err);
    const reportable = isSafeMessageError(err)
      ? !UNREPORTED_SAVE_STATUSES.has(err.statusCode ?? 0)
      : !isIgnoredError(err);
    if (reportable) {
      void captureHandledError(
        isSafeMessageError(err)
          ? err
          : new SafeError("Save to Files request failed", { code: "save-request", cause: err }),
        { error_class: "operational", ...(opts.toolId ? { tool_id: opts.toolId } : {}) },
      );
    }
    return { ok: false, failure };
  }
}
