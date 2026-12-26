import { ANALYTICS_EVENTS } from "@snapotter/shared";
import { Download, Lasso, Loader2, Paintbrush, Redo, Sparkles, Trash2, Zap } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { ProgressCard } from "@/components/common/progress-card";
import { ResultDownloadLink } from "@/components/common/result-download-link";
import { useToolPresetBridge } from "@/components/tools/tool-presets";
import { useTranslation } from "@/contexts/i18n-context";
import { useAuth } from "@/hooks/use-auth";
import { formatShortcut } from "@/hooks/use-keyboard-shortcuts";
import { track } from "@/lib/analytics";
import { failedAnswerMessage, formatHeaders, userErrorMessage } from "@/lib/api";
import { appUrl, resolveServerUrls } from "@/lib/app-url";
import {
  bundleName,
  featureIncompatibleMessage,
  isRemoteGateReason,
  remoteWorkerGateMessage,
} from "@/lib/bundle-i18n";
import { cancelAbandonedJob, trackAbandonedJob } from "@/lib/cancel-abandoned-job";
import {
  FeedbackCategoryError,
  type FeedbackErrorCategory,
  feedbackCategoryOf,
} from "@/lib/feedback";
import { format, formatFileSize } from "@/lib/format";
import { jobProgressUrl, progressUrlFromResponseText } from "@/lib/job-progress-url";
import {
  checkToolResult,
  frameFailure,
  type JobFailure,
  jobFailureMessage,
  type ProgressFrame,
  parseResultBody,
  reportMalformedResult,
} from "@/lib/progress-frames";
import { reportRunEndFailure } from "@/lib/run-end-report";
import { useRunProgress } from "@/lib/run-progress";
import { generateId } from "@/lib/utils";
import { createXhrWatchdog, type XhrWatchdog } from "@/lib/xhr-watchdog";
import { useFeaturesStore } from "@/stores/features-store";
import { useFileStore } from "@/stores/file-store";
import type { EraserCanvasRef } from "./eraser-canvas";

type QualityMode = "fast" | "hq";
const HQ_BUNDLE_ID = "inpaint-hq";

const OUTPUT_FORMATS = [
  "png",
  "jpg",
  "webp",
  "avif",
  "tiff",
  "gif",
  "heic",
  "heif",
  "jxl",
] as const;
const LOSSY_FORMATS = ["jpg", "jpeg", "webp", "avif", "heic", "heif", "jxl"];

const SSE_STALL_TIMEOUT_MS = 5 * 60_000;

interface ProgressHandlers {
  onProgress?: (percent: number) => void;
  onComplete: (result: Record<string, unknown>) => void;
  onFailed: (failure: JobFailure) => void;
  onStall: () => void;
}

/** A live progress subscription. */
export interface ProgressSubscription {
  /** End it: close the stream and drop the stall timer. Safe to call twice. */
  stop: () => void;
  /**
   * Count something outside the stream as a sign of life and restart the stall
   * timer, the way a heartbeat does. The request's upload progress calls it, so
   * an image still uploading while the stream is quiet isn't called stalled
   * (#1959). Does nothing once the subscription has ended.
   */
  touch: () => void;
  /** Move the stream to the server's progress URL (a per-job token, #6417). */
  retarget: (progressUrl: string) => void;
}

/**
 * Subscribe to async (202) job progress with the same resilience as the
 * standard tool processor (PRs #203/#204). The original eraser opened a bare
 * EventSource with no recovery: if SSE silently died (mobile backgrounding,
 * flaky network, proxy buffering) the UI hung forever at the last percent
 * (~25%) even though the backend job had finished and saved its result.
 *
 * This reconnects on tab refocus (the progress endpoint replays the terminal
 * frame from Redis and, after that cache expires, from the durable job record,
 * so a job that completed while SSE was dead still resolves). It also arms a stall
 * timeout that fails gracefully instead of hanging. The caller must `stop()`
 * it on sync completion, error, or unmount, and should `touch()` it while the
 * upload is moving.
 */
export function subscribeEraseObjectJobProgress(
  clientJobId: string,
  handlers: ProgressHandlers,
): ProgressSubscription {
  let es: EventSource | null = null;
  let stall: ReturnType<typeof setTimeout> | null = null;
  let streamUrl = `/api/v1/jobs/${clientJobId}/progress`;
  let done = false;

  const onVisible = () => {
    if (done || document.visibilityState !== "visible") return;
    if (es && es.readyState === EventSource.OPEN) return;
    setTimeout(open, 500);
  };

  const cleanup = () => {
    if (done) return;
    done = true;
    if (stall) clearTimeout(stall);
    stall = null;
    if (es) es.close();
    es = null;
    document.removeEventListener("visibilitychange", onVisible);
  };

  const resetStall = () => {
    // A late touch after the run ended must not arm a stall that would end it twice.
    if (done) return;
    if (stall) clearTimeout(stall);
    stall = setTimeout(() => {
      if (done) return;
      cleanup();
      handlers.onStall();
    }, SSE_STALL_TIMEOUT_MS);
  };

  function open() {
    if (done) return;
    if (es && es.readyState === EventSource.OPEN) return;
    if (es) es.close();
    try {
      es = new EventSource(jobProgressUrl(clientJobId, streamUrl));
    } catch {
      return;
    }
    es.onmessage = (event) => {
      if (done) return;
      // Only an unparseable frame is ignorable. A throw past the parse is our
      // own handling failing, and it must end the run (#1287).
      let data: ProgressFrame;
      try {
        data = resolveServerUrls(JSON.parse(event.data));
      } catch {
        return;
      }
      // A completed frame with nothing to download is the server's bug, the
      // twin of a sync 2xx body with no downloadUrl (#1740): the worker builds
      // every result with one. It ends the run outside the catch below, so a
      // throw while showing the error can't relabel it as ours (#1830).
      let completed: Record<string, unknown> | null = null;
      if (data.type === "single" && data.phase === "complete") {
        try {
          completed = checkToolResult<Record<string, unknown>>(data.result);
        } catch (err) {
          cleanup();
          // Reported first: a throw from onFailed's store writes must not lose it.
          reportMalformedResult(err, { toolId: "erase-object" });
          handlers.onFailed({ reason: "invalidResponse" });
          return;
        }
      }
      try {
        if (data.type === "heartbeat") {
          resetStall();
          return;
        }
        if (data.type !== "single") return;
        resetStall();
        if (completed) {
          cleanup();
          handlers.onComplete(completed);
          return;
        }
        if (data.phase === "failed") {
          cleanup();
          handlers.onFailed(frameFailure(data.error, data.details, data.code));
          return;
        }
        if (typeof data.percent === "number") handlers.onProgress?.(data.percent);
      } catch (err) {
        // cleanup() already ran if onComplete threw, taking the stall timer
        // with it, so nothing else would ever settle the run.
        cleanup();
        try {
          handlers.onFailed({ reason: "trackingFailed" });
        } catch (teardownErr) {
          // onFailed may be what threw; the original error is rethrown below.
          console.error("Ending the run after a stream handling error failed", teardownErr);
          reportRunEndFailure(
            "Ending an Erase Object run after a stream handling error failed",
            teardownErr,
            "erase-object",
          );
        }
        throw err;
      }
    };
    // A transient drop triggers the browser's built-in reconnect; on reconnect
    // the backend replays the terminal frame, so a completed job still resolves.
    es.onerror = () => {};
  }

  document.addEventListener("visibilitychange", onVisible);
  open();
  resetStall();
  return {
    stop: cleanup,
    touch: resetStall,
    retarget: (progressUrl) => {
      if (done || progressUrl === streamUrl) return;
      streamUrl = progressUrl;
      if (es) {
        es.close();
        es = null;
      }
      open();
      resetStall();
    },
  };
}

