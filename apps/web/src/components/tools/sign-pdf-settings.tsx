import { ANALYTICS_EVENTS, type FeedbackErrorCategory, SafeError } from "@snapotter/shared";
import { Smartphone } from "lucide-react";
import type React from "react";
import { useRef, useState } from "react";
import { ResultDownloadLink } from "@/components/common/result-download-link";
import { useTranslation } from "@/contexts/i18n-context";
import { useSettleOnUnmount } from "@/hooks/use-settle-on-unmount";
import { captureHandledError, track } from "@/lib/analytics";
import { failedAnswerMessage, formatHeaders, userErrorMessage } from "@/lib/api";
import { appUrl, resolveServerUrls } from "@/lib/app-url";
import { type AbandonedJobTracker, trackAbandonedJob } from "@/lib/cancel-abandoned-job";
import { format } from "@/lib/format";
import { jobProgressUrl, progressUrlFromResponseText } from "@/lib/job-progress-url";
import { isLoopbackHost } from "@/lib/loopback";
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
import {
  addSignature,
  deleteSignature,
  listSignatures,
  type SavedSignature,
} from "@/lib/signature-store";
import { generateId } from "@/lib/utils";
import { safeRandomUUID } from "@/lib/uuid";
import { createXhrWatchdog, type XhrWatchdog } from "@/lib/xhr-watchdog";
import { displayStoredError, useFileStore } from "@/stores/file-store";
import type { SignCanvasRef } from "./sign-canvas";
import { SignPdfHandoff } from "./sign-pdf-handoff";
import { SignaturePad } from "./signature-pad";

const SSE_STALL_TIMEOUT_MS = 5 * 60_000;

/** A result checkToolResult passed: it always carries a download URL. */
type SignResult = Record<string, unknown> & { downloadUrl: string };

