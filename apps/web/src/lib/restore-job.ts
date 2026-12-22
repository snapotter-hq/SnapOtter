import { apiGet, formatHeaders, serverDetailMessage, translatedCodeMessage } from "@/lib/api";
import { resolveServerUrls } from "@/lib/app-url";
import { currentTranslations } from "@/lib/current-translations";
import { pickPipelineResultNotes, pickResultNotes } from "@/lib/result-notes";
import { filenameFromUrl } from "@/lib/suggested-tool-handoff";
import { MULTI_FILE_TOOLS } from "@/lib/tool-display-modes";
import { type RestoredJobEntryInput, useFileStore } from "@/stores/file-store";

export interface RestoredJobInputRef {
  index: number;
  filename: string;
  url: string;
  size: number | null;
}

export interface RestoredPipelineStep {
  toolId: string;
  settings: Record<string, unknown>;
}

export interface JobRestoreResponse {
  jobId: string;
  toolId: string | null;
  type: string;
  status: "queued" | "processing" | "completed" | "failed" | "canceled";
  swept: boolean;
  settings: Record<string, unknown>;
  pipelineSteps?: RestoredPipelineStep[];
  inputs: RestoredJobInputRef[];
  result?: {
    downloadUrl: string;
    previewUrl?: string;
    originalSize?: number;
    processedSize?: number;
    savedFileId?: string;
    zipFilename?: string;
    steps?: unknown[];
    [key: string]: unknown;
  };
  error?: { message: string; code?: string };
}

/** The failure text a restored entry shows, or null when the job recorded none. */
function restoredError(error: { message: string; code?: string } | undefined): string | null {
  if (!error) return null;
  const t = currentTranslations();
  return (
    translatedCodeMessage(t, error.code, 0) ??
    serverDetailMessage(error.message, t.errors.processingFailedNoDetail)
  );
}

export type RestoreJobOutcome =
  | {
      status: "restored";
      swept: boolean;
      toolId: string | null;
      settings: Record<string, unknown>;
      pipelineSteps?: RestoredPipelineStep[];
      hasFiles: boolean;
    }
  | { status: "mismatch" }
  | { status: "aborted" };

async function fetchInputFile(
  ref: RestoredJobInputRef,
  signal?: AbortSignal,
): Promise<File | null> {
  const res = await fetch(ref.url, { headers: formatHeaders(), signal });
  if (!res.ok) return null;
  const blob = await res.blob();
  if (signal?.aborted) return null;
  return new File([blob], ref.filename, blob.type ? { type: blob.type } : undefined);
}

/**
 * Loads a job's inputs, result metadata, settings, and pipeline steps into the
 * active stores (#138). Throws on network or server errors (excluding aborts).
 */
export async function restoreJob(
  jobId: string,
  expectedToolIds: ReadonlySet<string>,
  signal?: AbortSignal,
): Promise<RestoreJobOutcome> {
  let raw: JobRestoreResponse;
  try {
    raw = await apiGet<JobRestoreResponse>(`/v1/jobs/${encodeURIComponent(jobId)}/restore`, {
      signal,
    });
  } catch (err) {
    if (signal?.aborted || (err instanceof DOMException && err.name === "AbortError")) {
      return { status: "aborted" };
    }
    throw err;
  }

  if (signal?.aborted) return { status: "aborted" };

  const data = resolveServerUrls(raw);
  if (!data.toolId || !expectedToolIds.has(data.toolId)) {
    return { status: "mismatch" };
  }

  const isMultiInput =
    MULTI_FILE_TOOLS.has(data.toolId) ||
    data.toolId === "pipeline" ||
    data.toolId === "pipeline-batch";
  const candidateInputs = isMultiInput ? data.inputs : data.inputs.slice(0, 1);

  const fetchedFiles: File[] = [];
  if (!data.swept && candidateInputs.length > 0) {
    let settled: PromiseSettledResult<File | null>[];
    try {
      settled = await Promise.allSettled(candidateInputs.map((ref) => fetchInputFile(ref, signal)));
    } catch {
      if (signal?.aborted) return { status: "aborted" };
      settled = [];
    }
    if (signal?.aborted) return { status: "aborted" };
    for (const [index, outcome] of settled.entries()) {
      if (outcome.status === "fulfilled" && outcome.value) {
        fetchedFiles.push(outcome.value);
      } else if (outcome.status === "rejected") {
        console.warn(`[restore-job] failed to fetch input ${index} for ${jobId}`, outcome.reason);
      }
    }
  }

  const result = data.swept ? undefined : data.result;
  const resultFilename = result?.zipFilename ?? filenameFromUrl(result?.downloadUrl) ?? "result";
  const resultNotes =
    data.type === "pipeline" ? pickPipelineResultNotes(result) : pickResultNotes(result);
  const entryStatus = result?.downloadUrl
    ? "completed"
    : data.status === "failed"
      ? "failed"
      : "pending";

  const entries: RestoredJobEntryInput[] = [];
  if (fetchedFiles.length > 0) {
    for (let i = 0; i < fetchedFiles.length; i++) {
      const file = fetchedFiles[i];
      if (i === 0) {
        entries.push({
          file,
          processedUrl: result?.downloadUrl ?? null,
          processedPreviewUrl: result?.previewUrl ?? null,
          processedFilename: result?.downloadUrl ? resultFilename : null,
          originalSize: result?.originalSize ?? file.size,
          processedSize: result?.processedSize ?? null,
          resultNotes,
          status: entryStatus,
          error: data.status === "failed" ? restoredError(data.error) : null,
          restoredWithoutInput: false,
        });
      } else {
        entries.push({
          file,
          status: result?.downloadUrl ? "completed" : "pending",
          restoredWithoutInput: false,
        });
      }
    }
  } else if (result?.downloadUrl) {
    // Batch runs reclaim child inputs after packing the ZIP, and some tools do
    // not keep inputs; represent the completed output directly so the user can
    // still preview, download, share, or hand it off.
    entries.push({
      file: new File([], resultFilename),
      processedUrl: result.downloadUrl,
      processedPreviewUrl: result.previewUrl ?? null,
      processedFilename: resultFilename,
      originalSize: result.originalSize ?? 0,
      processedSize: result.processedSize ?? null,
      resultNotes,
      status: "completed",
      restoredWithoutInput: true,
    });
  }

  if (entries.length > 0) {
    useFileStore.getState().restoreJobEntries(entries, result?.savedFileId ?? null);
  } else {
    useFileStore.getState().reset();
  }

  return {
    status: "restored",
    swept: data.swept,
    toolId: data.toolId,
    settings: data.settings ?? {},
    pipelineSteps: data.pipelineSteps,
    hasFiles: entries.length > 0,
  };
}
