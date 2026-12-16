import { useCallback, useMemo, useState } from "react";
import { ProgressCard } from "@/components/common/progress-card";
import { ResultDownloadLink } from "@/components/common/result-download-link";
import { ToolSubmitButton } from "@/components/common/tool-submit-button";
import { editorStageRefHolder } from "@/components/editor/editor-canvas";
import {
  captureAnnotationsOverlayCanvas,
  captureHasPixels,
  classifyCaptureError,
} from "@/components/editor/stage-capture";
import { useToolPresetBridge } from "@/components/tools/tool-presets";
import { useTranslation } from "@/contexts/i18n-context";
import { useToolProcessor } from "@/hooks/use-tool-processor";
import { cn } from "@/lib/utils";
import {
  ANNOTATE_COLOR_SWATCHES,
  type AnnotateFillMode,
  type AnnotateOutputFormat,
  useAnnotateStore,
} from "@/stores/annotate-store";
import { useEditorStore } from "@/stores/editor-store";
import { displayStoredError, useFileStore } from "@/stores/file-store";

const FORMAT_VALUES: readonly AnnotateOutputFormat[] = [
  "auto",
  "png",
  "jpeg",
  "webp",
  "avif",
  "tiff",
];

const LOSSY_FORMATS = new Set<AnnotateOutputFormat>(["jpeg", "webp", "avif"]);
const FILL_MODES: ReadonlyArray<{
  id: AnnotateFillMode;
  labelKey: "fillOutline" | "fillTint" | "fillSolid";
}> = [
  { id: "outline", labelKey: "fillOutline" },
  { id: "tint", labelKey: "fillTint" },
  { id: "solid", labelKey: "fillSolid" },
];

function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), "image/png");
  });
}

