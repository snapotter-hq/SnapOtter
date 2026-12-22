import { ANALYTICS_EVENTS } from "@snapotter/shared";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { ProgressCard } from "@/components/common/progress-card";
import { ResultDownloadLink } from "@/components/common/result-download-link";
import { useToolPresetBridge } from "@/components/tools/tool-presets";
import { useTranslation } from "@/contexts/i18n-context";
import { useSettleOnUnmount } from "@/hooks/use-settle-on-unmount";
import { track } from "@/lib/analytics";
import { failedAnswerMessage, formatHeaders, userErrorMessage } from "@/lib/api";
import { appUrl } from "@/lib/app-url";
import { format, plural } from "@/lib/format";
import { parseResultBody, reportMalformedResult } from "@/lib/progress-frames";
import { reportRunEndFailure } from "@/lib/run-end-report";
import { runEndWrites } from "@/lib/run-teardown";
import { createXhrWatchdog, type XhrWatchdog } from "@/lib/xhr-watchdog";
import { useFileStore } from "@/stores/file-store";

interface ImageToPdfResult {
  downloadUrl: string;
  compression?: { targetMet: boolean; jpegQuality: number; targetRequested: number };
}

const PAGE_SIZES: Record<string, [number, number]> = {
  A4: [595.28, 841.89],
  Letter: [612, 792],
  A3: [841.89, 1190.55],
  A5: [419.53, 595.28],
};

const PREVIEW_HEIGHT = 220;

function pdfResultFilenameFrom(downloadUrl: string): string | null {
  const last = downloadUrl.split("/").pop();
  if (!last) return null;
  try {
    return decodeURIComponent(last);
  } catch {
    return last;
  }
}

