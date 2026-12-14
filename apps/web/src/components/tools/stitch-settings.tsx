import { ANALYTICS_EVENTS } from "@snapotter/shared";
import { Loader2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ResultDownloadLink } from "@/components/common/result-download-link";
import { useToolPresetBridge } from "@/components/tools/tool-presets";
import { useTranslation } from "@/contexts/i18n-context";
import { useSettleOnUnmount } from "@/hooks/use-settle-on-unmount";
import { track } from "@/lib/analytics";
import { failedAnswerMessage, formatHeaders, userErrorMessage } from "@/lib/api";
import { appUrl } from "@/lib/app-url";
import { type FeedbackErrorCategory, feedbackCategoryOf } from "@/lib/feedback";
import { format as formatMessage } from "@/lib/format";
import { jobFailureMessage, parseResultBody, reportMalformedResult } from "@/lib/progress-frames";
import { reportRunEndFailure } from "@/lib/run-end-report";
import { runEndWrites } from "@/lib/run-teardown";
import { createXhrWatchdog, type XhrWatchdog } from "@/lib/xhr-watchdog";
import { displayStoredError, useFileStore } from "@/stores/file-store";

type Direction = "horizontal" | "vertical" | "grid";
type ResizeMode = "fit" | "original" | "stretch" | "crop";
type Alignment = "start" | "center" | "end";
type OutputFormat = "png" | "jpeg" | "webp" | "avif" | "jxl";

/** What the panel reads off the answer besides its URL. The API always sends them (#1857). */
const RESULT_FIELDS = ["jobId", "originalSize", "processedSize"] as const;

interface StitchResult {
  jobId: string;
  downloadUrl: string;
  originalSize: number;
  processedSize: number;
}

