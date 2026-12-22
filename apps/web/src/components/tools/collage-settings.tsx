import { ANALYTICS_EVENTS } from "@snapotter/shared";
import { Download, Loader2 } from "lucide-react";
import { useCallback, useEffect, useMemo } from "react";
import { CollapsibleSection } from "@/components/common/collapsible-section";
import { useToolPresetBridge } from "@/components/tools/tool-presets";
import { useTranslation } from "@/contexts/i18n-context";
import { track } from "@/lib/analytics";
import { failedAnswerMessage, formatHeaders, userErrorMessage } from "@/lib/api";
import { appUrl } from "@/lib/app-url";
import {
  COLLAGE_TEMPLATES,
  type CollageTemplate,
  collageTemplateLabel,
  getTemplateById,
  getTemplatesForCount,
} from "@/lib/collage-templates";
import { format, plural } from "@/lib/format";
import { showIntakeIgnored } from "@/lib/intake-notice";
import { jobFailureMessage, parseResultBody, reportMalformedResult } from "@/lib/progress-frames";
import { reportRunEndFailure } from "@/lib/run-end-report";
import { cn } from "@/lib/utils";
import { createXhrWatchdog, type XhrWatchdog } from "@/lib/xhr-watchdog";
import {
  type AspectRatio,
  beginCollageRun,
  type OutputFormat,
  useCollageStore,
} from "@/stores/collage-store";
import { claimToolResult, collageResultKey } from "@/stores/tool-result-claims";

/** What the panel reads off the answer besides its URL. The API always sends them (#1857). */
const RESULT_FIELDS = ["jobId", "originalSize", "processedSize"] as const;

interface CollageResult {
  downloadUrl: string;
  processedSize: number;
  originalSize: number;
  jobId: string;
}

const ASPECT_RATIOS: AspectRatio[] = ["free", "1:1", "4:3", "3:2", "16:9", "9:16", "4:5"];

const OUTPUT_FORMATS: { value: OutputFormat; label: string }[] = [
  { value: "png", label: "PNG" },
  { value: "jpeg", label: "JPEG" },
  { value: "webp", label: "WebP" },
  { value: "avif", label: "AVIF" },
  { value: "jxl", label: "JXL" },
];

const BG_PRESETS = [
  { id: "white" as const, color: "#FFFFFF", border: true },
  { id: "black" as const, color: "#000000", border: false },
  { id: "transparent" as const, color: "transparent", border: true },
  { id: "custom" as const, color: null, border: true },
];

let activeCollageWatchdog: XhrWatchdog | null = null;
let collagePanelPaused = false;