/**
 * Cancels the job when the stream failed because handling a frame threw. A
 * failed frame and a completed frame with no result don't cancel, since both
 * arrive with the server already done with the job.
 */
function cancelIfHandlingFailed(failure: JobFailure, clientJobId: string) {
  if ("reason" in failure && failure.reason === "trackingFailed") {
    void cancelAbandonedJob(clientJobId, "erase-object");
  }
}

interface EraseObjectSettingsProps {
  eraserRef: React.RefObject<EraserCanvasRef | null>;
  hasStrokes: boolean;
  brushSize: number;
  onBrushSizeChange: (size: number) => void;
  mode: "brush" | "lasso";
  onModeChange: (mode: "brush" | "lasso") => void;
  onMaskCenter?: (centerPct: number) => void;
  maskedFileCount: number;
}

export function EraseObjectSettings({
  eraserRef,
  hasStrokes,
  brushSize,
  onBrushSizeChange: setBrushSize,
  mode,
  onModeChange,
  onMaskCenter,
  maskedFileCount,
}: EraseObjectSettingsProps) {
  const { t, locale } = useTranslation();
  const { files, processing, error, setProcessing, setError, currentEntry } = useFileStore();
  // A bare unmount leaves a run to finish, as the batch always has: the panel also
  // unmounts when the window crosses the layout breakpoint, and closing the stream
  // then left a 202 run that could never end, with `processing` set for good
  // (#2304). Keeping progress in shared state lets a remounted panel show the live
  // phase, percent, stage, and elapsed counter (#2315).
  const {
    progressPhase,
    progressPercent,
    progressStage,
    elapsed,
    startRunProgress,
    clearRunProgressTimer,
    setProgressPhase,
    setProgressPercent,
    setProgressStage,
  } = useRunProgress();

  const [outputFormat, setOutputFormat] = useState("png");
  const [quality, setQuality] = useState(95);
  const [qualityMode, setQualityMode] = useState<QualityMode>("fast");

  const presetSettings = useMemo(
    () => ({ outputFormat, quality, qualityMode }),
    [outputFormat, quality, qualityMode],
  );
  const applyPreset = useCallback((next: Record<string, unknown>) => {
    if (typeof next.outputFormat === "string") setOutputFormat(next.outputFormat);
    if (next.quality != null) setQuality(Number(next.quality));
    if (next.qualityMode === "fast" || next.qualityMode === "hq") {
      setQualityMode(next.qualityMode);
    }
  }, []);
  useToolPresetBridge("erase-object", presetSettings, applyPreset);

  // High-Quality (diffusion) mode is backed by the optional inpaint-hq bundle.
  // Mirrors the OCR quality control: pick the mode, and if the pack is missing
  // show the standard install prompt instead of silently running the fast path.
  const { hasPermission } = useAuth();
  const hqBundle = useFeaturesStore((s) => s.bundles.find((b) => b.id === HQ_BUNDLE_ID));
  const hqInstalled = hqBundle?.status === "installed";
  const installBundle = useFeaturesStore((s) => s.installBundle);
  const hqInstalling = useFeaturesStore((s) => s.installing[HQ_BUNDLE_ID]);
  const hqQueued = useFeaturesStore((s) => s.queued.includes(HQ_BUNDLE_ID));
  const hqInstallError = useFeaturesStore((s) => s.errors[HQ_BUNDLE_ID]);
  const hqIncompatible = hqBundle?.compatibility === "incompatible";
  const hqRemoteGateReason = isRemoteGateReason(hqBundle?.compatibilityReason)
    ? hqBundle.compatibilityReason
    : null;
  const hqRemoteGateMessage =
    hqBundle && hqRemoteGateReason
      ? remoteWorkerGateMessage(t, hqRemoteGateReason, hqBundle)
      : null;
  const hqDisplayedError =
    hqInstallError ?? (!hqIncompatible && !hqRemoteGateReason ? hqBundle?.error : null);
  const needsHqPack = qualityMode === "hq" && !hqInstalled;
  const isAdmin = hasPermission("features:manage");
  const hqSizeBytes = hqBundle?.missingDownloadBytes ?? hqBundle?.downloadBytes;
  const hqSize = hqSizeBytes
    ? formatFileSize(hqSizeBytes, locale)
    : (hqBundle?.estimatedSize ?? "5-7 GB");

  const processOneFile = (
    entryId: string,
    file: File,
    maskBlob: Blob,
    onProgress: (percent: number) => void,
    onStoppable: (stop: () => void) => void,
  ): Promise<void> => {
    return new Promise<void>((resolve, reject) => {
      const clientJobId = generateId();

      const applyResult = (r: Record<string, unknown>) => {
        if (settled) return;
        useFileStore.getState().updateEntryById(entryId, {
          processedUrl: r.downloadUrl as string,
          processedPreviewUrl: (r.previewUrl as string) ?? null,
          processedFilename: null,
          status: "completed",
          originalSize: r.originalSize as number,
          processedSize: r.processedSize as number,
        });
      };

      // The request outlives a progress stream that gave up on it (a failed
      // frame, or the stall timer, which runs from before the upload starts).
      // Abort it then, and drop whatever it answers after, or a late 2xx
      // flips the failed file back to completed once the batch has moved on
      // (#1893).
      const xhr = new XMLHttpRequest();
      let abandoned = false;
      let settled = false;
      const abandonedJob = trackAbandonedJob(clientJobId, "erase-object");
      const watchdog = createXhrWatchdog(xhr, 600_000, () => !abandoned && !settled);
      const resolveOnce = () => {
        watchdog.clear();
        if (settled) return;
        settled = true;
        resolve();
      };
      const rejectOnce = (err: Error) => {
        watchdog.clear();
        if (settled) return;
        settled = true;
        reject(err);
      };
      const abandon = (err: Error) => {
        abandoned = true;
        rejectOnce(err);
        xhr.abort();
      };

      const subscription = subscribeEraseObjectJobProgress(clientJobId, {
        onProgress: (percent) => {
          if (abandoned || settled) return;
          abandonedJob.onAccepted();
          watchdog.onUploadLoad();
          onProgress(percent);
        },
        onComplete: (r) => {
          if (abandoned || settled) return;
          applyResult(r);
          resolveOnce();
        },
        onFailed: (failure) => {
          if (abandoned || settled) return;
          abandoned = true;
          cancelIfHandlingFailed(failure, clientJobId);
          abandon(new Error(jobFailureMessage(failure, t.errors)));
        },
        onStall: () => {
          if (abandoned || settled) return;
          abandoned = true;
          abandonedJob.cancelOnStall();
          abandon(new FeedbackCategoryError(t.toolSettings["erase-object"].stallBatch, "timeout"));
        },
      });
      const stopProgress = subscription.stop;
      // Drops this file where it stands. The error only settles the promise:
      // the batch has already decided to write nothing more for it.
      onStoppable(() => {
        // First, so a teardown step that throws can't leave the job running.
        const keepRequest = !settled && abandonedJob.keepRequestOnStop();
        try {
          stopProgress();
        } finally {
          if (keepRequest) {
            abandoned = true;
            rejectOnce(new Error("Erase Object batch stopped"));
          } else {
            abandon(new Error("Erase Object batch stopped"));
          }
        }
      });

      const maskFile = new File([maskBlob], "mask.png", { type: "image/png" });
      const formData = new FormData();
      formData.append("file", file);
      formData.append("mask", maskFile);
      formData.append("clientJobId", clientJobId);
      formData.append("format", outputFormat);
      formData.append("quality", String(quality));
      formData.append("qualityMode", qualityMode);

      // The stall timer is armed before the upload starts, and on a quiet
      // stream only this keeps it from cutting off an image that is still
      // uploading (#1959). The XHR watchdog bounds upload stalls at 120s and
      // the post-upload response wait at 600s (#3870).
      xhr.upload.onprogress = (e) => {
        subscription.touch();
        abandonedJob.onUploadProgress(e);
        watchdog.onUploadProgress(e);
      };
      xhr.upload.onload = () => {
        abandonedJob.onUploadLoad();
        watchdog.onUploadLoad();
      };
      xhr.onload = () => {
        watchdog.clear();
        if (xhr.status === 202) {
          abandonedJob.onAccepted();
          const progressUrl = progressUrlFromResponseText(xhr.responseText);
          if (progressUrl) subscription.retarget(progressUrl);
        }
        if (abandoned || settled || xhr.status === 202) return;
        stopProgress();
        if (xhr.status >= 200 && xhr.status < 300) {
          // Only a body that isn't a result is the server's fault, and it gets
          // reported (#1740). A throw while landing a good one is our own store
          // write failing: it fails this file the way the progress stream's
          // handling error does, and still surfaces (#1734, after #1354).
          let result: Record<string, unknown>;
          try {
            result = parseResultBody<Record<string, unknown>>(xhr.responseText);
          } catch (err) {
            rejectOnce(new FeedbackCategoryError(t.errors.invalidResponse, "processing_error"));
            reportMalformedResult(err, { status: xhr.status, toolId: "erase-object" });
            return;
          }
          try {
            applyResult(result);
          } catch (err) {
            rejectOnce(
              new FeedbackCategoryError(
                jobFailureMessage({ reason: "trackingFailed" }, t.errors),
                "processing_error",
              ),
            );
            throw err;
          }
          resolveOnce();
        } else {
          let message: string;
          try {
            const body = JSON.parse(xhr.responseText);
            message = failedAnswerMessage(
              t,
              body,
              xhr.status,
              format(t.errors.failedWithStatus, { status: xhr.status }),
            );
          } catch {
            message = failedAnswerMessage(
              t,
              null,
              xhr.status,
              format(t.errors.processingFailedWithStatus, { status: xhr.status }),
            );
          }
          const category = xhr.status === 413 ? "upload_error" : undefined;
          rejectOnce(category ? new FeedbackCategoryError(message, category) : new Error(message));
        }
      };
      xhr.onerror = () => {
        watchdog.clear();
        if (abandoned || settled) return;
        stopProgress();
        rejectOnce(new FeedbackCategoryError(t.errors.network, "upload_error"));
      };
      xhr.ontimeout = () => {
        watchdog.clear();
        if (abandoned || settled) return;
        stopProgress();
        rejectOnce(new FeedbackCategoryError(t.errors.requestTimedOut, "timeout"));
      };
      try {
        xhr.open("POST", appUrl("/api/v1/tools/image/erase-object"));
        for (const [key, value] of formatHeaders()) {
          xhr.setRequestHeader(key, value);
        }
        watchdog.send(formData);
      } catch (err) {
        try {
          stopProgress();
        } finally {
          if (err instanceof Error) {
            rejectOnce(err);
          } else {
            rejectOnce(new FeedbackCategoryError(t.errors.network, "upload_error"));
          }
        }
      }
    });
  };

  const handleProcess = async () => {
    if (files.length === 0 || !eraserRef.current) return;

    const capturedIndex = useFileStore.getState().selectedIndex;
    // Library file this single-file run derives from (#565). Batch runs
    // (handleProcessAll) never auto-save, matching the standard processor.
    const capturedEntry = useFileStore.getState().entries[capturedIndex];
    const capturedEntryId = capturedEntry.id;
    const runFile = capturedEntry.file;
    const saveMode = useFileStore.getState().librarySaveMode;
    const startStopCount = useFileStore.getState().stopCount;
    useFileStore.getState().setLastSavedLibraryFileId(null);

    const maskBlob = await eraserRef.current.exportMask();
    if (!maskBlob) return;
    // The store may have been replaced or the tool route left while the mask
    // exported, and the watch below only sees writes made after it subscribes:
    // starting now would send a file nobody is looking at and land its answer on
    // the next tool's (#1975, #1994).
    if (
      useFileStore.getState().stopCount !== startStopCount ||
      !useFileStore.getState().entries.some((e) => e.file === runFile)
    ) {
      return;
    }

    track(ANALYTICS_EVENTS.TOOL_STARTED, {
      tool_id: "erase-object",
      is_batch: false,
      file_count: 1,
    });

    // Record where the user painted so the comparison slider starts at that location
    const maskCenter = eraserRef.current.getMaskCenter();
    if (maskCenter !== null && onMaskCenter) {
      onMaskCenter(maskCenter);
    }

    const clearStaleProcessed = () => {
      const target = useFileStore.getState().entries.find((e) => e.id === capturedEntryId);
      if (
        !target ||
        (target.processedUrl === null &&
          target.processedPreviewUrl === null &&
          target.processedFilename === null &&
          target.processedSize === null &&
          target.status === "pending" &&
          target.error === null)
      ) {
        return;
      }
      if (target.processedUrl?.startsWith("blob:")) {
        URL.revokeObjectURL(target.processedUrl);
      }
      if (target.processedPreviewUrl?.startsWith("blob:")) {
        URL.revokeObjectURL(target.processedPreviewUrl);
      }
      useFileStore.getState().updateEntryById(capturedEntryId, {
        processedUrl: null,
        processedPreviewUrl: null,
        processedFilename: null,
        processedSize: null,
        status: "pending",
        error: null,
      });
    };

    setError(null);
    clearStaleProcessed();
    setProcessing(true);
    const runTimer = startRunProgress();

    const clientJobId = generateId();

    let settled = false;
    let landed = false;
    const applyResult = (r: Record<string, unknown>) => {
      if (settled) return;
      settled = true;
      if (r.savedFileId) {
        useFileStore.getState().setLastSavedLibraryFileId(r.savedFileId as string);
      }
      useFileStore.getState().updateEntryById(capturedEntryId, {
        processedUrl: r.downloadUrl as string,
        processedPreviewUrl: (r.previewUrl as string) ?? null,
        processedFilename: null,
        status: "completed",
        originalSize: r.originalSize as number,
        processedSize: r.processedSize as number,
        ...(r.savedFileId && saveMode === "overwrite"
          ? { serverFileId: r.savedFileId as string }
          : {}),
      });
      // An auto-saved result is already in the library, so it was never at risk.
      // Must follow the updateEntryById above; see the `claimed` invariant in file-store.
      if (r.savedFileId) useFileStore.getState().markClaimedById(capturedEntryId);
      landed = true;
    };

    // The store watch below ends with the run. Every terminal handler calls
    // endWatch first, before any store write that could throw, so a failing
    // write can't leave a dead run's watch behind to abort someone else's.
    let unwatchFiles: (() => void) | null = null;
    let watchdog: XhrWatchdog | null = null;
    const endWatch = () => {
      unwatchFiles?.();
      unwatchFiles = null;
    };
    const finishUi = () => {
      watchdog?.clear();
      endWatch();
      clearRunProgressTimer(runTimer);
      setProcessing(false);
      setProgressPhase("idle");
      setProgressStage(null);
    };
    // Ends the run with an error message. The message and the teardown are both
    // store writes, so each is guarded on its own: one that throws must not leave
    // the run stuck at processing. The first throw is rethrown so it reaches
    // Sentry's global handler; a second one is reported, since nothing else would
    // carry it (#2134). Once per run: the progress stream calls onFailed again as a
    // tracking failure when the first call throws, and that retry must neither
    // replace the server's message nor report the same ending a second time.
    let runEndedWithError = false;
    const endRunWithError = (
      message: string,
      before?: () => void,
      reportedByCaller = false,
      category?: FeedbackErrorCategory | null,
    ) => {
      if (runEndedWithError) return;
      runEndedWithError = true;
      settled = true;
      let first: { cause: unknown } | null = null;
      let second: { cause: unknown } | null = null;
      for (const step of [
        ...(before ? [before] : []),
        clearStaleProcessed,
        () => setError(message),
        () => {
          useFileStore.getState().updateEntryById(capturedEntryId, {
            status: "failed",
            error: message,
            errorCategory: category ?? null,
          });
        },
        finishUi,
      ]) {
        try {
          step();
        } catch (err) {
          if (first) {
            console.error(
              reportedByCaller
                ? "Ending the run after a stream handling error failed"
                : "Ending the run with an error failed",
              err,
            );
            second ??= { cause: err };
          } else {
            first = { cause: err };
          }
        }
      }
      if (second && !reportedByCaller) {
        reportRunEndFailure(
          "Ending an Erase Object run with an error failed",
          second.cause,
          "erase-object",
        );
      }
      if (first) throw first.cause;
    };

    // Same as the batch path (#1893): a stream that gave up on the run aborts
    // its request, and anything the request answers after that is dropped.
    const xhr = new XMLHttpRequest();
    let abandoned = false;
    const abandonedJob = trackAbandonedJob(clientJobId, "erase-object");
    watchdog = createXhrWatchdog(xhr, 600_000, () => !abandoned && !settled);
    const abandonRequest = () => {
      watchdog?.clear();
      settled = true;
      abandoned = true;
      xhr.abort();
    };
    const dropRequest = () => {
      watchdog?.clear();
      if (abandonedJob.keepRequestOnStop()) {
        settled = true;
        abandoned = true;
        return;
      }
      abandonRequest();
    };

    const subscription = subscribeEraseObjectJobProgress(clientJobId, {
      onProgress: (percent) => {
        if (abandoned || settled) return;
        abandonedJob.onAccepted();
        watchdog?.onUploadLoad();
        setProgressPhase("processing");
        setProgressPercent(15 + (percent / 100) * 85);
      },
      onComplete: (r) => {
        if (abandoned || settled) return;
        endWatch();
        applyResult(r);
        finishUi();
      },
      onFailed: (failure) => {
        endWatch();
        if (landed || runEndedWithError) return;
        const isTrackingFailure = "reason" in failure && failure.reason === "trackingFailed";
        if (settled && !isTrackingFailure) return;
        cancelIfHandlingFailed(failure, clientJobId);
        // The stream has already let go of the run, so a throw from the abort or
        // the message write must not skip finishUi and leave the run at
        // processing for good (#1830, #1961). It still surfaces, after the teardown.
        endRunWithError(
          jobFailureMessage(failure, t.errors),
          abandonRequest,
          isTrackingFailure,
          "processing_error",
        );
      },
      onStall: () => {
        if (abandoned || settled || runEndedWithError) return;
        endWatch();
        abandonedJob.cancelOnStall();
        endRunWithError(t.toolSettings["erase-object"].stall, abandonRequest, false, "timeout");
      },
    });
    const stopProgress = subscription.stop;

    // Leaving the tool route bumps stopCount (#1994), leaving for another tool
    // resets the file store, and opening library files replaces it. Either way
    // this run is over and its answer would land on entries that belong to
    // someone else, so the request is dropped, as the batch does (#1894). This
    // keys on the store rather than on unmount because the panel also unmounts
    // when the layout swaps across the breakpoint, and that must not end the
    // run (#1974, #2304).
    unwatchFiles = useFileStore.subscribe((state) => {
      if (
        abandoned ||
        (state.stopCount === startStopCount && state.entries.some((e) => e.file === runFile))
      ) {
        return;
      }
      // This runs inside whoever replaced the files (the tool page's reset,
      // the library's setFiles): a throw here must not break their update, and
      // each step gets its own guard so one that throws can't leave the run at
      // processing. The first error is reported once.
      let stopError: { cause: unknown } | null = null;
      for (const step of [dropRequest, stopProgress, finishUi]) {
        try {
          step();
        } catch (err) {
          console.error("Stopping an Erase Object run whose file left failed", err);
          stopError ??= { cause: err };
        }
      }
      if (stopError) {
        reportRunEndFailure(
          "Stopping an Erase Object run whose file left failed",
          stopError.cause,
          "erase-object",
        );
      }
    });

    const maskFile = new File([maskBlob], "mask.png", { type: "image/png" });

    const formData = new FormData();
    formData.append("file", runFile);
    formData.append("mask", maskFile);
    formData.append("clientJobId", clientJobId);
    formData.append("format", outputFormat);
    formData.append("quality", String(quality));
    formData.append("qualityMode", qualityMode);
    if (capturedEntry?.serverFileId) {
      formData.append("fileId", capturedEntry.serverFileId);
      formData.append("saveMode", saveMode);
    }

    xhr.upload.onprogress = (e) => {
      // See the batch path: upload bytes moving keep the stall timer from
      // cutting the upload off (#1959).
      subscription.touch();
      abandonedJob.onUploadProgress(e);
      watchdog?.onUploadProgress(e);
      if (e.lengthComputable && !abandoned && !settled) {
        setProgressPercent((e.loaded / e.total) * 15);
      }
    };
    xhr.upload.onload = () => {
      abandonedJob.onUploadLoad();
      watchdog?.onUploadLoad();
      // Firefox fires this after a stop, once the answer starts: the run is over,
      // and a new one may be on the panel by now.
      if (abandoned || settled) return;
      setProgressPhase("processing");
      setProgressPercent(15);
    };
    xhr.onload = () => {
      watchdog?.clear();
      // 202 = async: the progress subscription drives completion via SSE.
      if (xhr.status === 202) {
        abandonedJob.onAccepted();
        const progressUrl = progressUrlFromResponseText(xhr.responseText);
        if (progressUrl) subscription.retarget(progressUrl);
      }
      if (abandoned || settled || xhr.status === 202) return;

      endWatch();
      stopProgress();

      if (xhr.status >= 200 && xhr.status < 300) {
        // Same split as the batch path in processOneFile (#1734).
        let result: Record<string, unknown> | null = null;
        try {
          result = parseResultBody<Record<string, unknown>>(xhr.responseText);
        } catch (err) {
          // Reported first: a throw from the store write below must not lose it.
          reportMalformedResult(err, { status: xhr.status, toolId: "erase-object" });
          endRunWithError(t.errors.invalidResponse, undefined, false, "processing_error");
          return;
        }
        if (result) {
          try {
            applyResult(result);
          } catch (err) {
            // Both are store writes, so each is guarded on its own: a second
            // throw from setError must not leave the run stuck at processing.
            let teardownError: { cause: unknown } | null = null;
            for (const teardown of [
              clearStaleProcessed,
              () => setError(jobFailureMessage({ reason: "trackingFailed" }, t.errors)),
              () => {
                useFileStore.getState().updateEntryById(capturedEntryId, {
                  status: "failed",
                  error: jobFailureMessage({ reason: "trackingFailed" }, t.errors),
                  errorCategory: "processing_error",
                });
              },
              finishUi,
            ]) {
              try {
                teardown();
              } catch (teardownErr) {
                console.error("Ending the run after a result handling error failed", teardownErr);
                teardownError ??= { cause: teardownErr };
              }
            }
            // Once per run, with the first throw: the console alone never
            // reaches Sentry (#1882).
            if (teardownError) {
              reportRunEndFailure(
                "Ending an Erase Object run after a result handling error failed",
                teardownError.cause,
                "erase-object",
              );
            }
            throw err;
          }
        }
      } else {
        // Parse inside the try, write outside it: the catch is for a body that
        // does not parse, not for a store write that throws (#2109).
        let message: string;
        try {
          const body = JSON.parse(xhr.responseText);
          message = failedAnswerMessage(
            t,
            body,
            xhr.status,
            format(t.errors.failedWithStatus, { status: xhr.status }),
          );
        } catch {
          message = failedAnswerMessage(
            t,
            null,
            xhr.status,
            format(t.errors.processingFailedWithStatus, { status: xhr.status }),
          );
        }
        const category = xhr.status === 413 ? "upload_error" : undefined;
        endRunWithError(message, undefined, false, category);
        return;
      }
      finishUi();
    };
    xhr.onerror = () => {
      watchdog?.clear();
      if (abandoned || settled) return;
      endWatch();
      stopProgress();
      endRunWithError(t.errors.network, undefined, false, "upload_error");
    };
    xhr.ontimeout = () => {
      watchdog?.clear();
      if (abandoned || settled) return;
      endWatch();
      stopProgress();
      endRunWithError(
        t.toolSettings["erase-object"].timeoutOverloaded,
        undefined,
        false,
        "timeout",
      );
    };
    try {
      xhr.open("POST", appUrl("/api/v1/tools/image/erase-object"));
      formatHeaders().forEach((value, key) => {
        xhr.setRequestHeader(key, value);
      });
      watchdog.send(formData);
    } catch (err) {
      watchdog?.clear();
      if (abandoned || settled) {
        stopProgress();
        return;
      }
      endWatch();
      const category = err instanceof Error ? undefined : "upload_error";
      endRunWithError(userErrorMessage(t, err, t.errors.network), stopProgress, false, category);
    }
  };

  const handleProcessAll = async () => {
    if (!eraserRef.current) return;

    const startStopCount = useFileStore.getState().stopCount;
    const masks = await eraserRef.current.exportAllMasks();
    if (masks.size === 0) return;
    if (useFileStore.getState().stopCount !== startStopCount) return;

    const { entries: currentEntries } = useFileStore.getState();

    // Map blobUrl -> entry
    const blobToEntry = new Map(currentEntries.map((entry) => [entry.blobUrl, entry]));

    const work: { entryId: string; file: File; maskBlob: Blob }[] = [];
    for (const [blobUrl, maskBlob] of masks) {
      const entry = blobToEntry.get(blobUrl);
      if (entry) {
        work.push({ entryId: entry.id, file: entry.file, maskBlob });
      }
    }
    if (work.length === 0) return;

    track(ANALYTICS_EVENTS.TOOL_STARTED, {
      tool_id: "erase-object",
      is_batch: work.length > 1,
      file_count: work.length,
    });

    // Leaving the tool route bumps stopCount (#1994), leaving for another tool
    // resets the file store, and opening library files replaces it. Either way
    // the batch stops there: the file in flight is dropped, no more are sent,
    // and nothing is written to entries that now belong to someone else (#1894).
    // This keys on the store rather than on unmount because the panel also
    // unmounts when the layout swaps across the breakpoint, and that must not
    // end the run.
    const isWorkEntryPresent = (
      entryId: string,
      file: File,
      entries = useFileStore.getState().entries,
    ) => entries.some((e) => e.id === entryId && e.file === file);
    let activeWorkIndex = 0;
    let activeWorkEntry: { entryId: string; file: File } | null = null;
    let activeEntryAborted = false;
    let filesGone = false;
    let stopInFlight: (() => void) | null = null;
    const unsubscribe = useFileStore.subscribe((state) => {
      if (filesGone) return;
      const hasRemainingWork =
        state.stopCount === startStopCount &&
        work
          .slice(activeWorkIndex)
          .some((w) => isWorkEntryPresent(w.entryId, w.file, state.entries));
      if (hasRemainingWork) {
        if (
          activeWorkEntry &&
          !isWorkEntryPresent(activeWorkEntry.entryId, activeWorkEntry.file, state.entries)
        ) {
          activeEntryAborted = true;
          activeWorkEntry = null;
          const stop = stopInFlight;
          stopInFlight = null;
          try {
            stop?.();
          } catch (err) {
            reportRunEndFailure(
              "Stopping an Erase Object batch whose files left failed",
              err,
              "erase-object",
            );
          }
        }
        return;
      }
      filesGone = true;
      activeWorkEntry = null;
      const stop = stopInFlight;
      stopInFlight = null;
      // This runs inside whoever replaced the files or left the route: a throw
      // here must not break their update.
      let stopError: { cause: unknown } | null = null;
      for (const step of [
        () => stop?.(),
        () => {
          if (useFileStore.getState().processing) setProcessing(false);
        },
        () => setProgressPhase("idle"),
        () => {
          for (const { entryId } of work) {
            if (
              useFileStore.getState().entries.find((e) => e.id === entryId)?.status === "processing"
            ) {
              useFileStore.getState().updateEntryById(entryId, { status: "pending" });
            }
          }
        },
      ]) {
        try {
          step();
        } catch (err) {
          stopError ??= { cause: err };
        }
      }
      if (stopError) {
        reportRunEndFailure(
          "Stopping an Erase Object batch whose files left failed",
          stopError.cause,
          "erase-object",
        );
      }
    });

    const revokeEntryBlobs = (targetId: string) => {
      const currentTarget = useFileStore.getState().entries.find((e) => e.id === targetId);
      if (currentTarget?.processedUrl?.startsWith("blob:")) {
        URL.revokeObjectURL(currentTarget.processedUrl);
      }
      if (currentTarget?.processedPreviewUrl?.startsWith("blob:")) {
        URL.revokeObjectURL(currentTarget.processedPreviewUrl);
      }
    };

    // A store write that throws anywhere in here (#1354) ends the batch: a
    // store that can't record a file's outcome gets no more files sent to it.
    // The teardown below runs whatever threw, so the run can't stay at
    // processing with its elapsed counter ticking (#1810).
    let batchError: { cause: unknown } | null = null;
    let runTimer: ReturnType<typeof setInterval> | null = null;
    try {
      setError(null);
      if (!filesGone) {
        setProcessing(true);
        runTimer = startRunProgress();
      }

      for (let wi = 0; wi < work.length; wi++) {
        activeWorkIndex = wi;
        if (filesGone) break;
        const { entryId, file, maskBlob } = work[wi];
        if (!isWorkEntryPresent(entryId, file)) continue;
        const basePercent = (wi / work.length) * 100;
        const sliceWeight = 100 / work.length;

        setProgressPhase("processing");
        setProgressPercent(basePercent);
        setProgressStage(
          format(t.toolSettings["erase-object"].erasingProgress, {
            current: wi + 1,
            total: work.length,
          }),
        );

        revokeEntryBlobs(entryId);
        useFileStore.getState().updateEntryById(entryId, {
          processedUrl: null,
          processedPreviewUrl: null,
          processedFilename: null,
          processedSize: null,
          status: "processing",
          error: null,
        });

        activeWorkEntry = { entryId, file };
        activeEntryAborted = false;
        try {
          await processOneFile(
            entryId,
            file,
            maskBlob,
            (pct) => {
              if (filesGone || activeEntryAborted) return;
              setProgressPercent(basePercent + (pct / 100) * sliceWeight);
            },
            (stop) => {
              stopInFlight = stop;
            },
          );
        } catch (err) {
          if (filesGone) break;
          if (activeEntryAborted || !isWorkEntryPresent(entryId, file)) continue;
          revokeEntryBlobs(entryId);
          useFileStore.getState().updateEntryById(entryId, {
            processedUrl: null,
            processedPreviewUrl: null,
            processedFilename: null,
            processedSize: null,
            status: "failed",
            error: userErrorMessage(t, err, t.errors.processingFailedNoDetail),
            errorCategory: feedbackCategoryOf(err),
          });
        } finally {
          activeWorkEntry = null;
          stopInFlight = null;
        }
      }
    } catch (cause) {
      batchError = { cause };
    }

    // Each teardown write in its own guard, so one that throws can't skip
    // the rest. The first error is rethrown once the run is over, where
    // Sentry's global handler picks it up. A teardown throw behind a batch
    // error would be lost to that rethrow, so it's reported here instead,
    // once (#1812).
    const trackingFailed = jobFailureMessage({ reason: "trackingFailed" }, t.errors);
    let teardownError: { cause: unknown } | null = null;
    for (const teardown of [
      unsubscribe,
      () => {
        clearRunProgressTimer(runTimer);
      },
      // A stopped batch's store watch already cleared processing when the stop
      // fired, so don't write it again after the await where a next run may
      // have started (#1994).
      () => {
        if (!filesGone) setProcessing(false);
      },
      () => {
        if (!filesGone) setProgressPhase("idle");
      },
      () => {
        if (!filesGone) setProgressStage(null);
      },
      // A batch that stopped early says so, as the single-file run does.
      () => {
        if (batchError) setError(trackingFailed);
      },
      // Last, after the run has ended (#1781): a file the stopped batch left
      // at "processing" would pulse for good. Fails only this batch's files.
      () => {
        if (!batchError) return;
        for (const { entryId } of work) {
          if (
            useFileStore.getState().entries.find((e) => e.id === entryId)?.status === "processing"
          ) {
            revokeEntryBlobs(entryId);
            useFileStore.getState().updateEntryById(entryId, {
              processedUrl: null,
              processedPreviewUrl: null,
              processedFilename: null,
              processedSize: null,
              status: "failed",
              error: trackingFailed,
              errorCategory: null,
            });
          }
        }
      },
    ]) {
      try {
        teardown();
      } catch (err) {
        console.error("Ending an Erase Object batch failed", err);
        teardownError ??= { cause: err };
      }
    }
    if (batchError) {
      if (teardownError) {
        reportRunEndFailure(
          "Ending an Erase Object batch after a store error failed",
          teardownError.cause,
          "erase-object",
        );
      }
      throw batchError.cause;
    }
    if (teardownError) throw teardownError.cause;
  };

  const hasFile = files.length > 0;

  return (
    <div className="space-y-4">
      {/* Mode: brush vs lasso */}
      <div className="flex gap-1 rounded-lg bg-muted p-1">
        <button
          type="button"
          data-testid="eraser-mode-brush"
          aria-pressed={mode === "brush"}
          onClick={() => onModeChange("brush")}
          className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 rounded-md text-xs font-medium transition-colors ${
            mode === "brush"
              ? "bg-background text-foreground shadow-sm"
              : "text-muted-foreground hover:text-foreground"
          }`}
        >
          <Paintbrush className="h-3.5 w-3.5" />
          {t.toolSettings["erase-object"].brushMode}
        </button>
        <button
          type="button"
          data-testid="eraser-mode-lasso"
          aria-pressed={mode === "lasso"}
          onClick={() => onModeChange("lasso")}
          className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 rounded-md text-xs font-medium transition-colors ${
            mode === "lasso"
              ? "bg-background text-foreground shadow-sm"
              : "text-muted-foreground hover:text-foreground"
          }`}
        >
          <Lasso className="h-3.5 w-3.5" />
          {t.toolSettings["erase-object"].lassoMode}
        </button>
      </div>

      {/* Quality: Fast (LaMa, always available) vs High quality (diffusion, inpaint-hq) */}
      <div>
        <div className="flex gap-1 rounded-lg bg-muted p-1">
          <button
            type="button"
            data-testid="eraser-quality-fast"
            aria-pressed={qualityMode === "fast"}
            disabled={processing}
            onClick={() => setQualityMode("fast")}
            className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 rounded-md text-xs font-medium transition-colors disabled:opacity-50 ${
              qualityMode === "fast"
                ? "bg-background text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <Zap className="h-3.5 w-3.5" />
            {t.toolSettings["erase-object"].qualityFast}
          </button>
          <button
            type="button"
            data-testid="eraser-quality-hq"
            aria-pressed={qualityMode === "hq"}
            disabled={processing}
            onClick={() => setQualityMode("hq")}
            className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 rounded-md text-xs font-medium transition-colors disabled:opacity-50 ${
              qualityMode === "hq"
                ? "bg-background text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" />
            {t.toolSettings["erase-object"].qualityHq}
          </button>
        </div>

        {qualityMode === "hq" && (
          <p className="mt-1 text-[10px] text-muted-foreground">
            {t.toolSettings["erase-object"].qualityHint}
          </p>
        )}

        {needsHqPack && (
          <div className="mt-2 rounded-lg border border-border bg-muted/40 p-3 text-start">
            <p className="text-xs text-muted-foreground">
              {hqRemoteGateMessage ??
                (hqIncompatible
                  ? (hqBundle?.error ??
                    featureIncompatibleMessage(t, {
                      feature: hqBundle?.id ?? HQ_BUNDLE_ID,
                      featureName: hqBundle?.name ?? t.featureBundles["inpaint-hq"].name,
                      compatibilityReason: hqBundle?.compatibilityReason ?? undefined,
                    }))
                  : format(t.features.requiresDownload, { size: hqSize }))}
            </p>
            {!hqIncompatible &&
              !hqRemoteGateMessage &&
              (isAdmin ? (
                <button
                  type="button"
                  data-testid="eraser-install-hq"
                  onClick={() => installBundle(HQ_BUNDLE_ID)}
                  disabled={!!hqInstalling || hqQueued}
                  className="mt-2 inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground disabled:opacity-50"
                >
                  {hqInstalling || hqQueued ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Download className="h-3.5 w-3.5" />
                  )}
                  {hqInstalling || hqQueued
                    ? t.settings.aiFeatures.installing
                    : format(t.features.enableButton, {
                        name: bundleName(
                          t,
                          hqBundle ?? {
                            id: HQ_BUNDLE_ID,
                            name: t.featureBundles["inpaint-hq"].name,
                          },
                        ),
                      })}
                </button>
              ) : (
                <p className="mt-1 text-xs text-muted-foreground">
                  {t.features.notEnabledDescription}
                </p>
              ))}
            {hqDisplayedError && (
              <p className="mt-1 text-xs text-destructive">{hqDisplayedError}</p>
            )}
          </div>
        )}
      </div>

      {/* Brush size (brush mode only) */}
      {mode === "brush" && (
        <div>
          <div className="flex justify-between items-center">
            <label htmlFor="eraser-brush-size" className="text-xs text-muted-foreground">
              {t.toolSettings["erase-object"].brushSize}
            </label>
            <span className="text-xs font-mono text-foreground">{brushSize}px</span>
          </div>
          <input
            id="eraser-brush-size"
            type="range"
            min={5}
            max={100}
            value={brushSize}
            onChange={(e) => setBrushSize(Number(e.target.value))}
            className="w-full mt-1"
          />
          <div className="flex justify-between text-[10px] text-muted-foreground mt-0.5">
            <span>{t.toolSettings["erase-object"].fine}</span>
            <span>{t.toolSettings["erase-object"].wide}</span>
          </div>
        </div>
      )}

      {/* Clear / Undo */}
      {hasStrokes && (
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => eraserRef.current?.undo()}
            className="flex-1 flex items-center justify-center gap-1.5 py-1.5 rounded-lg bg-muted text-muted-foreground hover:bg-primary/10 text-xs"
          >
            <Redo className="h-3.5 w-3.5" />
            {t.toolSettings["erase-object"].undo}
          </button>
          <button
            type="button"
            onClick={() => eraserRef.current?.clear()}
            className="flex-1 flex items-center justify-center gap-1.5 py-1.5 rounded-lg bg-muted text-muted-foreground hover:bg-primary/10 text-xs"
          >
            <Trash2 className="h-3.5 w-3.5" />
            {t.toolSettings["erase-object"].clear}
          </button>
        </div>
      )}

      {/* Output Format */}
      <div>
        <label htmlFor="eraser-format" className="text-xs text-muted-foreground">
          {t.toolSettings["erase-object"].outputFormat}
        </label>
        <select
          id="eraser-format"
          value={outputFormat}
          onChange={(e) => setOutputFormat(e.target.value)}
          className="w-full mt-1 px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground"
        >
          {OUTPUT_FORMATS.map((f) => (
            <option key={f} value={f}>
              {f.toUpperCase()}
            </option>
          ))}
        </select>
      </div>

      {/* Quality (lossy formats only) */}
      {LOSSY_FORMATS.includes(outputFormat) && (
        <div>
          <div className="flex justify-between items-center">
            <label htmlFor="eraser-quality" className="text-xs text-muted-foreground">
              {t.toolSettings["erase-object"].quality}
            </label>
            <span className="text-xs font-mono text-foreground">{quality}</span>
          </div>
          <input
            id="eraser-quality"
            type="range"
            min={1}
            max={100}
            step={1}
            value={quality}
            onChange={(e) => setQuality(Number(e.target.value))}
            className="w-full mt-1"
          />
        </div>
      )}

      {/* Hint */}
      {hasFile && !hasStrokes && (
        <p className="text-[10px] text-muted-foreground">
          {format(
            mode === "lasso"
              ? t.toolSettings["erase-object"].lassoHint
              : t.toolSettings["erase-object"].paintHint,
            // The canvas undoes on Cmd+Z and Ctrl+Z alike, so the OS rule picks the name.
            { shortcut: formatShortcut("mod+z") },
          )}
        </p>
      )}

      {/* Error */}
      {error && <p className="text-xs text-destructive-ink">{error}</p>}

      {/* Size info */}
      {currentEntry?.originalSize != null &&
        currentEntry?.processedSize != null &&
        currentEntry?.status === "completed" && (
          <div className="text-xs text-muted-foreground space-y-0.5">
            <p>
              {format(t.toolSettings["erase-object"].originalKb, {
                size: (currentEntry.originalSize / 1024).toFixed(1),
              })}
            </p>
            <p>
              {format(t.toolSettings["erase-object"].processedKb, {
                size: (currentEntry.processedSize / 1024).toFixed(1),
              })}
            </p>
          </div>
        )}

      {/* Process button */}
      {processing ? (
        <ProgressCard
          active={processing}
          phase={progressPhase === "idle" ? "uploading" : progressPhase}
          label={progressStage || t.toolSettings["erase-object"].progressLabel}
          percent={progressPercent}
          elapsed={elapsed}
        />
      ) : (
        <button
          type="button"
          data-testid="erase-object-submit"
          onClick={maskedFileCount > 1 ? handleProcessAll : handleProcess}
          disabled={!hasFile || (!hasStrokes && maskedFileCount === 0) || processing || needsHqPack}
          className="w-full py-2.5 rounded-lg bg-primary text-primary-foreground font-medium disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
        >
          {maskedFileCount > 1
            ? format(t.toolSettings["erase-object"].submitBatch, { count: maskedFileCount })
            : t.toolSettings["erase-object"].submit}
        </button>
      )}

      {/* Download */}
      {currentEntry?.processedUrl && (
        <ResultDownloadLink href={currentEntry.processedUrl} testId="erase-object-download" />
      )}
    </div>
  );
}