export function StitchSettings() {
  const { t } = useTranslation();
  const { files, currentEntry, processing, error, setProcessing, setError, setJobId } =
    useFileStore();

  const [direction, setDirection] = useState<Direction>("horizontal");
  const [gridColumns, setGridColumns] = useState(3);
  const [resizeMode, setResizeMode] = useState<ResizeMode>("fit");
  const [alignment, setAlignment] = useState<Alignment>("center");
  const [gap, setGap] = useState(0);
  const [border, setBorder] = useState(0);
  const [cornerRadius, setCornerRadius] = useState(0);
  const [backgroundColor, setBackgroundColor] = useState("#FFFFFF");
  const [format, setFormat] = useState<OutputFormat>("png");
  const [quality, setQuality] = useState(90);

  const presetSettings = useMemo(
    () => ({
      direction,
      gridColumns,
      resizeMode,
      alignment,
      gap,
      border,
      cornerRadius,
      backgroundColor,
      format,
      quality,
    }),
    [
      direction,
      gridColumns,
      resizeMode,
      alignment,
      gap,
      border,
      cornerRadius,
      backgroundColor,
      format,
      quality,
    ],
  );
  const applyPreset = useCallback((next: Record<string, unknown>) => {
    if (
      next.direction === "horizontal" ||
      next.direction === "vertical" ||
      next.direction === "grid"
    ) {
      setDirection(next.direction);
    }
    if (next.gridColumns != null) setGridColumns(Number(next.gridColumns));
    if (
      next.resizeMode === "fit" ||
      next.resizeMode === "original" ||
      next.resizeMode === "stretch" ||
      next.resizeMode === "crop"
    ) {
      setResizeMode(next.resizeMode);
    }
    if (next.alignment === "start" || next.alignment === "center" || next.alignment === "end") {
      setAlignment(next.alignment);
    }
    if (next.gap != null) setGap(Number(next.gap));
    if (next.border != null) setBorder(Number(next.border));
    if (next.cornerRadius != null) setCornerRadius(Number(next.cornerRadius));
    if (typeof next.backgroundColor === "string") setBackgroundColor(next.backgroundColor);
    if (typeof next.format === "string") setFormat(next.format as OutputFormat);
    if (next.quality != null) setQuality(Number(next.quality));
  }, []);
  useToolPresetBridge("stitch", presetSettings, applyPreset);
  const [downloadByEntry, setDownloadByEntry] = useState<Record<string, string>>({});
  const [uploadProgress, setUploadProgress] = useState(0);
  const watchdogRef = useRef<XhrWatchdog | null>(null);
  const xhrRef = useRef<XMLHttpRequest | null>(null);
  const unsubscribeRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      watchdogRef.current?.clear();
    };
  }, []);

  useSettleOnUnmount(
    () => xhrRef.current !== null,
    () => {
      unsubscribeRef.current?.();
      unsubscribeRef.current = null;
      watchdogRef.current?.clear();
      watchdogRef.current = null;
      const xhr = xhrRef.current;
      xhrRef.current = null;
      xhr?.abort();
    },
  );

  const handleProcess = () => {
    if (files.length < 2) return;
    const { entries: startEntries, selectedIndex } = useFileStore.getState();
    const capturedEntry = startEntries[selectedIndex] ?? startEntries[0];
    if (!capturedEntry) return;
    const entryId = capturedEntry.id;

    track(ANALYTICS_EVENTS.TOOL_STARTED, {
      tool_id: "stitch",
      is_batch: false,
      file_count: files.length,
    });

    unsubscribeRef.current?.();
    watchdogRef.current?.clear();
    watchdogRef.current = null;
    xhrRef.current?.abort();
    const xhr = new XMLHttpRequest();
    xhrRef.current = xhr;

    setError(null);
    setProcessing(true);
    setDownloadByEntry({});
    for (const entry of useFileStore.getState().entries) {
      if (
        entry.processedUrl !== null ||
        entry.processedPreviewUrl !== null ||
        entry.processedSize !== null ||
        entry.status !== "pending" ||
        entry.error !== null
      ) {
        if (entry.processedUrl?.startsWith("blob:")) {
          URL.revokeObjectURL(entry.processedUrl);
        }
        useFileStore.getState().updateEntryById(entry.id, {
          processedUrl: null,
          processedPreviewUrl: null,
          processedFilename: null,
          processedSize: null,
          status: "pending",
          error: null,
        });
      }
    }
    setUploadProgress(0);

    let storeReset = false;
    const unsubscribe = useFileStore.subscribe((state) => {
      const hasRunEntry =
        startEntries.length > 0
          ? startEntries.every((b) => state.entries.some((e) => e.id === b.id && e.file === b.file))
          : state.entries.length > 0;
      if (!state.processing || !hasRunEntry) {
        storeReset = true;
        watchdogRef.current?.clear();
        watchdogRef.current = null;
        if (xhrRef.current === xhr) xhrRef.current = null;
        if (unsubscribeRef.current === unsubscribe) unsubscribeRef.current = null;
        unsubscribe();
        if (state.processing) {
          setProcessing(false);
        }
        xhr.abort();
      }
    });
    unsubscribeRef.current = unsubscribe;

    const endSubscription = () => {
      if (unsubscribeRef.current === unsubscribe) {
        unsubscribeRef.current = null;
      }
      unsubscribe();
    };

    const failEntry = (message: string, category?: FeedbackErrorCategory) =>
      runEndWrites([
        () =>
          useFileStore.getState().updateEntryById(entryId, {
            processedUrl: null,
            processedPreviewUrl: null,
            processedFilename: null,
            processedSize: null,
            status: "failed",
            error: message,
            errorCategory: category ?? null,
          }),
        () => setProcessing(false),
      ]);

    try {
      const formData = new FormData();
      for (const file of files) {
        formData.append("file", file);
      }
      formData.append(
        "settings",
        JSON.stringify({
          direction,
          gridColumns,
          resizeMode,
          alignment,
          gap,
          border,
          cornerRadius,
          backgroundColor,
          format,
          quality,
        }),
      );

      const watchdog = createXhrWatchdog(xhr, 300_000, () => xhrRef.current === xhr && !storeReset);
      watchdogRef.current = watchdog;

      xhr.open("POST", appUrl("/api/v1/tools/image/stitch"));

      const headers = formatHeaders();
      headers.forEach((value, key) => {
        xhr.setRequestHeader(key, value);
      });

      xhr.upload.onprogress = (e) => {
        if (xhrRef.current !== xhr || storeReset) return;
        watchdog.onUploadProgress(e);
        if (e.lengthComputable) {
          setUploadProgress(Math.round((e.loaded / e.total) * 100));
        }
      };

      xhr.upload.onload = () => {
        if (xhrRef.current !== xhr || storeReset) return;
        watchdog.onUploadLoad();
      };

      xhr.onload = () => {
        watchdog.clear();
        if (watchdogRef.current === watchdog) watchdogRef.current = null;
        endSubscription();
        if (xhrRef.current !== xhr || storeReset) return;
        xhrRef.current = null;
        if (xhr.status >= 200 && xhr.status < 300) {
          // Only a body that isn't a result is the server's fault, and it gets
          // reported (#1740). A throw while landing a good one is our own
          // store write failing: it fails the run with the tracking message
          // and is rethrown so it still surfaces (#1795, after #1354).
          let result: StitchResult;
          try {
            result = parseResultBody<StitchResult>(xhr.responseText, RESULT_FIELDS);
          } catch (err) {
            reportMalformedResult(err, { status: xhr.status, toolId: "stitch" });
            const teardownError = failEntry(t.errors.invalidResponse, "processing_error");
            if (teardownError) throw teardownError.cause;
            return;
          }
          try {
            setJobId(result.jobId);
            useFileStore.getState().updateEntryById(entryId, {
              processedUrl: result.downloadUrl,
              processedPreviewUrl: null,
              processedFilename: null,
              status: "completed",
              originalSize: result.originalSize,
              processedSize: result.processedSize,
            });
            setDownloadByEntry((prev) => ({
              ...prev,
              [entryId]: result.downloadUrl,
            }));
          } catch (err) {
            const teardownError = failEntry(
              jobFailureMessage({ reason: "trackingFailed" }, t.errors),
              "processing_error",
            );
            if (teardownError) {
              reportRunEndFailure(
                "Ending a sync tool run after a result handling error failed",
                teardownError.cause,
                "stitch",
              );
            }
            throw err;
          }
          setProcessing(false);
        } else {
          let message: string;
          try {
            const body = JSON.parse(xhr.responseText);
            message = failedAnswerMessage(
              t,
              body,
              xhr.status,
              formatMessage(t.errors.failedWithStatus, { status: xhr.status }),
            );
          } catch {
            message = failedAnswerMessage(
              t,
              null,
              xhr.status,
              formatMessage(t.errors.failedWithStatus, { status: xhr.status }),
            );
          }
          const teardownError = failEntry(message, xhr.status === 413 ? "upload_error" : undefined);
          if (teardownError) throw teardownError.cause;
        }
      };

      xhr.onerror = () => {
        watchdog.clear();
        if (watchdogRef.current === watchdog) watchdogRef.current = null;
        endSubscription();
        if (xhrRef.current !== xhr || storeReset) return;
        xhrRef.current = null;
        const teardownError = failEntry(t.errors.network, "upload_error");
        if (teardownError) throw teardownError.cause;
      };

      xhr.ontimeout = () => {
        watchdog.clear();
        if (watchdogRef.current === watchdog) watchdogRef.current = null;
        endSubscription();
        if (xhrRef.current !== xhr || storeReset) return;
        xhrRef.current = null;
        const teardownError = failEntry(t.errors.requestTimedOut, "timeout");
        if (teardownError) throw teardownError.cause;
      };

      watchdog.send(formData);
    } catch (err) {
      watchdogRef.current?.clear();
      watchdogRef.current = null;
      endSubscription();
      if (xhrRef.current === xhr) xhrRef.current = null;
      if (!storeReset) {
        const teardownError = failEntry(
          userErrorMessage(t, err, t.toolSettings.stitch.stitchFailed),
          feedbackCategoryOf(err) ?? undefined,
        );
        if (teardownError) throw teardownError.cause;
      }
    }
  };

  const hasEnoughFiles = files.length >= 2;
  const displayError = displayStoredError(
    currentEntry?.error ?? error,
    t.tools.processing.canceled,
  );
  const downloadUrl =
    currentEntry && currentEntry.processedUrl !== null
      ? (downloadByEntry[currentEntry.id] ?? null)
      : null;

  return (
    <div className="space-y-4">
      {/* Layout */}
      <div>
        <p className="text-xs text-muted-foreground">{t.toolSettings.stitch.direction}</p>
        <div className="grid grid-cols-3 gap-1 mt-1">
          {(["horizontal", "vertical", "grid"] as const).map((d) => (
            <button
              type="button"
              key={d}
              onClick={() => setDirection(d)}
              className={`capitalize text-xs py-1.5 rounded ${direction === d ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}
            >
              {d}
            </button>
          ))}
        </div>
      </div>

      {direction === "grid" && (
        <div>
          <div className="flex justify-between items-center">
            <label htmlFor="stitch-grid-columns" className="text-xs text-muted-foreground">
              {t.toolSettings.stitch.gridColumns}
            </label>
            <span className="text-xs font-mono text-foreground">{gridColumns}</span>
          </div>
          <input
            id="stitch-grid-columns"
            type="range"
            min={2}
            max={10}
            value={gridColumns}
            onChange={(e) => setGridColumns(Number(e.target.value))}
            className="w-full mt-1"
          />
        </div>
      )}

      <div className="border-t border-border" />

      {/* Size Handling */}
      <div>
        <p className="text-xs text-muted-foreground">{t.toolSettings.stitch.resizeMode}</p>
        <div className="grid grid-cols-4 gap-1 mt-1">
          {(["fit", "original", "stretch", "crop"] as const).map((m) => (
            <button
              type="button"
              key={m}
              onClick={() => setResizeMode(m)}
              className={`capitalize text-xs py-1.5 rounded ${resizeMode === m ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}
            >
              {m}
            </button>
          ))}
        </div>
      </div>

      <div>
        <p className="text-xs text-muted-foreground">{t.toolSettings.stitch.alignment}</p>
        <div className="grid grid-cols-3 gap-1 mt-1">
          {(["start", "center", "end"] as const).map((a) => (
            <button
              type="button"
              key={a}
              onClick={() => setAlignment(a)}
              className={`capitalize text-xs py-1.5 rounded ${alignment === a ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}
            >
              {a}
            </button>
          ))}
        </div>
      </div>

      <div className="border-t border-border" />

      {/* Spacing & Border */}
      <div>
        <div className="flex justify-between items-center">
          <label htmlFor="stitch-gap" className="text-xs text-muted-foreground">
            {t.toolSettings.stitch.gap}
          </label>
          <span className="text-xs font-mono text-foreground">{gap}px</span>
        </div>
        <input
          id="stitch-gap"
          type="range"
          min={0}
          max={200}
          value={gap}
          onChange={(e) => setGap(Number(e.target.value))}
          className="w-full mt-1"
        />
      </div>

      <div>
        <div className="flex justify-between items-center">
          <label htmlFor="stitch-border" className="text-xs text-muted-foreground">
            {t.toolSettings.stitch.border}
          </label>
          <span className="text-xs font-mono text-foreground">{border}px</span>
        </div>
        <input
          id="stitch-border"
          type="range"
          min={0}
          max={50}
          value={border}
          onChange={(e) => setBorder(Number(e.target.value))}
          className="w-full mt-1"
        />
      </div>

      <div>
        <div className="flex justify-between items-center">
          <label htmlFor="stitch-corner-radius" className="text-xs text-muted-foreground">
            {t.toolSettings.stitch.cornerRadius}
          </label>
          <span className="text-xs font-mono text-foreground">{cornerRadius}px</span>
        </div>
        <input
          id="stitch-corner-radius"
          type="range"
          min={0}
          max={50}
          value={cornerRadius}
          onChange={(e) => setCornerRadius(Number(e.target.value))}
          className="w-full mt-1"
        />
      </div>

      <div>
        <label htmlFor="stitch-background-color" className="text-xs text-muted-foreground">
          {t.toolSettings.stitch.backgroundColor}
        </label>
        <input
          id="stitch-background-color"
          type="color"
          value={backgroundColor}
          onChange={(e) => setBackgroundColor(e.target.value)}
          className="w-full mt-0.5 h-8 rounded border border-border"
        />
      </div>

      <div className="border-t border-border" />

      {/* Output */}
      <div>
        <p className="text-xs text-muted-foreground">{t.toolSettings.stitch.format}</p>
        <div className="grid grid-cols-3 gap-1 mt-1">
          {(["png", "jpeg", "webp", "avif", "jxl"] as const).map((f) => (
            <button
              type="button"
              key={f}
              onClick={() => setFormat(f)}
              className={`uppercase text-xs py-1.5 rounded ${format === f ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}
            >
              {f}
            </button>
          ))}
        </div>
      </div>

      {(format === "jpeg" || format === "webp" || format === "avif" || format === "jxl") && (
        <div>
          <div className="flex justify-between items-center">
            <label htmlFor="stitch-quality" className="text-xs text-muted-foreground">
              {t.toolSettings.stitch.quality}
            </label>
            <span className="text-xs font-mono text-foreground">{quality}%</span>
          </div>
          <input
            id="stitch-quality"
            type="range"
            min={1}
            max={100}
            value={quality}
            onChange={(e) => setQuality(Number(e.target.value))}
            className="w-full mt-1"
          />
        </div>
      )}

      {displayError && <p className="text-xs text-destructive-ink">{displayError}</p>}

      {processing && (
        <div className="space-y-1">
          <div className="flex justify-between text-xs text-muted-foreground">
            <span>
              {uploadProgress < 100
                ? t.toolSettings.stitch.uploading
                : t.toolSettings.stitch.stitching}
            </span>
            {uploadProgress < 100 && <span>{uploadProgress}%</span>}
          </div>
          <div className="w-full h-1.5 bg-muted rounded-full overflow-hidden">
            {uploadProgress < 100 ? (
              <div
                className="h-full bg-primary rounded-full transition-[width] duration-200"
                style={{ width: `${uploadProgress}%` }}
              />
            ) : (
              <div className="h-full bg-primary rounded-full animate-pulse" />
            )}
          </div>
        </div>
      )}

      <button
        type="button"
        data-testid="stitch-submit"
        onClick={handleProcess}
        disabled={!hasEnoughFiles || processing}
        className="w-full py-2.5 rounded-lg bg-primary text-primary-foreground font-medium disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
      >
        {processing && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
        {processing
          ? uploadProgress < 100
            ? formatMessage(t.toolSettings.stitch.uploadingPercent, { percent: uploadProgress })
            : t.toolSettings.stitch.stitching
          : formatMessage(t.toolSettings.stitch.submitCount, { count: files.length })}
      </button>

      {downloadUrl && (
        <ResultDownloadLink
          href={downloadUrl}
          testId="stitch-download"
          label={t.toolSettings.stitch.downloadStitchedImage}
          claimEntryId={currentEntry?.id}
        />
      )}
    </div>
  );
}