export function CollageSettings() {
  const { t, locale } = useTranslation();
  const bgPresetLabels: Record<(typeof BG_PRESETS)[number]["id"], string> = {
    white: t.toolSettings.collage.bgWhite,
    black: t.toolSettings.collage.bgBlack,
    transparent: t.toolSettings.collage.bgNone,
    custom: t.toolSettings.collage.bgCustom,
  };
  const store = useCollageStore();
  const {
    images,
    templateId,
    cellAssignments,
    cellTransforms,
    gap,
    cornerRadius,
    backgroundColor,
    bgPreset,
    aspectRatio,
    outputFormat,
    quality,
    phase,
    resultUrl,
    resultSize,
    originalSize,
    error,
  } = store;

  const template = getTemplateById(templateId);

  const presetSettings = useMemo<Record<string, unknown>>(
    () => ({
      templateId,
      gap,
      cornerRadius,
      backgroundColor,
      bgPreset,
      aspectRatio,
      outputFormat,
      quality,
    }),
    [templateId, gap, cornerRadius, backgroundColor, bgPreset, aspectRatio, outputFormat, quality],
  );
  const applyPreset = useCallback((next: Record<string, unknown>) => {
    const s = useCollageStore.getState();
    if (typeof next.templateId === "string") s.setTemplateId(next.templateId);
    if (next.gap != null) s.setGap(Number(next.gap));
    if (next.cornerRadius != null) s.setCornerRadius(Number(next.cornerRadius));
    if (typeof next.backgroundColor === "string") s.setBackgroundColor(next.backgroundColor);
    if (
      next.bgPreset === "white" ||
      next.bgPreset === "black" ||
      next.bgPreset === "transparent" ||
      next.bgPreset === "custom"
    ) {
      s.setBgPreset(next.bgPreset);
    }
    if (typeof next.aspectRatio === "string") s.setAspectRatio(next.aspectRatio as AspectRatio);
    if (typeof next.outputFormat === "string") s.setOutputFormat(next.outputFormat as OutputFormat);
    if (next.quality != null) s.setQuality(Number(next.quality));
  }, []);
  useToolPresetBridge("collage", presetSettings, applyPreset);
  const imageCount = images.length;
  const hasImages = imageCount > 0;
  const assignedCount = template
    ? template.cells.reduce((count, _, i) => {
        const imgIdx = cellAssignments[i] ?? -1;
        return imgIdx >= 0 && images[imgIdx] ? count + 1 : count;
      }, 0)
    : 0;

  useEffect(() => {
    collagePanelPaused = false;
    activeCollageWatchdog?.resume();
    return () => {
      collagePanelPaused = true;
      activeCollageWatchdog?.pause();
    };
  }, []);

  const handleProcess = useCallback(async () => {
    if (!hasImages || !template || assignedCount === 0) return;

    track(ANALYTICS_EVENTS.TOOL_STARTED, {
      tool_id: "collage",
      is_batch: false,
      file_count: assignedCount,
    });

    store.setPhase("processing");
    store.setProgress(0);
    store.setError(null);

    activeCollageWatchdog?.clear();
    activeCollageWatchdog = null;

    let activeXhr: XMLHttpRequest | null = null;
    let watchdog: XhrWatchdog | null = null;
    let rejectXhr: ((err: Error) => void) | null = null;
    let delayTimer: ReturnType<typeof setTimeout> | null = null;
    let resolveDelay: (() => void) | null = null;
    const clearWatchdog = () => {
      watchdog?.clear();
      if (activeCollageWatchdog === watchdog) {
        activeCollageWatchdog = null;
      }
    };
    const run = beginCollageRun(() => {
      clearWatchdog();
      activeXhr?.abort();
      rejectXhr?.(new DOMException("Aborted", "AbortError"));
      if (delayTimer !== null) {
        clearTimeout(delayTimer);
        delayTimer = null;
      }
      resolveDelay?.();
    });

    let result: CollageResult;
    try {
      const formData = new FormData();
      let nextFileIndex = 0;
      const cells = template.cells.map((_, i) => {
        const imgIdx = cellAssignments[i] ?? -1;
        const img = imgIdx >= 0 ? images[imgIdx] : undefined;
        const imageIndex = img ? nextFileIndex++ : -1;
        if (img) {
          formData.append("file", img.file);
        }
        const t = cellTransforms[i] ?? { panX: 0, panY: 0, zoom: 1, objectFit: "cover" };
        return { imageIndex, panX: t.panX, panY: t.panY, zoom: t.zoom, objectFit: t.objectFit };
      });

      formData.append(
        "settings",
        JSON.stringify({
          templateId,
          cells,
          gap,
          cornerRadius,
          backgroundColor,
          aspectRatio,
          outputFormat,
          quality,
        }),
      );

      const startTime = Date.now();
      result = await new Promise<CollageResult>((resolve, reject) => {
        rejectXhr = reject;
        const xhr = new XMLHttpRequest();
        activeXhr = xhr;
        const xhrWatchdog = createXhrWatchdog(xhr, 300_000, () => run.isCurrent());
        if (collagePanelPaused) {
          xhrWatchdog.pause();
        }
        watchdog = xhrWatchdog;
        activeCollageWatchdog = xhrWatchdog;
        xhr.open("POST", appUrl("/api/v1/tools/image/collage"));

        const headers = formatHeaders();
        headers.forEach((value, key) => {
          xhr.setRequestHeader(key, value);
        });

        xhr.upload.onprogress = (e) => {
          if (!run.isCurrent()) {
            clearWatchdog();
            return;
          }
          xhrWatchdog.onUploadProgress(e);
          if (e.lengthComputable) {
            store.setProgress(Math.round((e.loaded / e.total) * 80));
          }
        };

        xhr.upload.onload = () => {
          if (!run.isCurrent()) {
            clearWatchdog();
            return;
          }
          xhrWatchdog.onUploadLoad();
        };

        xhr.onload = () => {
          clearWatchdog();
          if (!run.isCurrent()) return;
          if (xhr.status >= 200 && xhr.status < 300) {
            // Only a body that isn't a result is the server's fault, and it
            // gets reported (#1740, #1795). A throw from our own progress write
            // ends the run as ours, the same as landing the result below.
            let result: CollageResult;
            try {
              result = parseResultBody<CollageResult>(xhr.responseText, RESULT_FIELDS);
            } catch (err) {
              reject(new Error(t.errors.invalidResponse));
              reportMalformedResult(err, { status: xhr.status, toolId: "collage" });
              return;
            }
            try {
              store.setProgress(100);
            } catch (err) {
              reject(new Error(jobFailureMessage({ reason: "trackingFailed" }, t.errors)));
              throw err;
            }
            resolve(result);
          } else {
            try {
              const body = JSON.parse(xhr.responseText);
              reject(
                new Error(
                  failedAnswerMessage(
                    t,
                    body,
                    xhr.status,
                    format(t.errors.failedWithStatus, { status: xhr.status }),
                  ),
                ),
              );
            } catch {
              reject(
                new Error(
                  failedAnswerMessage(
                    t,
                    null,
                    xhr.status,
                    format(t.errors.failedWithStatus, { status: xhr.status }),
                  ),
                ),
              );
            }
          }
        };

        xhr.onerror = () => {
          clearWatchdog();
          if (!run.isCurrent()) return;
          reject(new Error(t.errors.network));
        };

        xhr.ontimeout = () => {
          clearWatchdog();
          if (!run.isCurrent()) return;
          reject(new Error(t.errors.requestTimedOut));
        };

        xhrWatchdog.send(formData);

        if (run.isCurrent()) {
          store.setProgress(5);
        }
      });

      const elapsed = Date.now() - startTime;
      if (elapsed < 800 && run.isCurrent()) {
        await new Promise<void>((r) => {
          resolveDelay = r;
          delayTimer = setTimeout(() => {
            delayTimer = null;
            r();
          }, 800 - elapsed);
        });
      }
    } catch (err) {
      clearWatchdog();
      run.end();
      if (!run.isCurrent()) return;
      store.setError(userErrorMessage(t, err, t.toolSettings.collage.collageFailed));
      return;
    }

    clearWatchdog();
    run.end();
    if (!run.isCurrent()) return;

    // A throw while landing a good result is our own store write failing, not
    // a bad answer: it ends the run with the tracking message and is rethrown
    // so it still surfaces (#1795, after #1354).
    try {
      store.setResult(result.downloadUrl, result.processedSize, result.originalSize, result.jobId);
    } catch (err) {
      try {
        store.setError(jobFailureMessage({ reason: "trackingFailed" }, t.errors));
      } catch (teardownErr) {
        console.error("Ending the run after a result handling error failed", teardownErr);
        // The console alone never reaches Sentry (#1882).
        reportRunEndFailure(
          "Ending a Collage run after a result handling error failed",
          teardownErr,
          "collage",
        );
      }
      throw err;
    }
  }, [
    hasImages,
    template,
    assignedCount,
    store,
    cellAssignments,
    cellTransforms,
    images,
    templateId,
    gap,
    cornerRadius,
    backgroundColor,
    aspectRatio,
    outputFormat,
    quality,
    t,
  ]);

  // Group templates by image count, prioritizing current count
  const matchingTemplates = imageCount > 0 ? getTemplatesForCount(imageCount) : [];
  const allTemplates = COLLAGE_TEMPLATES;

  return (
    <div className="space-y-3">
      {/* Image count info */}
      {hasImages && (
        <div className="flex items-center justify-between">
          <span className="text-xs text-muted-foreground">
            {format(plural(imageCount, t.toolSettings.collage.imagesLoaded, locale), {
              count: imageCount,
            })}
          </span>
          <button
            type="button"
            onClick={() => {
              if (useCollageStore.getState().phase === "processing") {
                showIntakeIgnored(t.dropzone.ignoredWhileRunning);
                return;
              }
              store.clearImages();
            }}
            className="text-xs text-muted-foreground hover:text-foreground"
          >
            {t.toolPage.clearAll}
          </button>
        </div>
      )}

      {/* Layout templates */}
      <CollapsibleSection
        title={t.toolSettings.collage.layout}
        badge={template && collageTemplateLabel(t, template)}
        defaultOpen
      >
        <div className="space-y-2">
          {matchingTemplates.length > 0 && (
            <div>
              <p className="text-[10px] text-muted-foreground mb-1.5">
                {format(t.toolSettings.collage.bestForImages, { count: imageCount })}
              </p>
              <div className="grid grid-cols-4 gap-1.5">
                {matchingTemplates.map((t) => (
                  <TemplateButton
                    key={t.id}
                    template={t}
                    isSelected={templateId === t.id}
                    onClick={() => store.setTemplateId(t.id)}
                  />
                ))}
              </div>
            </div>
          )}
          <div>
            {matchingTemplates.length > 0 && (
              <p className="text-[10px] text-muted-foreground mb-1.5">
                {t.toolSettings.collage.allLayouts}
              </p>
            )}
            <div className="grid grid-cols-4 gap-1.5">
              {allTemplates.map((t) => (
                <TemplateButton
                  key={t.id}
                  template={t}
                  isSelected={templateId === t.id}
                  onClick={() => store.setTemplateId(t.id)}
                />
              ))}
            </div>
          </div>
        </div>
      </CollapsibleSection>

      {/* Spacing & Style */}
      <CollapsibleSection title={t.toolSettings.collage.spacingStyle} defaultOpen>
        <div className="space-y-3">
          <div>
            <div className="flex justify-between items-center">
              <span className="text-xs text-muted-foreground">{t.toolSettings.collage.gap}</span>
              <span className="text-xs font-mono text-foreground">{gap}px</span>
            </div>
            <input
              type="range"
              min={0}
              max={50}
              value={gap}
              onChange={(e) => store.setGap(Number(e.target.value))}
              className="w-full mt-1"
            />
          </div>

          <div>
            <div className="flex justify-between items-center">
              <span className="text-xs text-muted-foreground">
                {t.toolSettings.collage.cornerRadius}
              </span>
              <span className="text-xs font-mono text-foreground">{cornerRadius}px</span>
            </div>
            <input
              type="range"
              min={0}
              max={30}
              value={cornerRadius}
              onChange={(e) => store.setCornerRadius(Number(e.target.value))}
              className="w-full mt-1"
            />
          </div>

          <div>
            <span className="text-xs text-muted-foreground">
              {t.toolSettings.collage.background}
            </span>
            <div className="flex items-center gap-1.5 mt-1">
              {BG_PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => store.setBgPreset(p.id)}
                  className={cn(
                    "w-7 h-7 rounded-md transition-all",
                    bgPreset === p.id && "ring-2 ring-primary-ink ring-offset-1",
                    p.border && "border border-border",
                  )}
                  style={{
                    background:
                      p.id === "transparent"
                        ? "repeating-conic-gradient(#e0e0e0 0% 25%, #fff 0% 50%) 0 0 / 8px 8px"
                        : p.id === "custom"
                          ? backgroundColor
                          : (p.color ?? undefined),
                  }}
                  title={bgPresetLabels[p.id]}
                />
              ))}
              {bgPreset === "custom" && (
                <input
                  type="color"
                  value={backgroundColor === "transparent" ? "#FFFFFF" : backgroundColor}
                  onChange={(e) => store.setBackgroundColor(e.target.value)}
                  className="w-7 h-7 rounded border border-border cursor-pointer"
                />
              )}
            </div>
          </div>
        </div>
      </CollapsibleSection>

      {/* Canvas */}
      <CollapsibleSection
        title={t.toolSettings.collage.canvas}
        badge={aspectRatio === "free" ? undefined : aspectRatio}
      >
        <div>
          <span className="text-xs text-muted-foreground">
            {t.toolSettings.collage.aspectRatio}
          </span>
          <div className="flex flex-wrap gap-1 mt-1">
            {ASPECT_RATIOS.map((ar) => (
              <button
                key={ar}
                type="button"
                onClick={() => store.setAspectRatio(ar)}
                className={cn(
                  "px-2 py-1 text-xs rounded-md transition-colors",
                  aspectRatio === ar
                    ? "bg-primary text-primary-foreground"
                    : "bg-muted text-muted-foreground hover:bg-muted/80",
                )}
              >
                {ar === "free" ? t.toolSettings.collage.ratioFree : ar}
              </button>
            ))}
          </div>
        </div>
      </CollapsibleSection>

      {/* Output */}
      <CollapsibleSection title={t.toolSettings.collage.output} badge={outputFormat.toUpperCase()}>
        <div className="space-y-3">
          <div>
            <span className="text-xs text-muted-foreground">{t.toolSettings.collage.format}</span>
            <div className="flex gap-1 mt-1">
              {OUTPUT_FORMATS.map((f) => (
                <button
                  key={f.value}
                  type="button"
                  onClick={() => store.setOutputFormat(f.value)}
                  className={cn(
                    "flex-1 py-1.5 text-xs rounded-md transition-colors",
                    outputFormat === f.value
                      ? "bg-primary text-primary-foreground"
                      : "bg-muted text-muted-foreground hover:bg-muted/80",
                  )}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          {outputFormat !== "png" && (
            <div>
              <div className="flex justify-between items-center">
                <span className="text-xs text-muted-foreground">
                  {t.toolSettings.collage.quality}
                </span>
                <span className="text-xs font-mono text-foreground">{quality}%</span>
              </div>
              <input
                type="range"
                min={1}
                max={100}
                value={quality}
                onChange={(e) => store.setQuality(Number(e.target.value))}
                className="w-full mt-1"
              />
            </div>
          )}
        </div>
      </CollapsibleSection>

      {/* Error */}
      {error && <p className="text-xs text-destructive-ink">{error}</p>}

      {/* Actions */}
      <button
        type="button"
        data-testid="collage-submit"
        onClick={handleProcess}
        disabled={!hasImages || !template || assignedCount === 0 || phase === "processing"}
        className="w-full py-2.5 rounded-lg bg-primary text-primary-foreground font-medium disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
      >
        {phase === "processing" && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
        {phase === "processing"
          ? t.toolSettings.collage.creating
          : format(t.toolSettings.collage.submitWithCount, { count: assignedCount })}
      </button>

      {resultUrl && (
        <a
          href={resultUrl}
          download
          data-testid="collage-download"
          onClick={() => claimToolResult("collage", collageResultKey(resultUrl))}
          className="w-full py-2.5 rounded-lg border border-primary text-primary-ink font-medium flex items-center justify-center gap-2 hover:bg-primary/5"
        >
          <Download className="h-4 w-4" />
          {t.toolSettings.collage.downloadCollage}
        </a>
      )}

      {/* Size info */}
      {resultUrl && originalSize != null && resultSize != null && (
        <div className="text-xs text-muted-foreground space-y-0.5">
          <p>
            {format(t.toolSettings.collage.inputTotalKb, {
              size: (originalSize / 1024).toFixed(1),
            })}
          </p>
          <p>
            {format(t.toolSettings.collage.collageKb, {
              size: (resultSize / 1024).toFixed(1),
            })}
          </p>
        </div>
      )}
    </div>
  );
}

/** Mini template thumbnail as an SVG diagram. */
function TemplateButton({
  template,
  isSelected,
  onClick,
}: {
  template: CollageTemplate;
  isSelected: boolean;
  onClick: () => void;
}) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "flex flex-col items-center gap-0.5 p-1 rounded-md border transition-all",
        isSelected
          ? "border-primary bg-primary/10"
          : "border-border hover:border-primary/50 bg-muted/30",
      )}
      title={format(t.toolSettings.collage.templateTitle, {
        label: collageTemplateLabel(t, template),
        count: template.imageCount,
      })}
    >
      <TemplateDiagram template={template} size={40} />
      <span className="text-[9px] text-muted-foreground leading-tight">{template.imageCount}</span>
    </button>
  );
}