interface ProgressHandlers {
  onProgress?: (percent: number) => void;
  onComplete: (result: SignResult) => void;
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
   * a large PDF still uploading while the stream is quiet isn't called stalled
   * (#1968). Does nothing once the subscription has ended.
   */
  touch: () => void;
  /** Move the stream to the server's progress URL (a per-job token, #6417). */
  retarget: (progressUrl: string) => void;
}

/**
 * Subscribe to async (202) job progress with the same mobile-resilient recovery
 * as the standard tool processor (PRs #203/#204). Reconnects on tab refocus (the
 * progress endpoint replays the terminal frame from Redis and, after that cache
 * expires, from the durable job record, so a job that finished while SSE was dead
 * still resolves) and arms a stall timeout that fails gracefully instead of
 * hanging at the last percent. The caller must `stop()` it on sync completion,
 * error, or unmount, and should `touch()` it while the upload is moving.
 */
export function subscribeSignPdfJobProgress(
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
      // twin of a sync 2xx body with no downloadUrl (#1740). It used to fall
      // through to the progress branch and wait out the stall timer (#1885).
      // It ends the run outside the catch below, so a throw while showing the
      // error can't relabel it as ours (#1830).
      let completed: SignResult | null = null;
      if (data.type === "single" && data.phase === "complete") {
        try {
          completed = checkToolResult<SignResult>(data.result);
        } catch (err) {
          cleanup();
          // Reported first: a throw from onFailed's store writes must not lose it.
          reportMalformedResult(err, { toolId: "sign-pdf" });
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
            "Ending a Sign PDF run after a stream handling error failed",
            teardownErr,
            "sign-pdf",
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
function cancelIfHandlingFailed(failure: JobFailure, abandonedJob: AbandonedJobTracker) {
  if ("reason" in failure && failure.reason === "trackingFailed") {
    abandonedJob.onAccepted();
    abandonedJob.cancelOnStall();
  }
}

/**
 * The name the server gave the signed PDF (`<original>_signed.pdf`), which it
 * puts in the download URL's last segment. The navigation guard offers a result
 * under this name; without it the signed file would be offered under the name
 * of the file that went in.
 */
function signedFilenameFrom(downloadUrl: string): string | null {
  const last = downloadUrl.split("/").pop();
  if (!last) return null;
  try {
    return decodeURIComponent(last);
  } catch {
    // A malformed percent sequence is still a usable name.
    return last;
  }
}

export interface SignProps {
  canvasRef: React.RefObject<SignCanvasRef | null>;
  hasSelection: boolean;
  placementCount: number;
  staleEntryId?: string | null;
  onStaleEntryChange?: (entryId: string | null) => void;
}

export function SignPdfSettings({ signProps }: { signProps?: SignProps }) {
  const { t } = useTranslation();
  const sp = t.toolSettings["sign-pdf"];
  const { currentEntry, error: storeError } = useFileStore();
  const [sigs, setSigs] = useState<SavedSignature[]>(() => listSignatures());
  const [padOpen, setPadOpen] = useState(false);
  const [phoneOpen, setPhoneOpen] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [progress, setProgress] = useState(0);
  const [localError, setLocalError] = useState<{
    entryId: string | undefined;
    message: string;
  } | null>(null);
  const [localDownload, setLocalDownload] = useState<{
    entryId: string | undefined;
    url: string;
  } | null>(null);
  const [localStaleEntryId, setLocalStaleEntryId] = useState<string | null>(null);
  const staleEntryId =
    signProps?.staleEntryId !== undefined ? signProps.staleEntryId : localStaleEntryId;
  const setStaleEntryId = (entryId: string | null) => {
    setLocalStaleEntryId(entryId);
    signProps?.onStaleEntryChange?.(entryId);
  };
  const stopRunRef = useRef<() => void>(() => {});
  /** Set while this panel owns the store's processing flag; see endRun. */
  const runOwnedRef = useRef(false);
  /** The entry whose sign request is currently in flight, if any. */
  const signingEntryIdRef = useRef<string | null>(null);

  const setError = (message: string | null, entryId = currentEntry?.id) =>
    setLocalError(message === null ? null : { entryId, message });
  const setDownloadUrl = (url: string | null, entryId = currentEntry?.id) =>
    setLocalDownload(url === null ? null : { entryId, url });

  // Tear down the whole run if the panel unmounts mid-job, not just its SSE.
  //
  // The request has to be aborted, the way use-tool-processor aborts its own:
  // a stale onload still runs, still calls endRun, and endRun writes the file
  // store's processing flag, which by then belongs to whatever the next page
  // started. The guard would go quiet during someone else's run.
  //
  // Aborting is not enough on its own. A 202 has already been answered, so
  // there is no request left to abort, and the SSE that would have ended the
  // run goes with this panel: the flag would stay on with nothing left to clear
  // it, and the guard would warn forever about a sign that is over (#1122).
  //
  // Crossing the layout breakpoint also remounts this panel, whose own state is
  // local, so useSettleOnUnmount leaves the interrupted message on the store,
  // stopRunRef marks the entry failed, and a job the server already took is
  // canceled (#2313).
  useSettleOnUnmount(
    () => runOwnedRef.current,
    () => stopRunRef.current(),
  );

  const refresh = () => setSigs(listSignatures());

  const markPlacementsEdited = () => {
    setDownloadUrl(null);
    if (
      currentEntry &&
      (signingEntryIdRef.current === currentEntry.id ||
        currentEntry.processedUrl ||
        (localDownload && localDownload.entryId === currentEntry.id))
    ) {
      setStaleEntryId(currentEntry.id);
    }
  };

  const handleSavePad = (dataUrl: string, remember: boolean) => {
    const sig: SavedSignature = remember
      ? addSignature(dataUrl)
      : { id: safeRandomUUID(), dataUrl, createdAt: Date.now() };
    if (remember) refresh();
    signProps?.canvasRef.current?.addSignature(sig);
    markPlacementsEdited();
    setPadOpen(false);
  };

  // A signature captured on the phone is a one-off like an unremembered pad
  // signature: it goes straight onto the page and never into saved signatures.
  const handlePhoneSignature = (signature: SavedSignature) => {
    signProps?.canvasRef.current?.addSignature(signature);
    markPlacementsEdited();
    setPhoneOpen(false);
  };

  const handleApply = async () => {
    const canvas = signProps?.canvasRef.current;
    const file = currentEntry?.file;
    if (!canvas || !file) return;
    if (!canvas.hasPlacements()) {
      setError(sp.addFirst);
      return;
    }
    track(ANALYTICS_EVENTS.TOOL_STARTED, {
      tool_id: "sign-pdf",
      is_batch: false,
      file_count: 1,
    });
    // The entry this run belongs to, read before anything can await. The
    // thumbnail strip is not gated on the run, so the selection can move while
    // the PDF is being signed; a result written to the live selection would
    // land on a bystander entry and the signed file would go unguarded.
    const capturedIndex = useFileStore.getState().selectedIndex;
    // Which file that index held, so a failure finds its own entry even after
    // a reorder, and leaves alone a fresh file that took the slot.
    const capturedEntryId = useFileStore.getState().entries[capturedIndex]?.id;

    let runFailed = false;
    let settled = false;
    let landed = false;
    let landingResult = false;
    let watchdog: XhrWatchdog | null = null;

    const failEntry = (message: string, category?: FeedbackErrorCategory) => {
      try {
        if (!capturedEntryId) return;
        const { entries, updateEntryById } = useFileStore.getState();
        const status = entries.find((e) => e.id === capturedEntryId)?.status;
        if (status && (status !== "completed" || !landingResult)) {
          updateEntryById(capturedEntryId, {
            processedUrl: null,
            processedPreviewUrl: null,
            processedFilename: null,
            status: "failed",
            error: message,
            errorCategory: category ?? null,
          });
        }
      } catch (err) {
        console.error("Failing the Sign PDF run's entry failed", err);
        // The console alone never reaches Sentry (#1882).
        reportRunEndFailure("Failing a Sign PDF run's entry failed", err, "sign-pdf");
      }
    };

    // Set before the run claims the store flag, so an unmount during setup never
    // runs the previous run's closure (#2313).
    stopRunRef.current = () => {
      runOwnedRef.current = false;
      signingEntryIdRef.current = null;
      if (useFileStore.getState().processing) {
        failEntry(t.errors.runInterrupted, "processing_error");
      }
    };

    /** Both copies of the flag, together. One cleared without the other leaves
     *  the guard warning about a run that is over, with no way to answer it. */
    const endRun = () => {
      watchdog?.clear();
      runOwnedRef.current = false;
      signingEntryIdRef.current = null;
      setProcessing(false);
      useFileStore.getState().setProcessing(false);
    };

    /**
     * Ends a run that failed. Besides the panel's error and endRun, the
     * failure goes on the run's own entry, so the thumbnail strip marks it
     * failed and the page offers its report-issue button (#1969). `category`
     * is for messages that are translated, which can't be classified from
     * their text.
     *
     * Like use-tool-processor's endSyncRun, each write is guarded on its own
     * and the entry write always runs: a store listener that throws while the
     * run ends must not leave the entry pending. The first teardown error is
     * rethrown after it, so it still surfaces; the entry write itself logs and
     * reports instead of throwing. The entry is found by id, so a reorder or a
     * fresh file in the slot can't redirect the failure, and an entry already
     * holding this run's result keeps it. Once per run: the progress stream
     * calls onFailed again as a tracking failure when the first call throws,
     * and that retry must not replace the server's message (#2498).
     */
    const failRun = (message: string, category?: FeedbackErrorCategory) => {
      watchdog?.clear();
      if (runFailed) return;
      runFailed = true;
      settled = true;
      let teardown: { cause: unknown } | null = null;
      for (const write of [() => setError(message, capturedEntryId), endRun]) {
        try {
          write();
        } catch (cause) {
          teardown ??= { cause };
        }
      }
      failEntry(message, category);
      if (teardown) throw teardown.cause;
    };

    setError(null);
    setDownloadUrl(null);
    setProgress(0);
    setProcessing(true);
    runOwnedRef.current = true;
    signingEntryIdRef.current = capturedEntryId ?? null;
    try {
      if (useFileStore.getState().error !== null) {
        useFileStore.getState().setError(null);
        if (!runOwnedRef.current) return;
      }
      // The state above draws this panel; the copy below is what the navigation
      // guard reads, and it is the only reason the store is touched here.
      // Clearing the entry's result also clears its claim (see the `claimed`
      // invariant in file-store), so a second run cannot inherit the first's.
      useFileStore.getState().setProcessing(true);
      if (!runOwnedRef.current) return;
      if (capturedEntryId) {
        useFileStore.getState().updateEntryById(capturedEntryId, {
          processedUrl: null,
          processedPreviewUrl: null,
          processedFilename: null,
          status: "pending",
          error: null,
        });
        if (!runOwnedRef.current) return;
      }
      if (staleEntryId === capturedEntryId) {
        setStaleEntryId(null);
      }
    } catch (err) {
      if (runOwnedRef.current) {
        try {
          failRun(jobFailureMessage({ reason: "trackingFailed" }, t.errors), "processing_error");
        } catch (teardownErr) {
          console.error("Ending the run after a start error failed", teardownErr);
          reportRunEndFailure("Ending a tool run after its start failed", teardownErr, "sign-pdf");
        }
      }
      throw err;
    }

    const exported = await canvas.exportPlacements().catch((cause: unknown) => {
      // Without this the run never ends: the button stays disabled and the
      // navigation guard warns for as long as the page is open. Reported
      // rather than swallowed, because catching it takes the rejection out of
      // Sentry's global handler.
      void captureHandledError(
        new SafeError("Signature export failed", { kind: "operational", cause }),
        { error_class: "operational", tool_id: "sign-pdf" },
      );
      return null;
    });
    if (!runOwnedRef.current) return;
    if (!exported) {
      failRun(sp.exportFailed, "processing_error");
      return;
    }
    const { pngs, placements } = exported;
    const clientJobId = generateId();

    /**
     * A fast sign answers twice: waitForJob returns 200 and the worker has
     * already published the terminal SSE frame, so both reach this panel for
     * one run. Only the first settles it, because a second write would reset
     * the claim the first one earned, and a result landing after the stream
     * failed the run would put the link up beside that error (#1885).
     */
    const landResult = (r: SignResult) => {
      if (settled) return;
      settled = true;
      landingResult = true;
      const url = r.downloadUrl;
      if (capturedEntryId) {
        useFileStore.getState().updateEntryById(capturedEntryId, {
          processedUrl: url,
          processedFilename: signedFilenameFrom(url),
          status: "completed",
          // processedSize stays null on purpose. tool-page renders its
          // ReviewPanel on `hasProcessed && processedSize != null`, and this
          // panel already offers the signed PDF, so filling the size in would
          // put a second download button beside this tool's own.
        });
        // An auto-saved result is already in the library, so it was never at risk.
        // Must follow the updateEntryById above; see the `claimed` invariant in file-store.
        if (typeof r.savedFileId === "string") {
          useFileStore.getState().markClaimedById(capturedEntryId);
        }
      }
      // Last, so a throw above never leaves the link up beside the error the
      // run ends with (#1354).
      setDownloadUrl(url, capturedEntryId);
      landed = true;
    };

    // The request outlives a progress stream that gave up on the run (a failed
    // frame, or the stall timer, which upload progress pushes back; see below).
    // Abort it then, and drop whatever it answers after, or a late 200 puts the
    // signed PDF's link up beside the stall error and a late network error,
    // timeout, or 4xx replaces that error with its own (#1958).
    const xhr = new XMLHttpRequest();
    let abandoned = false;
    // Tracks upload completion and server acceptance (a 202 or a progress frame)
    // so an unmount after the upload keeps the request open until the 202 and
    // cancels the job (#2239, #2313).
    const abandonedJob = trackAbandonedJob(clientJobId, "sign-pdf");
    watchdog = createXhrWatchdog(xhr, 600_000, () => !abandoned && !settled);
    const abandonRequest = (keepRequest = false) => {
      watchdog?.clear();
      settled = true;
      abandoned = true;
      if (keepRequest) return;
      try {
        xhr.abort();
      } catch (_e) {
        console.debug("Ignored xhr.abort error:", _e);
      }
    };

    const subscription = subscribeSignPdfJobProgress(clientJobId, {
      onProgress: (percent) => {
        if (settled && !abandoned) return;
        abandonedJob.onAccepted();
        watchdog?.onUploadLoad();
        if (abandoned) {
          stopProgress();
          abandonRequest();
          return;
        }
        setProgress(percent);
      },
      onComplete: (r) => {
        if (abandoned) {
          abandonRequest();
          return;
        }
        if (settled) return;
        landResult(r);
        endRun();
      },
      onFailed: (failure) => {
        if (abandoned) {
          abandonRequest();
          return;
        }
        if (landed) return;
        if (settled && !("reason" in failure && failure.reason === "trackingFailed")) return;
        cancelIfHandlingFailed(failure, abandonedJob);
        abandonRequest();
        // A failure with a reason shows one of our translated messages; a
        // server message is English and classifies from its text.
        failRun(
          jobFailureMessage(failure, t.errors),
          "message" in failure ? undefined : "processing_error",
        );
      },
      onStall: () => {
        if (abandoned) {
          abandonRequest();
          return;
        }
        if (settled) return;
        abandonedJob.cancelOnStall();
        abandonRequest();
        failRun(sp.stall, "timeout");
      },
    });
    const stopProgress = subscription.stop;
    stopRunRef.current = () => {
      runOwnedRef.current = false;
      signingEntryIdRef.current = null;
      const keepRequest = abandonedJob.keepRequestOnStop();
      try {
        // When the upload finished and the server hasn't accepted the job yet,
        // keep both the request and the stream open: sign-pdf waits in
        // waitForJob before answering 202, so the worker's progress frame may
        // be the first proof the job exists (#2239).
        if (!keepRequest) stopProgress();
      } finally {
        abandonRequest(keepRequest);
        if (useFileStore.getState().processing) {
          failEntry(t.errors.runInterrupted, "processing_error");
        }
      }
    };

    const form = new FormData();
    form.append("file", file);
    form.append("placements", JSON.stringify(placements));
    form.append("clientJobId", clientJobId);
    // Forward the library file id (when the PDF came from the library) so the
    // worker auto-saves the signed result, honoring the chosen save mode
    // (new file by default, overwrite on request).
    if (currentEntry?.serverFileId) {
      form.append("fileId", currentEntry.serverFileId);
      form.append("saveMode", useFileStore.getState().librarySaveMode);
    }
    pngs.forEach((png, i) => {
      form.append(`sig${i}`, new File([png], `sig${i}.png`, { type: "image/png" }));
    });

    // The stall timer is armed before the upload starts, and on a quiet stream
    // only this keeps it from cutting off a large PDF that is still uploading
    // (#1968). The XHR watchdog bounds upload stalls at 120s and the
    // post-upload response wait at 600s (#3870).
    xhr.upload.onprogress = (e) => {
      subscription.touch();
      abandonedJob.onUploadProgress(e);
      watchdog?.onUploadProgress(e);
    };
    xhr.upload.onload = () => {
      abandonedJob.onUploadLoad();
      watchdog?.onUploadLoad();
    };
    xhr.onload = () => {
      watchdog?.clear();
      // 202 = async: the progress subscription drives completion via SSE.
      if (xhr.status === 202) {
        abandonedJob.onAccepted();
        const progressUrl = progressUrlFromResponseText(xhr.responseText);
        if (progressUrl) subscription.retarget(progressUrl);
      }
      // Once the stream has settled the run (landed the result, failed, or
      // stalled) or unmount abandoned it, a late sync answer must not touch the
      // panel, report a second malformed response, or clear a retry's flag (#1940).
      if (settled) {
        stopProgress();
        return;
      }
      if (xhr.status === 202) return;
      stopProgress();
      if (xhr.status >= 200 && xhr.status < 300) {
        // Only a body that isn't a result is the server's fault, and it gets
        // reported (#1740). A throw while landing a good result is our own
        // store writes failing: it ends the run the way the progress stream's
        // handling error does, and still surfaces (#1354, the sync twin of
        // #1287).
        let result: SignResult | null = null;
        try {
          result = parseResultBody<SignResult>(xhr.responseText);
        } catch (err) {
          failRun(t.errors.invalidResponse, "processing_error");
          reportMalformedResult(err, { status: xhr.status, toolId: "sign-pdf" });
          return;
        }
        try {
          landResult(result);
        } catch (err) {
          try {
            failRun(jobFailureMessage({ reason: "trackingFailed" }, t.errors), "processing_error");
          } catch (teardownErr) {
            console.error("Ending the run after a result handling error failed", teardownErr);
            // The console alone never reaches Sentry (#1882).
            reportRunEndFailure(
              "Ending a Sign PDF run after a result handling error failed",
              teardownErr,
              "sign-pdf",
            );
          }
          throw err;
        }
        endRun();
        return;
      }
      let message: string;
      try {
        const b = JSON.parse(xhr.responseText);
        message = failedAnswerMessage(
          t,
          b,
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
      // A 413 message is translated, so the category is what says the upload
      // was too big.
      failRun(message, xhr.status === 413 ? "upload_error" : undefined);
    };
    xhr.onerror = () => {
      watchdog?.clear();
      stopProgress();
      if (settled) return;
      failRun(t.errors.network, "upload_error");
    };
    xhr.ontimeout = () => {
      watchdog?.clear();
      stopProgress();
      if (settled) return;
      failRun(sp.timeout, "timeout");
    };
    try {
      xhr.open("POST", appUrl("/api/v1/tools/pdf/sign-pdf"));
      formatHeaders().forEach((value, key) => {
        xhr.setRequestHeader(key, value);
      });
      watchdog.send(form);
    } catch (err) {
      watchdog?.clear();
      try {
        stopProgress();
      } finally {
        if (!settled) {
          failRun(userErrorMessage(t, err, t.errors.network), "upload_error");
        }
      }
    }
  };

  const downloadUrl =
    localDownload && localDownload.entryId === currentEntry?.id ? localDownload.url : null;
  const error = localError && localError.entryId === currentEntry?.id ? localError.message : null;
  const isStale = staleEntryId !== null && staleEntryId === currentEntry?.id;
  const effectiveDownloadUrl = isStale ? null : (downloadUrl ?? currentEntry?.processedUrl ?? null);
  const shownError = displayStoredError(
    error ?? currentEntry?.error ?? storeError,
    t.tools.processing.canceled,
  );

  return (
    <div className="space-y-4">
      <div>
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
          {sp.yourSignatures}
        </p>
        <div className="mt-2 flex flex-wrap gap-2">
          {sigs.map((s) => (
            <div key={s.id} className="group relative">
              <button
                type="button"
                onClick={() => {
                  signProps?.canvasRef.current?.addSignature(s);
                  markPlacementsEdited();
                }}
                className="h-9 min-w-[60px] rounded border border-border bg-background p-1"
              >
                <img
                  src={s.dataUrl}
                  alt={sp.savedSignature}
                  className="h-full w-full object-contain"
                />
              </button>
              <button
                type="button"
                aria-label={sp.deleteSignature}
                onClick={() => {
                  deleteSignature(s.id);
                  refresh();
                }}
                className="absolute -end-1 -top-1 hidden h-4 w-4 rounded-full bg-destructive text-[10px] text-white group-hover:block pointer-coarse:block"
              >
                ✕
              </button>
            </div>
          ))}
          <button
            type="button"
            onClick={() => setPadOpen(true)}
            className="h-9 min-w-[60px] rounded border border-dashed border-border text-xs text-muted-foreground"
          >
            + {sp.newSignature}
          </button>
        </div>
        <p className="mt-1 text-[11px] text-muted-foreground">{sp.clickToPlace}</p>
        {/* The QR code carries this page's address, so a phone has to be able to open it. */}
        {currentEntry && !isLoopbackHost() && (
          <div className="mt-2">
            {phoneOpen ? (
              <SignPdfHandoff
                jobId={currentEntry.id}
                onSignature={handlePhoneSignature}
                onClose={() => setPhoneOpen(false)}
              />
            ) : (
              <button
                type="button"
                onClick={() => setPhoneOpen(true)}
                className="flex items-center gap-1.5 rounded border border-border px-2 py-1 text-xs text-muted-foreground"
              >
                <Smartphone className="h-3.5 w-3.5" aria-hidden="true" />
                {sp.handoff.open}
              </button>
            )}
          </div>
        )}
      </div>

      <div className="border-t border-border" />

      <div>
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
          {sp.selectedSignature}
        </p>
        <button
          type="button"
          disabled={!signProps?.hasSelection}
          onClick={() => {
            signProps?.canvasRef.current?.deleteSelected();
            markPlacementsEdited();
          }}
          className="mt-2 rounded border border-border px-2 py-1 text-xs text-destructive disabled:opacity-40"
        >
          ✕ {t.common.delete}
        </button>
        <p className="mt-1 text-[11px] text-muted-foreground">{sp.dragToAdjust}</p>
      </div>

      <p className="text-[11px] text-muted-foreground">{sp.disclaimer}</p>

      {shownError && <p className="text-sm text-destructive">{shownError}</p>}

      {effectiveDownloadUrl ? (
        <ResultDownloadLink
          href={effectiveDownloadUrl}
          toolId="sign-pdf"
          className="block w-full rounded-lg bg-primary py-2.5 text-center font-semibold text-primary-foreground"
        >
          {sp.downloadSigned}
        </ResultDownloadLink>
      ) : (
        <button
          type="button"
          disabled={processing || (signProps?.placementCount ?? 0) === 0}
          onClick={handleApply}
          className="w-full rounded-lg bg-primary py-2.5 font-semibold text-primary-foreground disabled:opacity-50"
        >
          {processing
            ? progress > 0
              ? format(sp.signingPercent, { percent: Math.round(progress) })
              : sp.signing
            : t.toolPage.applyAndDownload}
        </button>
      )}

      {padOpen && <SignaturePad onSave={handleSavePad} onCancel={() => setPadOpen(false)} />}
    </div>
  );
}
