import {
  ANALYTICS_EVENTS,
  FILE_NOTES_ALL_FILES,
  type ToolRunDegradedProperties,
} from "@snapotter/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "@/contexts/i18n-context";
import { track } from "@/lib/analytics";
import {
  formatHeaders,
  parseApiError,
  serverDetailMessage,
  translatedCodeMessage,
} from "@/lib/api";
import { appUrl, resolveServerUrls, serverUrl } from "@/lib/app-url";
import { parseFileResultsHeader, unpackBatchZip } from "@/lib/batch-zip";
import { featureIncompatibleMessage, featureNotInstalledMessage } from "@/lib/bundle-i18n";
import { CancelRefusedError, failedCancelRequest, readCancelAnswer } from "@/lib/cancel-refusal";
import { format, plural } from "@/lib/format";
import { isJobControlAvailable } from "@/lib/instance-capabilities";
import { jobProgressUrl, progressUrlFromResponseText } from "@/lib/job-progress-url";
import {
  checkToolResult,
  failedFrameMessage,
  type ProgressFrame,
  parseResultBody,
  reportMalformedResult,
} from "@/lib/progress-frames";
import {
  asNotesMap,
  parseFileNotesHeader,
  pickPipelineResultNotes,
  pickResultNotes,
} from "@/lib/result-notes";
import { reportRunEndFailure } from "@/lib/run-end-report";
import { runEndWrites } from "@/lib/run-teardown";
import { batchStageText, serverStageText } from "@/lib/server-stage";
import { fileTooLargeMessage } from "@/lib/upload-limit";
import { generateId } from "@/lib/utils";
import { displayStoredError, useFileStore } from "@/stores/file-store";
import type { PipelineStep } from "@/stores/pipeline-store";

interface ProcessResult {
  jobId: string;
  downloadUrl: string;
  previewUrl?: string;
  originalSize: number;
  processedSize: number;
  savedFileId?: string;
}

interface BatchProgressFrame {
  status: "processing" | "completed" | "failed";
  totalFiles: number;
  completedFiles: number;
  failedFiles: number;
  errors?: Array<{ filename: string; error: string }>;
  currentFile?: string;
  /** Terminal frames carry the durable batch result (#750). */
  result?: Record<string, unknown>;
  /** A failed frame's shared reason, such as ENGINE_UNAVAILABLE (#2207). */
  code?: string;
}

export interface PipelineProgress {
  phase: "idle" | "uploading" | "processing" | "complete";
  percent: number;
  stage?: string;
  elapsed: number;
}

const IDLE_PROGRESS: PipelineProgress = {
  phase: "idle",
  percent: 0,
  elapsed: 0,
};

const UPLOAD_WEIGHT = 15;
const UPLOAD_STALL_TIMEOUT_MS = 120_000;
const SSE_STALL_TIMEOUT_MS = 300_000;
type DegradeTrigger = ToolRunDegradedProperties["trigger"];
// After degrading a dead POST to the async path, how long to wait for any SSE
// frame proving the flow reached the server. Only armed when no frame arrived
// before the degrade; the progress route replays live rows on connect (#722),
// so a silent 30s on a fresh SSE means the request tail never arrived.
const JOB_EVIDENCE_TIMEOUT_MS = 30_000;

/**
 * Pipeline twin of use-tool-processor's #722/#750 recovery machinery. A dead
 * response after the upload finished does not mean a dead flow: the terminal
 * SSE frame settles the run instead (the single frame carries the pipeline
 * result; the batch frame carries the durable ZIP's download URL).
 */