function PdfPagePreview({
  pageSize,
  orientation,
  margin,
  imgUrl,
}: {
  pageSize: string;
  orientation: "portrait" | "landscape";
  margin: number;
  imgUrl: string | null;
}) {
  const { t } = useTranslation();
  const ts = t.toolSettings["image-to-pdf"];
  const [imgSize, setImgSize] = useState<{ w: number; h: number } | null>(null);

  useEffect(() => {
    if (!imgUrl) {
      setImgSize(null);
      return;
    }
    const img = new Image();
    img.onload = () => setImgSize({ w: img.naturalWidth, h: img.naturalHeight });
    img.onerror = () => setImgSize(null);
    img.src = imgUrl;
  }, [imgUrl]);

  let [pageW, pageH] = PAGE_SIZES[pageSize] ?? PAGE_SIZES.A4;
  if (orientation === "landscape") [pageW, pageH] = [pageH, pageW];

  const scale = PREVIEW_HEIGHT / pageH;
  const previewW = pageW * scale;
  const previewH = PREVIEW_HEIGHT;
  const marginScaled = margin * scale;

  const contentW = previewW - marginScaled * 2;
  const contentH = previewH - marginScaled * 2;

  let imgStyle: React.CSSProperties | null = null;
  if (imgSize && imgUrl && contentW > 0 && contentH > 0) {
    const imgScale = Math.min(contentW / imgSize.w, contentH / imgSize.h, 1);
    const scaledW = imgSize.w * imgScale;
    const scaledH = imgSize.h * imgScale;
    imgStyle = {
      width: scaledW,
      height: scaledH,
      position: "absolute" as const,
      left: marginScaled + (contentW - scaledW) / 2,
      top: marginScaled + (contentH - scaledH) / 2,
      objectFit: "contain" as const,
    };
  }

  return (
    <div>
      <p className="text-xs text-muted-foreground mb-2">{ts.preview}</p>
      <div className="flex justify-center">
        <div
          className="relative bg-white border border-border"
          style={{
            width: previewW,
            height: previewH,
            boxShadow: "2px 3px 8px rgba(0,0,0,0.10)",
            transition: "width 0.2s ease, height 0.2s ease",
          }}
        >
          {/* Margin area: dashed inner border */}
          {margin > 0 && (
            <div
              className="absolute border border-dashed border-blue-300/60"
              style={{
                left: marginScaled,
                top: marginScaled,
                width: contentW,
                height: contentH,
                transition: "all 0.2s ease",
              }}
            />
          )}
          {/* Image thumbnail */}
          {imgStyle && imgUrl && (
            <img
              src={imgUrl}
              alt={ts.preview}
              style={{ ...imgStyle, transition: "all 0.2s ease" }}
            />
          )}
          {/* Empty state placeholder */}
          {!imgUrl && (
            <div className="absolute inset-0 flex items-center justify-center">
              <span className="text-[10px] text-muted-foreground">{ts.noImage}</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
export function ImageToPdfSettings() {
  const { t, locale } = useTranslation();
  const ts = t.toolSettings["image-to-pdf"];
  const { files, selectedIndex, entries, error, setProcessing, setError } = useFileStore();
  const [pageSize, setPageSize] = useState<"A4" | "Letter" | "A3" | "A5">("A4");
  const [orientation, setOrientation] = useState<"portrait" | "landscape">("portrait");
  const [margin, setMargin] = useState(20);
  const [collate, setCollate] = useState(true);
  const [downloadUrl, setDownloadUrl] = useState<string | null>(null);
  const [targetSizeValue, setTargetSizeValue] = useState<string>("");
  const [targetSizeUnit, setTargetSizeUnit] = useState<"KB" | "MB">("MB");

  const presetSettings = useMemo<Record<string, unknown>>(
    () => ({
      pageSize,
      orientation,
      margin,
      collate,
      targetSizeValue,
      targetSizeUnit,
    }),
    [pageSize, orientation, margin, collate, targetSizeValue, targetSizeUnit],
  );
  const applyPreset = useCallback((next: Record<string, unknown>) => {
    if (
      next.pageSize === "A4" ||
      next.pageSize === "Letter" ||
      next.pageSize === "A3" ||
      next.pageSize === "A5"
    ) {
      setPageSize(next.pageSize);
    }
    if (next.orientation === "portrait" || next.orientation === "landscape") {
      setOrientation(next.orientation);
    }
    if (next.margin != null) setMargin(Number(next.margin));
    if (next.collate != null) setCollate(Boolean(next.collate));
    if (typeof next.targetSizeValue === "string") setTargetSizeValue(next.targetSizeValue);
    if (next.targetSizeUnit === "KB" || next.targetSizeUnit === "MB") {
      setTargetSizeUnit(next.targetSizeUnit);
    }
  }, []);
  useToolPresetBridge("image-to-pdf", presetSettings, applyPreset);
  const [compressionResult, setCompressionResult] = useState<{
    targetMet: boolean;
    jpegQuality: number;
    targetRequested: number;
  } | null>(null);

  // Local processing state so the ProgressCard renders reliably
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState({
    phase: "idle" as "idle" | "uploading" | "processing" | "complete",
    percent: 0,
    elapsed: 0,
  });
  const elapsedRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const processingTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const watchdogRef = useRef<XhrWatchdog | null>(null);
  const xhrRef = useRef<XMLHttpRequest | null>(null);
  const unsubscribeRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      if (elapsedRef.current) clearInterval(elapsedRef.current);
      if (processingTimerRef.current) clearInterval(processingTimerRef.current);
      watchdogRef.current?.clear();
    };
  }, []);

  const stopTimers = () => {
    if (elapsedRef.current) clearInterval(elapsedRef.current);
    if (processingTimerRef.current) clearInterval(processingTimerRef.current);
    watchdogRef.current?.clear();
    elapsedRef.current = null;
    processingTimerRef.current = null;
    watchdogRef.current = null;
  };

  // An abort fires neither onload nor onerror, so a run the unmount cuts off has to
  // be ended here, or `processing` stays set for good (#2304).
  useSettleOnUnmount(
    () => xhrRef.current !== null,
    () => {
      unsubscribeRef.current?.();
      unsubscribeRef.current = null;
      stopTimers();
      const xhr = xhrRef.current;
      xhrRef.current = null;
      xhr?.abort();
    },
  );

  const cleanup = () => {
    unsubscribeRef.current?.();
    unsubscribeRef.current = null;
    stopTimers();
    xhrRef.current = null;
    setBusy(false);
    setProcessing(false);
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: cleanup uses only stable refs and state setters
  const handleProcess = useCallback(() => {
    if (files.length === 0) return;

    track(ANALYTICS_EVENTS.TOOL_STARTED, {
      tool_id: "image-to-pdf",
      is_batch: false,
      file_count: files.length,
    });

    const { entries: startEntries, selectedIndex: capturedIndex } = useFileStore.getState();
    const capturedEntryId = startEntries[capturedIndex]?.id ?? startEntries[0]?.id;

    unsubscribeRef.current?.();
    xhrRef.current?.abort();
    stopTimers();

    // The request is made, and the ref set, before the store flag goes up: a throw
    // between the two would leave `processing` set with nothing for the unmount to
    // end (#2304).
    const xhr = new XMLHttpRequest();
    xhrRef.current = xhr;

    // flushSync forces React to paint the ProgressCard before the XHR starts,
    // so users always see feedback even if the request completes quickly.
    flushSync(() => {
      for (const entry of useFileStore.getState().entries) {
        if (entry.processedUrl) {
          useFileStore.getState().updateEntryById(entry.id, {
            processedUrl: null,
            processedPreviewUrl: null,
            processedFilename: null,
            status: "pending",
            error: null,
          });
        }
      }
      setError(null);
      setDownloadUrl(null);
      setCompressionResult(null);
      setBusy(true);
      setProcessing(true);
      setProgress({ phase: "uploading", percent: 0, elapsed: 0 });
    });

    let storeReset = false;
    const unsubscribe = useFileStore.subscribe((state) => {
      const hasRunEntry =
        startEntries.length > 0
          ? startEntries.every((b) => state.entries.some((e) => e.id === b.id && e.file === b.file))
          : state.entries.length > 0;
      if (!state.processing || !hasRunEntry) {
        storeReset = true;
        if (xhrRef.current === xhr) xhrRef.current = null;
        if (unsubscribeRef.current === unsubscribe) unsubscribeRef.current = null;
        unsubscribe();
        stopTimers();
        setBusy(false);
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

    try {
      const startTime = Date.now();
      elapsedRef.current = setInterval(() => {
        setProgress((prev) => ({ ...prev, elapsed: Math.floor((Date.now() - startTime) / 1000) }));
      }, 1000);

      const formData = new FormData();
      for (const file of files) {
        formData.append("file", file);
      }
      const settings: Record<string, unknown> = { pageSize, orientation, margin, collate };
      if (targetSizeValue.trim() !== "") {
        const numVal = Number.parseFloat(targetSizeValue);
        if (!Number.isNaN(numVal) && numVal > 0) {
          settings.targetSize = { value: numVal, unit: targetSizeUnit };
        }
      }
      formData.append("settings", JSON.stringify(settings));

      const watchdog = createXhrWatchdog(xhr, 300_000, () => xhrRef.current === xhr && !storeReset);
      watchdogRef.current = watchdog;

      xhr.upload.onprogress = (event) => {
        if (xhrRef.current !== xhr || storeReset) return;
        watchdog.onUploadProgress(event);
        if (event.lengthComputable) {
          const uploadPercent = (event.loaded / event.total) * 40;
          setProgress((prev) =>
            prev.phase === "uploading" ? { ...prev, percent: uploadPercent } : prev,
          );
        }
      };

      xhr.upload.onload = () => {
        if (xhrRef.current !== xhr || storeReset) return;
        watchdog.onUploadLoad();
        setProgress((prev) => ({ ...prev, phase: "processing", percent: 40 }));
        const step = (95 - 40) / 90;
        processingTimerRef.current = setInterval(() => {
          setProgress((prev) => {
            if (prev.phase !== "processing") return prev;
            return { ...prev, percent: Math.min(95, prev.percent + step) };
          });
        }, 500);
      };

      xhr.onload = () => {
        watchdog.clear();
        endSubscription();
        if (xhrRef.current !== xhr || storeReset) return;
        stopTimers();
        if (xhr.status >= 200 && xhr.status < 300) {
          let result: ImageToPdfResult;
          try {
            result = parseResultBody<ImageToPdfResult>(xhr.responseText);
          } catch (err) {
            reportMalformedResult(err, { status: xhr.status, toolId: "image-to-pdf" });
            const teardownError = runEndWrites([
              () => setError(t.toolSettings["image-to-pdf"].parseResponseFailed),
              cleanup,
            ]);
            if (teardownError) throw teardownError.cause;
            return;
          }
          try {
            if (capturedEntryId) {
              useFileStore.getState().updateEntryById(capturedEntryId, {
                processedUrl: result.downloadUrl,
                processedFilename: pdfResultFilenameFrom(result.downloadUrl),
                status: "completed",
              });
            }
            setDownloadUrl(result.downloadUrl);
            setCompressionResult(result.compression ?? null);
            setProgress((prev) => ({ ...prev, phase: "complete", percent: 100 }));
          } catch (err) {
            const teardownError = runEndWrites([
              () => setError(t.errors.jobTrackingFailed),
              cleanup,
            ]);
            if (teardownError) {
              reportRunEndFailure(
                "Ending a sync tool run after a result handling error failed",
                teardownError.cause,
                "image-to-pdf",
              );
            }
            throw err;
          }
          cleanup();
          return;
        }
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
            format(t.toolSettings["image-to-pdf"].creationFailedWithStatus, {
              status: xhr.status,
            }),
          );
        }
        const teardownError = runEndWrites([() => setError(message), cleanup]);
        if (teardownError) throw teardownError.cause;
      };

      xhr.onerror = () => {
        watchdog.clear();
        endSubscription();
        if (xhrRef.current !== xhr || storeReset) return;
        const teardownError = runEndWrites([
          () => setError(t.toolSettings["image-to-pdf"].networkErrorCreation),
          cleanup,
        ]);
        if (teardownError) throw teardownError.cause;
      };

      xhr.ontimeout = () => {
        watchdog.clear();
        endSubscription();
        if (xhrRef.current !== xhr || storeReset) return;
        const teardownError = runEndWrites([
          () => setError(t.toolSettings["image-to-pdf"].requestTimedOut),
          cleanup,
        ]);
        if (teardownError) throw teardownError.cause;
      };

      xhr.open("POST", appUrl("/api/v1/tools/image/image-to-pdf"));
      formatHeaders().forEach((value, key) => {
        xhr.setRequestHeader(key, value);
      });
      watchdog.send(formData);
    } catch (err) {
      endSubscription();
      const teardownError = runEndWrites([
        () => {
          if (!storeReset) {
            setError(userErrorMessage(t, err, t.toolSettings["image-to-pdf"].networkErrorCreation));
          }
        },
        cleanup,
      ]);
      if (teardownError) throw teardownError.cause;
    }
  }, [
    files,
    pageSize,
    orientation,
    margin,
    collate,
    targetSizeValue,
    targetSizeUnit,
    setProcessing,
    setError,
    t,
  ]);

  const hasFiles = files.length > 0;

  return (
    <div className="space-y-4">
      <p className="text-xs text-muted-foreground">
        {format(plural(files.length, ts.imageCount, locale), {
          count: files.length,
          mode: collate ? ts.singlePdfMode : ts.separatePdfMode,
        })}
        .
      </p>

      {files.length > 1 && (
        <label className="flex items-center gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={collate}
            onChange={(e) => setCollate(e.target.checked)}
            className="rounded border-border"
          />
          <span className="text-xs text-foreground">{ts.combineAllImages}</span>
        </label>
      )}

      <div>
        <label htmlFor="image-to-pdf-page-size" className="text-xs text-muted-foreground">
          {ts.pageSize}
        </label>
        <select
          id="image-to-pdf-page-size"
          value={pageSize}
          onChange={(e) => setPageSize(e.target.value as typeof pageSize)}
          className="w-full mt-0.5 px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground"
        >
          <option value="A4">A4</option>
          <option value="Letter">{ts.pageSizeLetter}</option>
          <option value="A3">A3</option>
          <option value="A5">A5</option>
        </select>
      </div>

      <div>
        <p className="text-xs text-muted-foreground">{ts.orientation}</p>
        <div className="flex gap-1 mt-1">
          <button
            type="button"
            onClick={() => setOrientation("portrait")}
            className={`flex-1 text-xs py-1.5 rounded ${orientation === "portrait" ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}
          >
            {ts.portrait}
          </button>
          <button
            type="button"
            onClick={() => setOrientation("landscape")}
            className={`flex-1 text-xs py-1.5 rounded ${orientation === "landscape" ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}
          >
            {ts.landscape}
          </button>
        </div>
      </div>

      <div>
        <div className="flex justify-between items-center">
          <label htmlFor="image-to-pdf-margin" className="text-xs text-muted-foreground">
            {ts.margin}
          </label>
          <span className="text-xs font-mono text-foreground">{margin}pt</span>
        </div>
        <input
          id="image-to-pdf-margin"
          type="range"
          min={0}
          max={100}
          value={margin}
          onChange={(e) => setMargin(Number(e.target.value))}
          className="w-full mt-1"
        />
      </div>

      <div>
        <label htmlFor="image-to-pdf-target-size" className="text-xs text-muted-foreground">
          {ts.targetSizeLabel}
        </label>
        <div className="flex gap-2 mt-0.5">
          <input
            id="image-to-pdf-target-size"
            type="number"
            min={0}
            step="any"
            placeholder={format(t.common.examplePlaceholder, { value: "2" })}
            value={targetSizeValue}
            onChange={(e) => setTargetSizeValue(e.target.value)}
            className="flex-1 px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground"
            data-testid="image-to-pdf-target-size-value"
          />
          <select
            value={targetSizeUnit}
            onChange={(e) => setTargetSizeUnit(e.target.value as "KB" | "MB")}
            className="px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground"
            data-testid="image-to-pdf-target-size-unit"
          >
            <option value="KB">KB</option>
            <option value="MB">MB</option>
          </select>
        </div>
        <p className="text-[10px] text-muted-foreground mt-1">{ts.targetSizeHint}</p>
      </div>

      <PdfPagePreview
        pageSize={pageSize}
        orientation={orientation}
        margin={margin}
        imgUrl={entries[selectedIndex]?.blobUrl ?? entries[0]?.blobUrl ?? null}
      />

      {error && <p className="text-xs text-destructive-ink">{error}</p>}

      {busy ? (
        <ProgressCard
          active={busy}
          phase={progress.phase === "idle" ? "uploading" : progress.phase}
          label={ts.progressLabel}
          stage={
            progress.phase === "uploading"
              ? ts.uploadingImages
              : format(ts.processingPages, { count: files.length })
          }
          percent={progress.percent}
          elapsed={progress.elapsed}
        />
      ) : (
        <button
          type="button"
          data-testid="image-to-pdf-submit"
          onClick={handleProcess}
          disabled={!hasFiles || busy}
          className="w-full py-2.5 rounded-lg bg-primary text-primary-foreground font-medium disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
        >
          {collate
            ? format(ts.submitCollate, { count: files.length })
            : format(ts.submitSeparate, { count: files.length })}
        </button>
      )}

      {downloadUrl && (
        <ResultDownloadLink
          href={downloadUrl}
          testId="image-to-pdf-download"
          label={collate ? ts.downloadPdf : ts.downloadZip}
        />
      )}

      {compressionResult && (
        <div
          data-testid="image-to-pdf-compression-result"
          className={`text-xs px-3 py-2 rounded ${
            compressionResult.targetMet
              ? "bg-green-500/10 text-success-ink"
              : "bg-amber-500/10 text-amber-700 dark:text-amber-400"
          }`}
        >
          {compressionResult.targetMet ? (
            <span>
              {format(ts.targetMetWithQuality, { quality: compressionResult.jpegQuality })}
            </span>
          ) : (
            <span>{ts.targetSizeNotMet}</span>
          )}
        </div>
      )}
    </div>
  );
}