export function AnnotateSettings() {
  const { t } = useTranslation();
  const ts = t.toolSettings.annotate;
  const { files, currentEntry } = useFileStore();
  const { processFiles, processing, error, downloadUrl, progress } = useToolProcessor("annotate");

  const tool = useAnnotateStore((s) => s.tool);
  const color = useAnnotateStore((s) => s.color);
  const fillMode = useAnnotateStore((s) => s.fillMode);
  const strokeWidth = useAnnotateStore((s) => s.strokeWidth);
  const fontSize = useAnnotateStore((s) => s.fontSize);
  const blurSize = useAnnotateStore((s) => s.blurSize);
  const blurStrength = useAnnotateStore((s) => s.blurStrength);
  const outputFormat = useAnnotateStore((s) => s.outputFormat);
  const quality = useAnnotateStore((s) => s.quality);
  const hasAnnotations = useAnnotateStore((s) => s.hasAnnotations);

  const setColor = useAnnotateStore((s) => s.setColor);
  const setFillMode = useAnnotateStore((s) => s.setFillMode);
  const setStrokeWidth = useAnnotateStore((s) => s.setStrokeWidth);
  const setFontSize = useAnnotateStore((s) => s.setFontSize);
  const setBlurSize = useAnnotateStore((s) => s.setBlurSize);
  const setBlurStrength = useAnnotateStore((s) => s.setBlurStrength);
  const setOutputFormat = useAnnotateStore((s) => s.setOutputFormat);
  const setQuality = useAnnotateStore((s) => s.setQuality);
  const applyPresetSettings = useAnnotateStore((s) => s.applyPresetSettings);

  const [captureError, setCaptureError] = useState<string | null>(null);

  const presetSettings = useMemo(
    () => ({
      color,
      fillMode,
      strokeWidth,
      fontSize,
      blurSize,
      blurStrength,
      format: outputFormat,
      quality,
    }),
    [color, fillMode, strokeWidth, fontSize, blurSize, blurStrength, outputFormat, quality],
  );
  const applyPreset = useCallback(
    (next: Record<string, unknown>) => {
      applyPresetSettings(next);
    },
    [applyPresetSettings],
  );
  useToolPresetBridge("annotate", presetSettings, applyPreset);

  const hasFile = files.length > 0;
  const displayError =
    captureError || displayStoredError(currentEntry?.error ?? error, t.tools.processing.canceled);

  const showShapeFill = tool === "rect" || tool === "ellipse";
  const showFontSize = tool === "text";
  const showBlurControls = tool === "blur";
  const showStrokeWidth = !showFontSize && !showBlurControls;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hasFile || !hasAnnotations || processing) return;
    setCaptureError(null);

    if (document.activeElement instanceof HTMLTextAreaElement) {
      document.activeElement.blur();
      await Promise.resolve();
    }

    const stage = editorStageRefHolder.current;
    const { canvasSize, objects, sourceImageUrl } = useEditorStore.getState();
    if (!stage || canvasSize.width < 1 || canvasSize.height < 1) {
      setCaptureError(ts.captureEmptyError);
      return;
    }

    if (currentEntry?.id && sourceImageUrl) {
      useAnnotateStore.getState().saveEntryObjects(currentEntry.id, sourceImageUrl, objects);
    }

    let overlayCanvas: HTMLCanvasElement;
    try {
      overlayCanvas = captureAnnotationsOverlayCanvas(stage, canvasSize.width, canvasSize.height);
    } catch (err) {
      const reason = classifyCaptureError(err);
      setCaptureError(reason === "tainted" ? ts.captureTaintedError : ts.captureEmptyError);
      return;
    }

    if (!captureHasPixels(overlayCanvas)) {
      setCaptureError(ts.captureEmptyError);
      return;
    }

    const blob = await canvasToPngBlob(overlayCanvas);
    if (!blob || blob.size === 0) {
      setCaptureError(ts.captureEmptyError);
      return;
    }

    const overlayFile = new File([blob], "annotations.png", { type: "image/png" });
    processFiles(files, {
      format: outputFormat,
      quality,
      _overlayFile: overlayFile,
    });
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <p className="text-xs text-start text-muted-foreground">{ts.shortcutsHint}</p>

      {/* Color Swatches */}
      <div>
        <div className="flex items-center justify-between mb-1.5">
          <span className="text-xs text-muted-foreground">{ts.color}</span>
          <label className="inline-flex items-center gap-1.5 text-xs text-muted-foreground cursor-pointer">
            <span className="sr-only">{ts.customColor}</span>
            <input
              type="color"
              aria-label={ts.customColor}
              value={color}
              onChange={(e) => setColor(e.target.value)}
              className="w-6 h-6 p-0 border border-border rounded bg-transparent cursor-pointer"
            />
          </label>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {ANNOTATE_COLOR_SWATCHES.map((swatch) => (
            <button
              key={swatch}
              type="button"
              aria-label={swatch}
              aria-pressed={color.toLowerCase() === swatch.toLowerCase()}
              onClick={() => setColor(swatch)}
              className={cn(
                "w-6 h-6 rounded-full border transition-transform",
                color.toLowerCase() === swatch.toLowerCase()
                  ? "border-foreground scale-110 ring-2 ring-primary/40"
                  : "border-border hover:scale-105",
              )}
              style={{ backgroundColor: swatch }}
            />
          ))}
        </div>
      </div>

      {/* Stroke width */}
      {showStrokeWidth && (
        <div>
          <div className="flex justify-between items-center">
            <label htmlFor="annotate-stroke-width" className="text-xs text-muted-foreground">
              {ts.strokeWidth}
            </label>
            <span className="text-xs font-mono text-foreground tabular-nums">{strokeWidth}px</span>
          </div>
          <input
            id="annotate-stroke-width"
            type="range"
            min={1}
            max={30}
            value={strokeWidth}
            onChange={(e) => setStrokeWidth(Number(e.target.value))}
            className="w-full mt-1"
          />
        </div>
      )}

      {/* Shape Fill */}
      {showShapeFill && (
        <div>
          <span className="text-xs text-muted-foreground">{ts.fill}</span>
          <div className="grid grid-cols-3 gap-1 mt-1">
            {FILL_MODES.map(({ id, labelKey }) => (
              <button
                key={id}
                type="button"
                aria-pressed={fillMode === id}
                onClick={() => setFillMode(id)}
                className={cn(
                  "px-2 py-1.5 rounded text-xs transition-colors",
                  fillMode === id
                    ? "bg-primary text-primary-foreground"
                    : "bg-muted text-muted-foreground hover:text-foreground",
                )}
              >
                {ts[labelKey]}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Font Size */}
      {showFontSize && (
        <div>
          <div className="flex justify-between items-center">
            <label htmlFor="annotate-font-size" className="text-xs text-muted-foreground">
              {ts.fontSize}
            </label>
            <span className="text-xs font-mono text-foreground tabular-nums">{fontSize}px</span>
          </div>
          <input
            id="annotate-font-size"
            type="range"
            min={10}
            max={120}
            value={fontSize}
            onChange={(e) => setFontSize(Number(e.target.value))}
            className="w-full mt-1"
          />
        </div>
      )}

      {/* Blur Brush Controls */}
      {showBlurControls && (
        <div className="space-y-3">
          <div>
            <div className="flex justify-between items-center">
              <label htmlFor="annotate-blur-size" className="text-xs text-muted-foreground">
                {ts.blurSize}
              </label>
              <span className="text-xs font-mono text-foreground tabular-nums">{blurSize}px</span>
            </div>
            <input
              id="annotate-blur-size"
              type="range"
              min={8}
              max={120}
              value={blurSize}
              onChange={(e) => setBlurSize(Number(e.target.value))}
              className="w-full mt-1"
            />
          </div>
          <div>
            <div className="flex justify-between items-center">
              <label htmlFor="annotate-blur-strength" className="text-xs text-muted-foreground">
                {ts.blurStrength}
              </label>
              <span className="text-xs font-mono text-foreground tabular-nums">
                {blurStrength}%
              </span>
            </div>
            <input
              id="annotate-blur-strength"
              type="range"
              min={10}
              max={100}
              value={blurStrength}
              onChange={(e) => setBlurStrength(Number(e.target.value))}
              className="w-full mt-1"
            />
          </div>
        </div>
      )}

      {/* Output Format */}
      <div>
        <label htmlFor="annotate-format" className="text-xs text-muted-foreground">
          {ts.outputFormat}
        </label>
        <select
          id="annotate-format"
          value={outputFormat}
          onChange={(e) => setOutputFormat(e.target.value as AnnotateOutputFormat)}
          className="mt-0.5 w-full px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground"
        >
          {FORMAT_VALUES.map((fmt) => (
            <option key={fmt} value={fmt}>
              {fmt === "auto" ? ts.originalFormat : fmt.toUpperCase()}
            </option>
          ))}
        </select>
      </div>

      {LOSSY_FORMATS.has(outputFormat) && (
        <div>
          <div className="flex justify-between items-center">
            <label htmlFor="annotate-quality" className="text-xs text-muted-foreground">
              {ts.quality}
            </label>
            <span className="text-xs font-mono text-foreground tabular-nums">{quality}%</span>
          </div>
          <input
            id="annotate-quality"
            type="range"
            min={1}
            max={100}
            value={quality}
            onChange={(e) => setQuality(Number(e.target.value))}
            className="w-full mt-1"
          />
        </div>
      )}

      {displayError && <p className="text-xs text-start text-destructive-ink">{displayError}</p>}

      {processing ? (
        <ProgressCard
          active={processing}
          phase={progress.phase === "idle" ? "uploading" : progress.phase}
          label={ts.progressLabel}
          stage={progress.stage}
          percent={progress.percent}
          elapsed={progress.elapsed}
        />
      ) : (
        <ToolSubmitButton
          testId="annotate-submit"
          disabled={!hasFile || !hasAnnotations}
          disabledReason={hasFile && !hasAnnotations ? ts.submitDisabledReason : undefined}
          processing={processing}
        >
          {ts.submit}
        </ToolSubmitButton>
      )}

      {downloadUrl && (
        <ResultDownloadLink href={downloadUrl} testId="annotate-download" toolId="annotate" />
      )}
    </form>
  );
}