export function usePipelineProcessor() {
  const { t, locale } = useTranslation();
  const tRef = useRef(t);
  tRef.current = t;
  const localeRef = useRef(locale);
  localeRef.current = locale;
  const {
    processing,
    error,
    processedUrl,
    originalSize,
    processedSize,
    setProcessing,
    setError,
    setActiveJob,
  } = useFileStore();

  const [progress, setProgress] = useState<PipelineProgress>(IDLE_PROGRESS);
  const elapsedRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const xhrRef = useRef<XMLHttpRequest | null>(null);
  const requestTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const eventSourceRef = useRef<EventSource | null>(null);
  const stallTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const jobEvidenceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeJobIdRef = useRef<string | null>(null);
  const activeEntryIdRef = useRef<string | null>(null);
  const activeEntryIdsRef = useRef<ReadonlySet<string> | null>(null);
  const saveModeRef = useRef<"new" | "overwrite">("new");
  const asyncModeRef = useRef(false);
  const progressUrlRef = useRef<string | null>(null);
  const sawJobEvidenceRef = useRef(false);
  // Set on the user's cancel click once the server acknowledged it (#771).
  // Drives batch labeling: files missing from a partial result read
  // "Canceled" instead of a lookup failure. Reset at every run start.
  const canceledByUserRef = useRef(false);
  // Installed by processAll so the SSE handler can settle a degraded batch
  // run from its terminal frame, and unmount cleanup can fail an in-flight
  // batch unless its ZIP is already settling (#2634). Null outside batch runs.
  const batchRunRef = useRef<{
    abandon: (message: string) => boolean;
    onTerminal: (frame: BatchProgressFrame) => void;
  } | null>(null);
  const reconnectSSERef = useRef<(force?: boolean) => void>(() => {});

  // Operator-visible record of a sync wait falling back to the async path
  // (#750). Static import: the analytics module is light (posthog-js loads
  // lazily inside it).
  const trackDegrade = useCallback((trigger: DegradeTrigger, isBatch: boolean) => {
    track(ANALYTICS_EVENTS.TOOL_RUN_DEGRADED, {
      tool_id: "pipeline",
      is_batch: isBatch,
      trigger,
      had_evidence: sawJobEvidenceRef.current,
    });
  }, []);

  const clearActiveJob = useCallback(() => {
    activeJobIdRef.current = null;
    activeEntryIdRef.current = null;
    setActiveJob(null, null);
  }, [setActiveJob]);

  const clearRequestTimer = useCallback(() => {
    if (requestTimerRef.current) {
      clearTimeout(requestTimerRef.current);
      requestTimerRef.current = null;
    }
  }, []);

  const clearStallTimer = useCallback(() => {
    if (stallTimerRef.current) {
      clearTimeout(stallTimerRef.current);
      stallTimerRef.current = null;
    }
  }, []);

  const clearJobEvidenceTimer = useCallback(() => {
    if (jobEvidenceTimerRef.current) {
      clearTimeout(jobEvidenceTimerRef.current);
      jobEvidenceTimerRef.current = null;
    }
  }, []);

  // A store that no longer carries the run (Clear all, a reset, or a newer run
  // started after an unmounted settling batch) has nothing left to settle, and
  // an error or batch ZIP written now would land on whatever the user does
  // next (#2151, #2622, #2634).
  const storeWasReset = useCallback(() => {
    const state = useFileStore.getState();
    if (state.processing && state.activeJobId === activeJobIdRef.current) return false;
    clearRequestTimer();
    clearJobEvidenceTimer();
    clearStallTimer();
    if (elapsedRef.current) {
      clearInterval(elapsedRef.current);
      elapsedRef.current = null;
    }
    if (eventSourceRef.current) {
      eventSourceRef.current.close();
      eventSourceRef.current = null;
    }
    try {
      xhrRef.current?.abort();
    } catch (_e) {
      console.debug("Ignored xhr.abort error:", _e);
    }
    batchRunRef.current = null;
    activeJobIdRef.current = null;
    activeEntryIdRef.current = null;
    activeEntryIdsRef.current = null;
    setProgress(IDLE_PROGRESS);
    return true;
  }, [clearJobEvidenceTimer, clearRequestTimer, clearStallTimer]);

  const resetStallTimer = useCallback(() => {
    clearStallTimer();
    stallTimerRef.current = setTimeout(() => {
      stallTimerRef.current = null;
      if (!activeJobIdRef.current || !asyncModeRef.current) return;
      if (storeWasReset()) return;
      reconnectSSERef.current(true);
    }, SSE_STALL_TIMEOUT_MS);
  }, [clearStallTimer, storeWasReset]);

  // A run's failure must settle the entries its kickoff reset to
  // "processing": the Automate result pane gates its failure card on
  // status === "failed" and the thumbnail strip badges off the same status
  // (#1352, the pipeline twin of use-tool-processor's #799/#929 sweep; batch
  // runs since #1699). Keyed by the entry ids captured at kickoff (#944), so
  // reordering or a stranger entry left at "processing" by an earlier
  // unmounted run cannot be swept with this run's message, and an
  // already-settled entry and its error are left alone.
  //
  // Every exit calls this last, after its run-level teardown, and it never
  // throws: some exits run right after a store write threw (a broken
  // completion write, #1287 and #1354), and a second throw here must not
  // leave the run stuck at processing with the cancel button still armed.
  // Each entry gets its own try, so one write that throws can't leave a
  // batch's later entries pulsing (#1779). Each throw is logged, and the
  // first is reported, once per settle rather than once per entry (#1812).
  const settleProcessingEntries = useCallback(
    (message: string, entryIds: ReadonlySet<string> | null = activeEntryIdsRef.current) => {
      if (!entryIds || entryIds.size === 0) return;
      const { entries, updateEntryById } = useFileStore.getState();
      let firstError: { cause: unknown } | null = null;
      for (const entry of entries) {
        if (!entry || !entryIds.has(entry.id) || entry.status !== "processing") continue;
        try {
          updateEntryById(entry.id, { status: "failed", error: message });
        } catch (err) {
          console.error("Failing the run's entry failed", err);
          firstError ??= { cause: err };
        }
      }
      if (firstError) {
        reportRunEndFailure("Failing a pipeline run's entries failed", firstError.cause);
      }
    },
    [],
  );

  const startJobEvidenceTimer = useCallback(() => {
    clearJobEvidenceTimer();
    jobEvidenceTimerRef.current = setTimeout(() => {
      jobEvidenceTimerRef.current = null;
      if (!activeJobIdRef.current) return;
      if (storeWasReset()) return;
      clearRequestTimer();
      clearStallTimer();
      if (elapsedRef.current) clearInterval(elapsedRef.current);
      if (eventSourceRef.current) {
        eventSourceRef.current.close();
        eventSourceRef.current = null;
      }
      batchRunRef.current = null;
      setProgress(IDLE_PROGRESS);
      const message = tRef.current.errors.processingInterruptedUnconfirmed;
      // Nothing else will end this run, so each write gets its own guard and
      // the entries settle last (#1890). The first throw goes on to the
      // global handler once the run is over.
      const teardownError = runEndWrites([
        clearActiveJob,
        () => setError(message),
        () => setProcessing(false),
      ]);
      settleProcessingEntries(message);
      if (teardownError) throw teardownError.cause;
    }, JOB_EVIDENCE_TIMEOUT_MS);
  }, [
    clearJobEvidenceTimer,
    clearRequestTimer,
    clearStallTimer,
    clearActiveJob,
    settleProcessingEntries,
    setError,
    setProcessing,
    storeWasReset,
  ]);

  // The pipeline twin of use-tool-processor's cancelCurrentJob (#771): POST
  // the cancel under the run's client-facing id, record intent only once the
  // server acknowledged it, and settle locally when the server never saw the
  // job at all (the degraded #722 state: nothing will ever emit a frame).
  const cancelCurrentJob = useCallback(async () => {
    const jobId = activeJobIdRef.current;
    if (!jobId || storeWasReset()) return;
    // A restricted no-login instance withholds job cancellation (#6115); the
    // control is hidden there, and an unmount stop just leaves the run going.
    if (!isJobControlAvailable()) throw new CancelRefusedError("notAllowed", 403);
    // A cancel that never reached the server says nothing about the job, so
    // the run is left to the progress stream, but the click still gets an
    // answer: the rejection is the cancel button's to show (#1815). A throw
    // from the teardown below is ours and must reach the caller too (#1779,
    // the twin of #1698).
    let res: Response;
    try {
      res = await fetch(appUrl(`/api/v1/jobs/${jobId}/cancel`), {
        method: "POST",
        headers: formatHeaders(),
      });
    } catch (cause) {
      throw failedCancelRequest(cause);
    }
    // A refused cancel throws here and the run carries on: it must not be
    // repainted as canceled (#767), but the button says why (#1815).
    const answer = await readCancelAnswer(
      res,
      () => activeJobIdRef.current === jobId && !storeWasReset(),
    );
    // Record intent only on an acknowledged cancel.
    if (answer === "acknowledged") {
      canceledByUserRef.current = true;
      return;
    }
    // A 404 means no job exists server-side. Nothing will ever emit a
    // frame, so settle locally as canceled instead of blaming the network
    // 30 seconds later.
    if (answer === "missing") {
      // The stream closes here, so nothing else will ever end this run:
      // each write gets its own guard, or one that throws would leave the
      // run spinning with its cancel button already gone (#1814).
      let teardownError: { cause: unknown } | null = null;
      try {
        try {
          xhrRef.current?.abort();
        } catch (_e) {
          console.debug("Ignored xhr.abort error:", _e);
        }
        clearRequestTimer();
        clearJobEvidenceTimer();
        clearStallTimer();
        if (elapsedRef.current) clearInterval(elapsedRef.current);
        if (eventSourceRef.current) {
          eventSourceRef.current.close();
          eventSourceRef.current = null;
        }
        batchRunRef.current = null;
        setProgress(IDLE_PROGRESS);
        teardownError = runEndWrites([
          clearActiveJob,
          () => setError("Canceled"),
          () => setProcessing(false),
        ]);
      } finally {
        // Last, and it never throws: a throwing teardown must not leave the
        // entries pulsing either.
        settleProcessingEntries("Canceled");
      }
      // The first throw still reaches the cancel button's catch (#1779).
      if (teardownError) throw teardownError.cause;
    }
  }, [
    clearJobEvidenceTimer,
    clearRequestTimer,
    clearStallTimer,
    clearActiveJob,
    settleProcessingEntries,
    setError,
    setProcessing,
    storeWasReset,
  ]);

  // Ends a run whose SSE frame handling threw (#1287). Whatever the frame
  // was, the run is over: release the stream, the POST, both timers and any
  // batch closure, then fail the entry it left at "processing". The caller
  // rethrows the original error. A throw after the run already settled
  // leaves that outcome alone: the real error (or result) it recorded beats
  // a generic one. Settled means processing is off too: the failed-frame
  // branch clears the job id before it sets the error.
  const failRunOnHandlerError = useCallback(
    (es: EventSource) => {
      if (!activeJobIdRef.current && !useFileStore.getState().processing) return;
      clearRequestTimer();
      clearStallTimer();
      clearJobEvidenceTimer();
      if (elapsedRef.current) clearInterval(elapsedRef.current);
      es.close();
      if (eventSourceRef.current === es) eventSourceRef.current = null;
      try {
        xhrRef.current?.abort();
      } catch (_e) {
        console.debug("Ignored xhr.abort error:", _e);
      }
      batchRunRef.current = null;
      setProgress(IDLE_PROGRESS);
      // The store write that threw may throw again, so each write gets its
      // own guard (#1890). The caller rethrows the original error, so a
      // teardown that breaks as well is reported here (#1812).
      const trackingFailed = tRef.current.errors.jobTrackingFailed;
      const teardownError = runEndWrites([
        clearActiveJob,
        () => setError(trackingFailed),
        () => setProcessing(false),
      ]);
      if (teardownError) {
        reportRunEndFailure(
          "Ending a pipeline run after a frame handling error failed",
          teardownError.cause,
        );
      }
      // Last, and it never throws.
      settleProcessingEntries(trackingFailed);
    },
    [
      clearRequestTimer,
      clearStallTimer,
      clearJobEvidenceTimer,
      clearActiveJob,
      settleProcessingEntries,
      setError,
      setProcessing,
    ],
  );

  // Ends a run whose kickoff threw before its request went out (#1821). No
  // XHR handler exists yet, so nothing else would ever end it: stop the
  // ticker, the stream and any batch closure, release the job and its cancel
  // handle, and fail every entry the kickoff reset. Each write gets its own
  // guard (#1814) and the entries go last. The caller rethrows the kickoff's
  // throw, which reaches Sentry through the global handler, so only a
  // teardown that breaks as well is reported here (#1812).
  const endRunAtStart = useCallback(
    (entryIds: ReadonlySet<string> | null = activeEntryIdsRef.current) => {
      clearRequestTimer();
      clearStallTimer();
      clearJobEvidenceTimer();
      if (elapsedRef.current) clearInterval(elapsedRef.current);
      if (eventSourceRef.current) {
        eventSourceRef.current.close();
        eventSourceRef.current = null;
      }
      batchRunRef.current = null;
      setProgress(IDLE_PROGRESS);
      const trackingFailed = tRef.current.errors.jobTrackingFailed;
      const teardownError = runEndWrites([
        clearActiveJob,
        () => setError(trackingFailed),
        () => setProcessing(false),
      ]);
      if (teardownError) {
        reportRunEndFailure("Ending a pipeline run after its start failed", teardownError.cause);
      }
      settleProcessingEntries(trackingFailed, entryIds);
    },
    [
      clearRequestTimer,
      clearStallTimer,
      clearJobEvidenceTimer,
      clearActiveJob,
      settleProcessingEntries,
      setError,
      setProcessing,
    ],
  );

  // Ends a kickoff that threw before it claimed the run refs (#1911). They
  // still belong to the run that holds them, so endRunAtStart would end
  // that run instead. Only claimed refs are a failed start's to tear down;
  // with no live run there is nothing to spare. Behind a live run the
  // kickoff has only reset outcome state and marked entries processing, so
  // it fails only the entries this start touched that the live run doesn't
  // own, and leaves the live run, its processing flag and its error slot
  // alone (a non-null setError also turns processing off). The caller
  // rethrows, so the start's throw is still reported.
  const endStartBeforeClaim = useCallback(
    (startEntryIds: ReadonlySet<string>) => {
      if (!activeJobIdRef.current) {
        endRunAtStart(startEntryIds);
        return;
      }
      const liveIds = activeEntryIdsRef.current;
      const orphanedIds = new Set([...startEntryIds].filter((id) => !liveIds?.has(id)));
      settleProcessingEntries(tRef.current.errors.jobTrackingFailed, orphanedIds);
    },
    [endRunAtStart, settleProcessingEntries],
  );

  const reconnectSSE = useCallback(
    (force = false) => {
      const jobId = activeJobIdRef.current;
      if (!jobId || storeWasReset()) return;
      if (
        !force &&
        eventSourceRef.current &&
        eventSourceRef.current.readyState === EventSource.OPEN
      ) {
        return;
      }

      if (eventSourceRef.current) {
        eventSourceRef.current.close();
        eventSourceRef.current = null;
      }

      try {
        const es = new EventSource(jobProgressUrl(jobId, progressUrlRef.current));
        eventSourceRef.current = es;
        if (asyncModeRef.current) resetStallTimer();

        es.onmessage = (event) => {
          if (eventSourceRef.current !== es) return;
          if (storeWasReset()) return;
          // Only an unparseable frame is ignorable. Everything past the parse
          // is our own handling, and a throw there must end the run (#1287).
          let data: ProgressFrame;
          try {
            data = resolveServerUrls(JSON.parse(event.data));
          } catch {
            return;
          }
          try {
            if (data.type === "heartbeat") {
              if (asyncModeRef.current) resetStallTimer();
              return;
            }
            if (data.type === "batch") {
              // Any batch frame proves the flow reached the server.
              sawJobEvidenceRef.current = true;
              clearJobEvidenceTimer();
              if (asyncModeRef.current) resetStallTimer();

              const frame = data as BatchProgressFrame;
              if (frame.status !== "completed" && frame.status !== "failed") {
                const pct =
                  frame.totalFiles > 0
                    ? UPLOAD_WEIGHT +
                      (frame.completedFiles / frame.totalFiles) * (100 - UPLOAD_WEIGHT)
                    : UPLOAD_WEIGHT;
                setProgress((prev) => ({
                  ...prev,
                  phase: "processing",
                  percent: pct,
                  stage: batchStageText(tRef.current, frame),
                }));
                return;
              }
              // In sync mode the XHR response owns settling: the terminal
              // frame always precedes the streamed ZIP.
              if (!asyncModeRef.current) return;
              clearRequestTimer();
              clearStallTimer();
              es.close();
              eventSourceRef.current = null;
              try {
                xhrRef.current?.abort();
              } catch (_e) {
                console.debug("Ignored xhr.abort error:", _e);
              }
              const run = batchRunRef.current;
              if (run) {
                run.onTerminal(frame);
              } else {
                // Unreachable by construction; fail visibly instead of
                // leaving the run in silent limbo.
                clearJobEvidenceTimer();
                if (elapsedRef.current) clearInterval(elapsedRef.current);
                const message = tRef.current.errors.processingInterrupted;
                setProgress(IDLE_PROGRESS);
                const teardownError = runEndWrites([
                  clearActiveJob,
                  () => setError(message),
                  () => setProcessing(false),
                ]);
                settleProcessingEntries(message);
                // The run has ended, so the catch below leaves it alone and
                // passes the throw on (#1890).
                if (teardownError) throw teardownError.cause;
              }
              return;
            }
            if (data.type !== "single") return;

            // Any single frame proves the flow reached the server.
            sawJobEvidenceRef.current = true;
            clearJobEvidenceTimer();
            if (asyncModeRef.current) resetStallTimer();

            // Ends the run on the server's word: a failed frame, or a
            // completed one with nothing to download.
            const endFailedRun = (message: string) => {
              clearRequestTimer();
              clearStallTimer();
              if (elapsedRef.current) clearInterval(elapsedRef.current);
              es.close();
              eventSourceRef.current = null;
              try {
                xhrRef.current?.abort();
              } catch (_e) {
                console.debug("Ignored xhr.abort error:", _e);
              }
              batchRunRef.current = null;
              setProgress(IDLE_PROGRESS);
              // Each write gets its own guard and the entries settle last, so
              // a write that throws can't leave the run at processing. The run
              // has ended by the time the throw reaches the catch below, which
              // passes it on (#1890).
              const teardownError = runEndWrites([
                clearActiveJob,
                () => setError(message),
                () => setProcessing(false),
              ]);
              settleProcessingEntries(message);
              if (teardownError) throw teardownError.cause;
            };

            if (data.phase === "complete") {
              // A result with nothing to download is the server's bug, the
              // twin of a sync 2xx body with no downloadUrl (#1740), so it
              // fails the run and gets reported (#1794). Checked before any
              // store write: a throw from those is still ours (#1287).
              let result: ProcessResult;
              try {
                result = checkToolResult<ProcessResult>(data.result);
              } catch (err) {
                reportMalformedResult(err, {});
                endFailedRun(tRef.current.errors.invalidServerResponse);
                return;
              }
              clearRequestTimer();
              clearStallTimer();
              if (elapsedRef.current) clearInterval(elapsedRef.current);
              es.close();
              eventSourceRef.current = null;
              // The SSE settles the run; a still-open sync POST must not
              // fire a late onerror/ontimeout over this result.
              try {
                xhrRef.current?.abort();
              } catch (_e) {
                console.debug("Ignored xhr.abort error:", _e);
              }
              const entryId = activeEntryIdRef.current;
              if (entryId) {
                useFileStore.getState().updateEntryById(entryId, {
                  processedUrl: result.downloadUrl,
                  processedPreviewUrl: result.previewUrl ?? null,
                  processedFilename: null,
                  status: "completed",
                  originalSize: result.originalSize,
                  processedSize: result.processedSize,
                  // What the steps reported, such as a missed compress target.
                  resultNotes: pickPipelineResultNotes(result),
                  ...(result.savedFileId && saveModeRef.current === "overwrite"
                    ? { serverFileId: result.savedFileId }
                    : {}),
                });
                if (result.savedFileId) {
                  useFileStore.getState().setLastSavedLibraryFileId(result.savedFileId);
                  useFileStore.getState().markClaimedById(entryId);
                }
              }
              clearActiveJob();
              batchRunRef.current = null;
              setProcessing(false);
              setProgress(IDLE_PROGRESS);
              return;
            }

            if (data.phase === "failed") {
              endFailedRun(failedFrameMessage(data, tRef.current.errors.processingFailedNoDetail));
              return;
            }

            if (typeof data.percent === "number") {
              const scaled = UPLOAD_WEIGHT + (data.percent / 100) * (100 - UPLOAD_WEIGHT);
              setProgress((prev) => ({
                ...prev,
                phase: "processing",
                percent: Math.max(prev.percent, scaled),
                stage: serverStageText(tRef.current, localeRef.current, data.stage),
              }));
            }
          } catch (err) {
            // A second throw from the teardown must not replace the root
            // cause, which is rethrown so it reaches the console and Sentry's
            // global handler instead of disappearing.
            try {
              failRunOnHandlerError(es);
            } catch (teardownErr) {
              console.error("SSE teardown after a frame handling error failed", teardownErr);
            }
            throw err;
          }
        };

        es.onerror = () => {
          if (storeWasReset()) return;
          if (!asyncModeRef.current) {
            es.close();
            if (eventSourceRef.current === es) {
              eventSourceRef.current = null;
            }
          }
        };
      } catch {
        // EventSource creation failed
      }
    },
    [
      clearRequestTimer,
      clearStallTimer,
      clearJobEvidenceTimer,
      clearActiveJob,
      failRunOnHandlerError,
      resetStallTimer,
      settleProcessingEntries,
      setError,
      setProcessing,
      storeWasReset,
    ],
  );

  useEffect(() => {
    reconnectSSERef.current = reconnectSSE;
  }, [reconnectSSE]);

  // The cleanup of the effect below aborts the request and closes the stream,
  // which ends the run. It has to settle it too: left alone the store sits at
  // `processing` for good, and leaving /automate mid-run leaves the server job
  // running (#2634, mirroring #2125). A ref, so the cleanup runs the closures
  // committed for the run it is stopping, not whatever the next render brings.
  const settleStoppedRunRef = useRef<() => void>(() => {});
  useEffect(() => {
    settleStoppedRunRef.current = () => {
      if (!activeJobIdRef.current) return;
      // A store that no longer carries the run (Clear all, a reset, or a newer
      // run started after an unmounted settling batch) has nothing left to
      // settle, and an error written now would land on whatever the user does
      // next (#2748).
      if (storeWasReset()) return;
      clearRequestTimer();
      // The job outlives its observer: the request and stream are gone, and so
      // is the handle that would cancel it. Ask the server to stop it before
      // clearing the job id.
      void cancelCurrentJob().catch((err) => {
        if (err instanceof CancelRefusedError) return;
        reportRunEndFailure("Ending a pipeline run after its panel unmounted failed", err);
      });
      const batchRun = batchRunRef.current;
      if (batchRun) {
        // failRun rethrows a teardown error by design, for callers in a timer.
        // Out of an effect cleanup it would reach the app's error boundary.
        try {
          if (batchRun.abandon(t.errors.runInterrupted)) {
            return;
          }
        } catch (cause) {
          reportRunEndFailure("Ending a pipeline run after its panel unmounted failed", cause);
          // failRun got as far as clearing the job: the run is over.
          if (!activeJobIdRef.current) return;
        }
      }
      const teardownError = runEndWrites([
        clearActiveJob,
        () => setError(t.errors.runInterrupted),
        () => setProcessing(false),
        () => settleProcessingEntries(t.errors.runInterrupted),
      ]);
      if (teardownError) {
        reportRunEndFailure(
          "Ending a pipeline run after its panel unmounted failed",
          teardownError.cause,
        );
      }
    };
  });

  // Reconnect SSE when tab becomes visible again (mobile tab recovery)
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState !== "visible") return;
      if (!activeJobIdRef.current) return;
      if (storeWasReset()) return;
      if (eventSourceRef.current && eventSourceRef.current.readyState === EventSource.OPEN) {
        return;
      }
      setTimeout(() => reconnectSSERef.current(), 500);
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      if (elapsedRef.current) clearInterval(elapsedRef.current);
      if (eventSourceRef.current) eventSourceRef.current.close();
      if (xhrRef.current) {
        try {
          xhrRef.current.abort();
        } catch (_e) {
          console.debug("Ignored xhr.abort error:", _e);
        }
      }
      if (requestTimerRef.current) clearTimeout(requestTimerRef.current);
      if (stallTimerRef.current) clearTimeout(stallTimerRef.current);
      if (jobEvidenceTimerRef.current) clearTimeout(jobEvidenceTimerRef.current);
      settleStoppedRunRef.current();
    };
  }, [storeWasReset]);

  const processSingle = useCallback(
    (file: File, steps: PipelineStep[]) => {
      const capturedIndex = useFileStore.getState().selectedIndex;
      const capturedEntryId = useFileStore.getState().entries[capturedIndex]?.id ?? null;
      const runEntryIds = new Set(capturedEntryId ? [capturedEntryId] : []);

      // Everything up to the send runs before any XHR handler exists, so a
      // throw here (a store listener, settings JSON.stringify can't encode)
      // has no exit to end the run but this one (#1821). Until the claim,
      // the run refs belong to whichever run holds them (#1911).
      let claimed = false;
      try {
        setError(null);
        useFileStore.getState().updateEntry(capturedIndex, {
          processedUrl: null,
          processedPreviewUrl: null,
          processedFilename: null,
          processedSize: null,
          resultNotes: null,
          status: "processing",
          error: null,
        });

        const clientJobId = generateId();
        activeJobIdRef.current = clientJobId;
        claimed = true;
        activeEntryIdRef.current = capturedEntryId;
        activeEntryIdsRef.current = runEntryIds;
        saveModeRef.current = useFileStore.getState().librarySaveMode;
        if (useFileStore.getState().lastSavedLibraryFileId !== null) {
          useFileStore.getState().setLastSavedLibraryFileId(null);
        }

        setProcessing(true);
        setProgress({ phase: "uploading", percent: 0, elapsed: 0 });
        // A stale evidence timer from a previous degraded run must not fire
        // into this run, and evidence never carries across runs.
        clearRequestTimer();
        clearJobEvidenceTimer();
        sawJobEvidenceRef.current = false;
        asyncModeRef.current = false;
        progressUrlRef.current = null;
        canceledByUserRef.current = false;
        batchRunRef.current = null;

        const startTime = Date.now();
        if (elapsedRef.current) clearInterval(elapsedRef.current);
        elapsedRef.current = setInterval(() => {
          if (activeJobIdRef.current !== clientJobId || storeWasReset()) return;
          setProgress((prev) => ({
            ...prev,
            elapsed: Math.floor((Date.now() - startTime) / 1000),
          }));
        }, 1000);

        // Arm the ProgressCard cancel button for the whole run (#771); every
        // settle path disarms it through clearActiveJob.
        setActiveJob(clientJobId, cancelCurrentJob);

        // Open SSE for real-time progress from the server
        reconnectSSE(true);

        const pipeline = {
          steps: steps.map((s) => ({ toolId: s.toolId, settings: s.settings })),
        };

        const formData = new FormData();
        formData.append("file", file);
        formData.append("pipeline", JSON.stringify(pipeline));
        formData.append("clientJobId", clientJobId);

        const xhr = new XMLHttpRequest();
        xhrRef.current = xhr;

        // The server holds this response for up to its 10-minute sync wait and
        // then answers 202; a client wall-clock cap would always fire first,
        // turning every legitimately long pipeline into a spurious degrade.
        // An upload stall watchdog bounds silent uploads (#3871), and the SSE
        // settle plus the evidence and stall timers own liveness once the body
        // is sent.
        xhr.timeout = 0;

        let uploadedFully = false;
        let lastUploadedBytes = 0;
        const fireUploadStallTimeout = () => {
          requestTimerRef.current = null;
          if (xhrRef.current !== xhr || activeJobIdRef.current !== clientJobId) return;
          try {
            xhr.abort();
          } catch (_e) {
            console.debug("Ignored xhr.abort error:", _e);
          }
          xhr.ontimeout?.(new ProgressEvent("timeout"));
        };
        const armUploadStallTimer = () => {
          clearRequestTimer();
          requestTimerRef.current = setTimeout(fireUploadStallTimeout, UPLOAD_STALL_TIMEOUT_MS);
        };

        xhr.upload.onprogress = (event) => {
          if (xhrRef.current !== xhr || activeJobIdRef.current !== clientJobId || storeWasReset()) {
            return;
          }
          if (event.loaded > lastUploadedBytes) {
            lastUploadedBytes = event.loaded;
            if (!uploadedFully) {
              armUploadStallTimer();
            }
          }
          if (event.lengthComputable) {
            // Firefox fires upload.onload only once the response starts, so the
            // final progress event also counts as the body having left the
            // browser (#2136, #2240).
            if (event.loaded >= event.total) {
              if (!uploadedFully) {
                uploadedFully = true;
                clearRequestTimer();
                if (!eventSourceRef.current) reconnectSSE(true);
              }
            }
            const uploadPercent = (event.loaded / event.total) * UPLOAD_WEIGHT;
            setProgress((prev) => {
              if (prev.phase !== "uploading") return prev;
              return { ...prev, percent: uploadPercent };
            });
          }
        };

        xhr.upload.onload = () => {
          if (xhrRef.current !== xhr || activeJobIdRef.current !== clientJobId || storeWasReset()) {
            return;
          }
          uploadedFully = true;
          clearRequestTimer();
          if (!eventSourceRef.current) reconnectSSE(true);
          setProgress((prev) =>
            prev.phase === "processing"
              ? prev
              : {
                  ...prev,
                  phase: "processing",
                  percent: UPLOAD_WEIGHT,
                  stage: tRef.current.tools.processing.stageProcessing,
                },
          );
        };

        // A dead response after a finished upload does not mean a dead flow:
        // the pipeline keeps running under clientJobId and the terminal single
        // frame carries the full result (#766, mirroring #722).
        const degradeToAsync = (trigger: DegradeTrigger) => {
          if (!uploadedFully || activeJobIdRef.current !== clientJobId) return false;
          clearRequestTimer();
          asyncModeRef.current = true;
          trackDegrade(trigger, false);
          reconnectSSE(true);
          resetStallTimer();
          if (!sawJobEvidenceRef.current) {
            startJobEvidenceTimer();
          }
          return true;
        };

        // Every sync exit but a result handling error ends the run here, so
        // none of them can stop halfway (#1890, the pipeline twin of #1791).
        // clearActiveJob goes first because it nulls the run's refs before its
        // own store write, each write gets its own guard, and the entry
        // settles last. Returns the first teardown error, for the caller to
        // rethrow once the run is over.
        const endSyncRun = (failure: string | null): { cause: unknown } | null => {
          clearRequestTimer();
          setProgress(IDLE_PROGRESS);
          const teardownError = runEndWrites([
            clearActiveJob,
            ...(failure !== null ? [() => setError(failure)] : []),
            () => setProcessing(false),
          ]);
          if (failure !== null) settleProcessingEntries(failure, runEntryIds);
          return teardownError;
        };

        xhr.onload = () => {
          if (xhrRef.current !== xhr || activeJobIdRef.current !== clientJobId) return;
          clearRequestTimer();
          if (storeWasReset()) return;

          if (xhr.status === 202) {
            // The server's sync wait expired while the flow keeps running;
            // ride the SSE to the terminal frame. Force a fresh source: a
            // sync-mode SSE error during the wait nulls the ref.
            progressUrlRef.current =
              progressUrlFromResponseText(xhr.responseText) ?? progressUrlRef.current;
            asyncModeRef.current = true;
            reconnectSSE(true);
            resetStallTimer();
            return;
          }

          // An unparseable 5xx body is an intermediary answering for a dead
          // sync wait, not the app (app 5xx always carries JSON).
          if (xhr.status >= 500) {
            let appSpoke = true;
            try {
              JSON.parse(xhr.responseText);
            } catch {
              appSpoke = false;
            }
            if (!appSpoke && degradeToAsync(`http-${xhr.status}`)) {
              return;
            }
          }

          if (elapsedRef.current) clearInterval(elapsedRef.current);
          if (eventSourceRef.current) {
            eventSourceRef.current.close();
            eventSourceRef.current = null;
          }

          let failure: string | null = null;
          // Only a body that isn't a result is the server's fault, and it gets
          // reported: the user sees it, so Sentry should too (#1740). A throw
          // while writing a good result is our own store failing, which must
          // not read as "Invalid response" and must still surface (#1354, the
          // sync twin of #1287).
          let handlingError: { cause: unknown } | null = null;
          if (xhr.status >= 200 && xhr.status < 300) {
            let result: ProcessResult | null = null;
            try {
              result = parseResultBody<ProcessResult>(xhr.responseText);
            } catch (err) {
              failure = t.errors.invalidServerResponse;
              reportMalformedResult(err, { status: xhr.status });
            }
            if (result) {
              try {
                if (capturedEntryId) {
                  useFileStore.getState().updateEntryById(capturedEntryId, {
                    processedUrl: result.downloadUrl,
                    processedPreviewUrl: result.previewUrl ?? null,
                    processedFilename: null,
                    status: "completed",
                    originalSize: result.originalSize,
                    processedSize: result.processedSize,
                    resultNotes: pickPipelineResultNotes(result),
                    ...(result.savedFileId && saveModeRef.current === "overwrite"
                      ? { serverFileId: result.savedFileId }
                      : {}),
                  });
                  if (result.savedFileId) {
                    useFileStore.getState().setLastSavedLibraryFileId(result.savedFileId);
                    useFileStore.getState().markClaimedById(capturedEntryId);
                  }
                }
              } catch (cause) {
                handlingError = { cause };
              }
            }
          } else {
            let message: string;
            let errorBody: unknown;
            try {
              const body = JSON.parse(xhr.responseText);
              errorBody = body;
              // The route marks a canceled run structurally (#771); keying on
              // the marker instead of the error text keeps the single and
              // batch paths agreeing on what a cancel looks like.
              if ((body as { canceled?: boolean } | null)?.canceled === true) {
                message = "Canceled";
              } else {
                const code = (body as { code?: unknown } | null)?.code;
                const parsed = parseApiError(
                  body,
                  xhr.status,
                  format(t.errors.processingFailedWithStatus, { status: xhr.status }),
                );
                if (typeof parsed === "object" && parsed.type === "feature_not_installed") {
                  message = featureNotInstalledMessage(t, parsed);
                } else if (typeof parsed === "object" && parsed.type === "feature_incompatible") {
                  message = featureIncompatibleMessage(t, parsed);
                } else {
                  // A coded 5xx from a finished job carries server English;
                  // translate it like the SSE path does (#6441).
                  message =
                    translatedCodeMessage(
                      t,
                      typeof code === "string" ? code : undefined,
                      xhr.status,
                    ) ??
                    serverDetailMessage(
                      parsed as string,
                      format(t.errors.processingFailedWithStatus, { status: xhr.status }),
                    );
                }
              }
            } catch {
              message = format(t.errors.processingFailedWithStatus, { status: xhr.status });
            }
            if (xhr.status === 413) message = fileTooLargeMessage(t, errorBody);
            failure = message;
          }

          if (handlingError) {
            // The run is over whatever threw. A second throw from the teardown
            // must not replace the root cause; the settle goes last and logs
            // rather than throws.
            // clearActiveJob goes first because it nulls the run's refs before
            // its own store write, and each write gets its own guard: a store
            // listener that throws on every write would otherwise stop the
            // teardown at the first one and leave the cancel handle armed.
            // Only the root cause is rethrown, so the teardown's own first
            // break is reported here, once for the run (#1812).
            setProgress(IDLE_PROGRESS);
            let teardownError: { cause: unknown } | null = null;
            for (const step of [
              clearActiveJob,
              () => setError(t.errors.jobTrackingFailed),
              () => setProcessing(false),
            ]) {
              try {
                step();
              } catch (teardownErr) {
                console.error("Ending the run after a result handling error failed", teardownErr);
                teardownError ??= { cause: teardownErr };
              }
            }
            if (teardownError) {
              reportRunEndFailure(
                "Ending a pipeline run after a result handling error failed",
                teardownError.cause,
              );
            }
            settleProcessingEntries(t.errors.jobTrackingFailed, runEntryIds);
            throw handlingError.cause;
          }

          const teardownError = endSyncRun(failure);
          if (teardownError) throw teardownError.cause;
        };

        xhr.onerror = () => {
          // Settled runs and successor runs must not be touched by late socket
          // events (#722 run-identity guard).
          if (xhrRef.current !== xhr || activeJobIdRef.current !== clientJobId) return;
          clearRequestTimer();
          if (storeWasReset()) return;
          if (degradeToAsync("socket")) return;
          clearStallTimer();
          if (elapsedRef.current) clearInterval(elapsedRef.current);
          if (eventSourceRef.current) {
            eventSourceRef.current.close();
            eventSourceRef.current = null;
          }
          const teardownError = endSyncRun(t.errors.processingInterrupted);
          if (teardownError) throw teardownError.cause;
        };

        xhr.ontimeout = () => {
          if (xhrRef.current !== xhr || activeJobIdRef.current !== clientJobId) return;
          clearRequestTimer();
          if (storeWasReset()) return;
          if (degradeToAsync("timeout")) return;
          clearStallTimer();
          if (elapsedRef.current) clearInterval(elapsedRef.current);
          if (eventSourceRef.current) {
            eventSourceRef.current.close();
            eventSourceRef.current = null;
          }
          const teardownError = endSyncRun(t.errors.uploadTimeout);
          if (teardownError) throw teardownError.cause;
        };

        xhr.open("POST", appUrl("/api/v1/pipeline/execute"));
        formatHeaders().forEach((value, key) => {
          xhr.setRequestHeader(key, value);
        });
        armUploadStallTimer();
        xhr.send(formData);
      } catch (cause) {
        if (claimed) endRunAtStart(runEntryIds);
        else endStartBeforeClaim(runEntryIds);
        throw cause;
      }
    },
    [
      setProcessing,
      endRunAtStart,
      endStartBeforeClaim,
      setError,
      setActiveJob,
      cancelCurrentJob,
      clearActiveJob,
      clearJobEvidenceTimer,
      clearRequestTimer,
      clearStallTimer,
      reconnectSSE,
      resetStallTimer,
      settleProcessingEntries,
      startJobEvidenceTimer,
      storeWasReset,
      trackDegrade,
      t,
    ],
  );

  const processAll = useCallback(
    async (files: File[], steps: PipelineStep[]) => {
      if (files.length === 0) {
        setError(t.errors.noFilesSelected);
        return;
      }
      if (files.length === 1) {
        processSingle(files[0], steps);
        return;
      }

      const { updateEntry, updateEntryById, setBatchZip } = useFileStore.getState();
      const priorEntries = useFileStore.getState().entries;
      const capturedEntryIds = priorEntries.map((entry) => entry.id);
      const runEntryIds = new Set(capturedEntryIds);

      // Everything up to the send runs before any XHR handler exists, so a
      // throw here (a store listener, settings JSON.stringify can't encode)
      // has no exit to end the run but this one (#1821). Until the claim,
      // the run refs belong to whichever run holds them (#1911).
      let claimed = false;
      try {
        setError(null);
        useFileStore.getState().clearBatchZip();
        // Mirror processSingle's reset for every entry this batch sends: an
        // earlier run's result must not survive into this one, or a batch that
        // fails leaves it on screen as if this run produced it (#1699). Each
        // entry sits at "processing" until the ZIP settles it or a failure
        // exit sweeps it. Blob URLs are results an earlier batch unpacked from
        // its ZIP and nothing else holds them; a single run's server URL is
        // not ours to revoke.
        for (let i = 0; i < priorEntries.length; i++) {
          const staleUrl = priorEntries[i]?.processedUrl;
          if (staleUrl?.startsWith("blob:")) URL.revokeObjectURL(staleUrl);
          updateEntry(i, {
            processedUrl: null,
            processedPreviewUrl: null,
            processedFilename: null,
            processedSize: null,
            resultNotes: null,
            status: "processing",
            error: null,
          });
        }

        const clientJobId = generateId();
        activeJobIdRef.current = clientJobId;
        claimed = true;
        activeEntryIdRef.current = null;
        activeEntryIdsRef.current = runEntryIds;
        if (useFileStore.getState().lastSavedLibraryFileId !== null) {
          useFileStore.getState().setLastSavedLibraryFileId(null);
        }

        setProcessing(true);
        setProgress({ phase: "uploading", percent: 0, elapsed: 0 });
        clearRequestTimer();
        clearJobEvidenceTimer();
        sawJobEvidenceRef.current = false;
        asyncModeRef.current = false;
        progressUrlRef.current = null;
        canceledByUserRef.current = false;

        const startTime = Date.now();
        if (elapsedRef.current) clearInterval(elapsedRef.current);
        elapsedRef.current = setInterval(() => {
          if (activeJobIdRef.current !== clientJobId || storeWasReset()) return;
          setProgress((prev) => ({
            ...prev,
            elapsed: Math.floor((Date.now() - startTime) / 1000),
          }));
        }, 1000);

        // Arm the ProgressCard cancel button for the whole run (#771).
        setActiveJob(clientJobId, cancelCurrentJob);

        // Stops everything that could still act on the run: its timers, its
        // stream and its batch closure. No store writes.
        const releaseRun = () => {
          clearRequestTimer();
          clearJobEvidenceTimer();
          clearStallTimer();
          if (elapsedRef.current) clearInterval(elapsedRef.current);
          if (eventSourceRef.current) {
            eventSourceRef.current.close();
            eventSourceRef.current = null;
          }
          batchRunRef.current = null;
          setProgress(IDLE_PROGRESS);
        };

        // Tear down the run without touching the outcome state; callers set
        // the result first. Each write gets its own guard, and the first throw
        // is returned for the caller to rethrow (#1890).
        const finishRun = () => {
          releaseRun();
          return runEndWrites([clearActiveJob, () => setProcessing(false)]);
        };

        // Each write gets its own guard, so one that throws can't skip the
        // rest (#1890). Last, after the run-level teardown, the entries the
        // ZIP never settled: the sweep leaves a settled one and its own error
        // alone, and logs instead of throwing, so a broken store write can't
        // keep the run at processing (#1699, the batch side of #1352). The
        // first throw is rethrown once the run is over.
        const failRun = (message: string) => {
          releaseRun();
          const teardownError = runEndWrites([
            clearActiveJob,
            () => setError(message),
            () => setProcessing(false),
          ]);
          settleProcessingEntries(message, runEntryIds);
          if (teardownError) throw teardownError.cause;
        };

        // A ZIP that won't unpack fails the run here, once, logged and
        // reported by unpackBatchZip (#1805). Anything else that throws is our
        // own code, and settleOrFail handles it.
        // Set once a ZIP is in hand or being fetched: the run then finishes on
        // its own, so an unmounted panel must not fail it and throw the
        // results away (#2634, mirroring #2125).
        let settling = false;
        const settleFromZip = async (
          zipBlob: Blob,
          fileResults: Record<string, string>,
          fileNotes: Record<string, unknown>,
          status?: number,
        ) => {
          settling = true;
          const entriesCount = useFileStore.getState().entries.length;
          // #1240: Unpacking a massive ZIP into memory fails the client with RangeError.
          // Above a threshold, skip extraction and just keep the ZIP as the batch result.
          const skipExtraction = entriesCount >= 100 || zipBlob.size > 50 * 1024 * 1024;
          let extracted: Record<string, Uint8Array> | null = null;

          if (!skipExtraction) {
            extracted = await unpackBatchZip(zipBlob, { status });
            // The unpack awaits: a cancel or a newer run may have ended this
            // one meanwhile, and its writes would land on that run's state.
            if (activeJobIdRef.current !== clientJobId) return;
            if (storeWasReset()) return;
            if (!extracted) {
              failRun(t.errors.batchFailed);
              return;
            }
          } else {
            // Still need to respect cancel across the async tick
            await new Promise((r) => setTimeout(r, 0));
            if (activeJobIdRef.current !== clientJobId) return;
            if (storeWasReset()) return;
          }

          // Only a ZIP that opened (or skipped unpacking) is kept as the batch's download.
          setBatchZip(zipBlob, "batch-pipeline.zip");

          for (let i = 0; i < capturedEntryIds.length; i++) {
            const entryId = capturedEntryIds[i];
            if (!useFileStore.getState().entries.some((entry) => entry.id === entryId)) continue;
            const processedName = fileResults[String(i)];
            if (processedName && (skipExtraction || extracted?.[processedName])) {
              let processedUrl = null;
              let processedSize = null;

              if (extracted?.[processedName]) {
                const blob = new Blob([extracted[processedName] as BlobPart]);
                processedUrl = URL.createObjectURL(blob);
                processedSize = blob.size;
              }

              updateEntryById(entryId, {
                processedUrl,
                processedFilename: processedName,
                processedSize,
                // What the file's steps reported, such as a missed compress
                // target (#1374). A note shared by every file arrives once,
                // under FILE_NOTES_ALL_FILES.
                resultNotes: pickResultNotes(
                  fileNotes[String(i)] ?? fileNotes[FILE_NOTES_ALL_FILES],
                ),
                status: "completed",
                error: null,
              });
            } else {
              // After a user cancel, a missing result is the cancel doing its
              // job, not a lookup failure (#771).
              updateEntryById(entryId, {
                resultNotes: null,
                // No result for this file, so none may show: the pane's failure
                // card only renders without a processedUrl (#1699).
                processedUrl: null,
                processedPreviewUrl: null,
                status: "failed",
                error: canceledByUserRef.current ? "Canceled" : t.errors.fileNotFoundInBatch,
              });
            }
          }

          const teardownError = finishRun();
          // Every entry has settled, so settleOrFail passes this on to the
          // global handler instead of failing the run.
          if (teardownError) throw teardownError.cause;
        };

        // A throw while settling is our own code (a store write, the fflate
        // chunk), not the answer. It fails the run unless every entry already
        // settled, which means the teardown at the end threw and the outcome
        // on screen is the real one. Then it's rethrown, so it reaches the
        // console and Sentry's global handler instead of disappearing (#1805).
        const settleOrFail = async (
          zipBlob: Blob,
          fileResults: Record<string, string>,
          fileNotes: Record<string, unknown>,
          status?: number,
        ) => {
          try {
            await settleFromZip(zipBlob, fileResults, fileNotes, status);
          } catch (cause) {
            const unsettled = useFileStore
              .getState()
              .entries.some((entry) => runEntryIds.has(entry.id) && entry.status === "processing");
            if (activeJobIdRef.current === clientJobId && !storeWasReset() && unsettled) {
              try {
                failRun(t.errors.batchFailed);
              } catch (teardownErr) {
                // Only the root cause is rethrown, so this one is reported
                // here (#1812).
                console.error("Failing the batch after a settle error failed", teardownErr);
                reportRunEndFailure(
                  "Failing a pipeline batch after a settle error failed",
                  teardownErr,
                );
              }
            }
            throw cause;
          }
        };

        // A degraded run settles here: download the durable ZIP the terminal
        // frame points at. Only the download is retried, because the reason
        // we are on this path is that the network just proved flaky; a ZIP
        // that arrived and won't settle fails once, without blaming the
        // network (#1805).
        const downloadAndSettle = async (result: Record<string, unknown>) => {
          settling = true;
          const url = serverUrl(String(result.downloadUrl));
          const fileResults = (result.fileResults ?? {}) as Record<string, string>;
          let refusedStatus: number | null = null;
          let zipBlob: Blob | null = null;
          for (let attempt = 0; attempt < 3 && !zipBlob; attempt++) {
            if (activeJobIdRef.current !== clientJobId) return;
            if (storeWasReset()) return;
            try {
              const res = await fetch(url, { headers: formatHeaders() });
              // A 4xx is deterministic: retrying cannot help, and the message
              // must not blame the network. It fails the run outside this try,
              // so a throw from failRun's teardown isn't swallowed as a retry
              // (#1890, the twin of the tool hook's #1814).
              if (res.status >= 400 && res.status < 500) {
                refusedStatus = res.status;
                break;
              }
              if (!res.ok) throw new Error(`Batch download failed: ${res.status}`);
              zipBlob = await res.blob();
            } catch {
              if (attempt < 2) {
                await new Promise((resolve) => setTimeout(resolve, attempt === 0 ? 2_000 : 5_000));
              }
            }
          }
          if (activeJobIdRef.current !== clientJobId) return;
          if (storeWasReset()) return;
          if (refusedStatus !== null) {
            failRun(
              refusedStatus === 404
                ? t.errors.resultNoLongerAvailable
                : t.errors.batchDownloadFailed,
            );
            return;
          }
          if (!zipBlob) {
            failRun(t.errors.processingInterrupted);
            return;
          }
          await settleOrFail(zipBlob, fileResults, asNotesMap(result.fileNotes));
        };

        batchRunRef.current = {
          abandon: (message) => {
            if (activeJobIdRef.current !== clientJobId) return false;
            if (settling) return true;
            failRun(message);
            return true;
          },
          onTerminal: (frame) => {
            if (activeJobIdRef.current !== clientJobId) return;
            if (storeWasReset()) return;
            if (
              frame.status === "completed" &&
              frame.result &&
              typeof frame.result.downloadUrl === "string"
            ) {
              void downloadAndSettle(frame.result);
              return;
            }
            if (frame.status === "completed") {
              // No durable result to recover from: the ZIP only ever existed
              // on the response this run lost.
              failRun(t.errors.processingInterrupted);
              return;
            }
            // Replay-synthesized failures carry their message in a blank-name
            // errors entry (packaging failure, expired result).
            const syntheticError = frame.errors?.find((e) => e.filename === "")?.error;
            failRun(
              syntheticError ??
                (frame.totalFiles > 0 && frame.failedFiles >= frame.totalFiles
                  ? t.errors.allFilesFailed
                  : t.errors.batchFailed),
            );
          },
        };

        // Open SSE before the upload; the unified handler also gives batch
        // runs the visibility-change recovery path.
        reconnectSSE(true);

        const pipeline = {
          steps: steps.map((s) => ({ toolId: s.toolId, settings: s.settings })),
        };

        const formData = new FormData();
        for (const file of files) formData.append("file", file);
        formData.append("pipeline", JSON.stringify(pipeline));
        formData.append("clientJobId", clientJobId);

        const xhr = new XMLHttpRequest();
        xhrRef.current = xhr;
        xhr.responseType = "blob";
        // Pipeline batches legitimately hold the sync response for many
        // minutes; an upload stall watchdog bounds silent uploads (#3871), and
        // the stall and evidence timers own liveness once the body is sent.
        xhr.timeout = 0;

        let uploadedFully = false;
        let lastUploadedBytes = 0;
        const fireUploadStallTimeout = () => {
          requestTimerRef.current = null;
          if (xhrRef.current !== xhr || activeJobIdRef.current !== clientJobId) return;
          try {
            xhr.abort();
          } catch (_e) {
            console.debug("Ignored xhr.abort error:", _e);
          }
          xhr.ontimeout?.(new ProgressEvent("timeout"));
        };
        const armUploadStallTimer = () => {
          clearRequestTimer();
          requestTimerRef.current = setTimeout(fireUploadStallTimeout, UPLOAD_STALL_TIMEOUT_MS);
        };

        xhr.upload.onprogress = (event) => {
          if (xhrRef.current !== xhr || activeJobIdRef.current !== clientJobId || storeWasReset()) {
            return;
          }
          if (event.loaded > lastUploadedBytes) {
            lastUploadedBytes = event.loaded;
            if (!uploadedFully) {
              armUploadStallTimer();
            }
          }
          if (event.lengthComputable) {
            // Firefox fires upload.onload only once the response starts, so the
            // final progress event also counts as the body having left the
            // browser (#2136, #2240).
            if (event.loaded >= event.total) {
              if (!uploadedFully) {
                uploadedFully = true;
                clearRequestTimer();
                if (!eventSourceRef.current) reconnectSSE(true);
              }
            }
            const uploadPercent = (event.loaded / event.total) * UPLOAD_WEIGHT;
            setProgress((prev) => {
              if (prev.phase !== "uploading") return prev;
              return { ...prev, percent: uploadPercent };
            });
          }
        };

        xhr.upload.onload = () => {
          if (xhrRef.current !== xhr || activeJobIdRef.current !== clientJobId || storeWasReset()) {
            return;
          }
          uploadedFully = true;
          clearRequestTimer();
          if (!eventSourceRef.current) reconnectSSE(true);
          setProgress((prev) =>
            prev.phase === "processing"
              ? prev
              : {
                  ...prev,
                  phase: "processing",
                  percent: UPLOAD_WEIGHT,
                  stage: tRef.current.tools.processing.stageProcessing,
                },
          );
        };

        const degradeToAsync = (trigger: DegradeTrigger) => {
          if (!uploadedFully || activeJobIdRef.current !== clientJobId) return false;
          clearRequestTimer();
          asyncModeRef.current = true;
          trackDegrade(trigger, true);
          reconnectSSE(true);
          resetStallTimer();
          if (!sawJobEvidenceRef.current) {
            startJobEvidenceTimer();
          }
          return true;
        };

        xhr.onload = () => {
          if (xhrRef.current !== xhr || activeJobIdRef.current !== clientJobId) return;
          clearRequestTimer();
          if (storeWasReset()) return;

          if (xhr.status === 202) {
            asyncModeRef.current = true;
            let capture: Promise<void> | null = null;
            try {
              progressUrlRef.current =
                progressUrlFromResponseText(xhr.responseText) ?? progressUrlRef.current;
            } catch {
              // responseType is blob for batches, so responseText is unreadable.
              const body = xhr.response;
              if (body && typeof (body as Blob).text === "function") {
                capture = (body as Blob)
                  .text()
                  .then((text) => {
                    progressUrlRef.current =
                      progressUrlFromResponseText(text) ?? progressUrlRef.current;
                  })
                  .catch(() => {});
              }
            }
            resetStallTimer();
            if (capture) {
              void capture.finally(() => {
                if (activeJobIdRef.current !== clientJobId) return;
                reconnectSSE(true);
              });
            } else {
              reconnectSSE(true);
            }
            return;
          }

          if (xhr.status >= 200 && xhr.status < 300) {
            const fileResults = parseFileResultsHeader(xhr.getResponseHeader("X-File-Results"), {
              status: xhr.status,
            });
            // A header that was present but unreadable is not "no results":
            // settling from an empty map would mark every file "not found in
            // batch results" and hide the real failure (#4045). A canceled run
            // keeps its cancel outcome, so it falls through and settles every
            // entry as "Canceled" (#4096).
            if (fileResults === null && !canceledByUserRef.current) {
              failRun(t.errors.batchFailed);
              return;
            }
            // Absent on servers from before #1374, which is no notes.
            const fileNotes = parseFileNotesHeader(xhr.getResponseHeader("X-File-Notes"));
            void settleOrFail(xhr.response as Blob, fileResults ?? {}, fileNotes, xhr.status);
            return;
          }

          void (async () => {
            let text = "";
            try {
              text = await (xhr.response instanceof Blob
                ? xhr.response.text()
                : Promise.resolve(String(xhr.response ?? "")));
            } catch {
              // Unreadable body; fall through to the status-based handling.
            }
            if (activeJobIdRef.current !== clientJobId) return;
            if (storeWasReset()) return;
            let errorMsg: string;
            // Only the parse sits in this try: failRun runs after it, so a
            // throw from its teardown can't land in the catch and fail the
            // run a second time (#1890), and post-parse formatting cannot
            // misread a JSON 5xx as an intermediary HTML error page (#3985).
            let body: unknown;
            let parsedJson = true;
            try {
              body = JSON.parse(text);
            } catch {
              parsedJson = false;
            }
            if (!parsedJson) {
              // An unparseable 5xx body is an intermediary answering for a
              // dead sync wait, not the app.
              if (xhr.status >= 500 && degradeToAsync(`http-${xhr.status}`)) {
                return;
              }
              errorMsg = format(t.errors.batchFailedWithStatus, { status: xhr.status });
            } else if (!body || typeof body !== "object" || Array.isArray(body)) {
              errorMsg = format(t.errors.batchFailedWithStatus, { status: xhr.status });
            } else {
              const record = body as Record<string, unknown>;
              // The route marks a canceled batch structurally (#771); the
              // per-file error list would otherwise read as a failure report.
              // A body with its own code (ENGINE_UNAVAILABLE when every file
              // failed on a missing engine) carries the batch's reason and hint;
              // the per-file list would hide the hint behind a count (#1432).
              const coded = typeof record.code === "string" && record.code.length > 0;
              const errors = Array.isArray(record.errors) ? record.errors : null;
              const firstError =
                errors && errors.length > 0
                  ? (errors[0] as { error?: unknown } | null)?.error
                  : undefined;
              if (record.canceled === true) {
                errorMsg = "Canceled";
              } else if (
                !coded &&
                errors &&
                typeof firstError === "string" &&
                firstError.length > 0
              ) {
                // Show the first file's step-level error (all files typically fail at the same step)
                errorMsg =
                  firstError === "Internal server error"
                    ? t.errors.batchFailed
                    : serverDetailMessage(firstError, t.errors.batchFailed);
                if (errors.length > 1) {
                  errorMsg += format(plural(errors.length, t.errors.filesFailedSuffix, locale), {
                    count: errors.length,
                  });
                }
              } else {
                const parsed = parseApiError(
                  record,
                  xhr.status,
                  format(t.errors.processingFailedWithStatus, { status: xhr.status }),
                );
                if (typeof parsed === "object" && parsed.type === "feature_not_installed") {
                  errorMsg = featureNotInstalledMessage(t, parsed);
                } else if (typeof parsed === "object" && parsed.type === "feature_incompatible") {
                  errorMsg = featureIncompatibleMessage(t, parsed);
                } else {
                  errorMsg =
                    translatedCodeMessage(
                      t,
                      typeof record.code === "string" ? record.code : undefined,
                      xhr.status,
                    ) ??
                    serverDetailMessage(
                      parsed as string,
                      format(t.errors.processingFailedWithStatus, { status: xhr.status }),
                    );
                }
              }
            }
            if (xhr.status === 413) errorMsg = fileTooLargeMessage(t, parsedJson ? body : null);
            failRun(errorMsg);
          })();
        };

        xhr.onerror = () => {
          if (xhrRef.current !== xhr || activeJobIdRef.current !== clientJobId) return;
          clearRequestTimer();
          if (storeWasReset()) return;
          if (degradeToAsync("socket")) return;
          failRun(t.errors.processingInterrupted);
        };

        xhr.ontimeout = () => {
          if (xhrRef.current !== xhr || activeJobIdRef.current !== clientJobId) return;
          clearRequestTimer();
          if (storeWasReset()) return;
          if (degradeToAsync("timeout")) return;
          failRun(t.errors.uploadTimeout);
        };

        xhr.open("POST", appUrl("/api/v1/pipeline/batch"));
        formatHeaders().forEach((value, key) => {
          xhr.setRequestHeader(key, value);
        });
        armUploadStallTimer();
        xhr.send(formData);
      } catch (cause) {
        if (claimed) endRunAtStart(runEntryIds);
        else endStartBeforeClaim(runEntryIds);
        throw cause;
      }
    },
    [
      processSingle,
      endStartBeforeClaim,
      setProcessing,
      endRunAtStart,
      setError,
      setActiveJob,
      cancelCurrentJob,
      clearActiveJob,
      clearJobEvidenceTimer,
      clearRequestTimer,
      clearStallTimer,
      reconnectSSE,
      resetStallTimer,
      settleProcessingEntries,
      startJobEvidenceTimer,
      storeWasReset,
      trackDegrade,
      locale,
      t,
    ],
  );

  return {
    processSingle,
    processAll,
    cancelCurrentJob,
    processing,
    error: displayStoredError(error, t.tools.processing.canceled),
    downloadUrl: processedUrl,
    originalSize,
    processedSize,
    progress,
  };
}