/** Renders a mini SVG preview of a template layout. */
function TemplateDiagram({ template, size }: { template: CollageTemplate; size: number }) {
  const { t } = useTranslation();
  const padding = 2;
  const gap = 1.5;
  const inner = size - padding * 2;

  // Parse the CSS grid template to compute cell rects
  const rects = computeCellRects(template, inner, gap);

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      role="img"
      aria-label={collageTemplateLabel(t, template)}
    >
      {rects.map((r) => (
        <rect
          key={`${template.id}-${r.x}-${r.y}-${r.w}-${r.h}`}
          x={padding + r.x}
          y={padding + r.y}
          width={r.w}
          height={r.h}
          rx={1}
          className="fill-current text-muted-foreground/40"
        />
      ))}
    </svg>
  );
}

/** Parse CSS grid definitions into pixel rects for the SVG diagram. */
function computeCellRects(
  template: CollageTemplate,
  size: number,
  gap: number,
): Array<{ x: number; y: number; w: number; h: number }> {
  const cols = parseFrValues(template.gridTemplateColumns);
  const rows = parseFrValues(template.gridTemplateRows);

  const totalColGaps = (cols.length - 1) * gap;
  const totalRowGaps = (rows.length - 1) * gap;
  const availW = size - totalColGaps;
  const availH = size - totalRowGaps;

  const colFrTotal = cols.reduce((s, v) => s + v, 0);
  const rowFrTotal = rows.reduce((s, v) => s + v, 0);

  const colWidths = cols.map((fr) => (fr / colFrTotal) * availW);
  const rowHeights = rows.map((fr) => (fr / rowFrTotal) * availH);

  // Compute cumulative positions
  const colStarts: number[] = [0];
  for (let i = 1; i < cols.length; i++) {
    colStarts.push(colStarts[i - 1] + colWidths[i - 1] + gap);
  }
  const rowStarts: number[] = [0];
  for (let i = 1; i < rows.length; i++) {
    rowStarts.push(rowStarts[i - 1] + rowHeights[i - 1] + gap);
  }

  return template.cells.map((cell) => {
    const [colStart, colEnd] = parseGridRange(cell.gridColumn, cols.length);
    const [rowStart, rowEnd] = parseGridRange(cell.gridRow, rows.length);

    const x = colStarts[colStart];
    const y = rowStarts[rowStart];
    const w = colStarts[colEnd - 1] + colWidths[colEnd - 1] - colStarts[colStart];
    const h = rowStarts[rowEnd - 1] + rowHeights[rowEnd - 1] - rowStarts[rowStart];

    return { x, y, w, h };
  });
}

/** Parse "1fr 2fr 1fr" into [1, 2, 1]. */
function parseFrValues(template: string): number[] {
  return template
    .trim()
    .split(/\s+/)
    .map((s) => {
      const match = s.match(/^(\d+(?:\.\d+)?)fr$/);
      return match ? Number(match[1]) : 1;
    });
}

/** Parse CSS grid-column/grid-row value like "1 / 3" or "2" into [startIndex, endIndex]. */
function parseGridRange(value: string, trackCount: number): [number, number] {
  const parts = value.split("/").map((s) => s.trim());
  const start = Number(parts[0]) - 1; // CSS grid lines are 1-based
  const end = parts.length > 1 ? Number(parts[1]) - 1 : start + 1;
  return [Math.max(0, start), Math.min(trackCount, end)];
}
