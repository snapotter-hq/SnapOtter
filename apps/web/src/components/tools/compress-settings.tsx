import { Minus, Plus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ProgressCard } from "@/components/common/progress-card";
import { ResultDownloadLink } from "@/components/common/result-download-link";
import { ToolSubmitButton } from "@/components/common/tool-submit-button";
import { useToolPresetBridge } from "@/components/tools/tool-presets";
import { useTranslation } from "@/contexts/i18n-context";
import { useToolProcessor } from "@/hooks/use-tool-processor";
import { format } from "@/lib/format";
import { useFileStore } from "@/stores/file-store";

type CompressMode = "quality" | "targetSize" | "minSize";
type SizeUnit = "KB" | "MB";

export interface CompressControlsProps {
  settings?: Record<string, unknown>;
  onChange?: (settings: Record<string, unknown>) => void;
  /** The minimum-size mode is image-only; compress-pdf passes false. */
  allowMinSize?: boolean;
}

/** Stable serialization (sorted keys) for comparing two settings payloads. */
function canonicalSettings(settings: Record<string, unknown>): string {
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(settings).sort()) {
    sorted[key] = settings[key];
  }
  return JSON.stringify(sorted);
}

export function CompressControls({
  settings: initialSettings,
  onChange,
  allowMinSize = false,
}: CompressControlsProps) {
  const { t } = useTranslation();
  // Quality is the default so a loaded file can run immediately; target size
  // needs a value before the server will accept it (#5439).
  const [mode, setMode] = useState<CompressMode>("quality");
  const [quality, setQuality] = useState(75);
  const [targetSizeValue, setTargetSizeValue] = useState("");
  const [sizeUnit, setSizeUnit] = useState<SizeUnit>("KB");
  const [minSizeValue, setMinSizeValue] = useState("");

  // Seed local state from preloaded settings exactly once (a pipeline step can
  // mount this control with non-default settings). One-time, not a re-sync: a
  // re-sync would keep pulling the store's value back into local state and fight
  // the emit effect below, ping-ponging into an infinite render loop (React
  // error #185). Mirrors resize-settings / convert-settings.
  const initializedRef = useRef(false);
  useEffect(() => {
    if (!initialSettings || initializedRef.current) return;
    initializedRef.current = true;
    if (initialSettings.mode != null) setMode(initialSettings.mode as CompressMode);
    if (initialSettings.quality != null) setQuality(Number(initialSettings.quality));
    if (initialSettings.targetSizeKb != null)
      setTargetSizeValue(String(initialSettings.targetSizeKb));
    if (initialSettings.minSizeKb != null) setMinSizeValue(String(initialSettings.minSizeKb));
  }, [initialSettings]);

  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  });

  // Emit settings on change. Once local state has converged on initialSettings
  // (a preloaded pipeline step), the computed payload equals initialSettings, so
  // we skip the echo. A genuine user edit produces a payload that differs, so it
  // still emits. This idempotent guard replaces an earlier one-shot flag that
  // could dangle and silently swallow a real edit when the sync effect's
  // setState calls were no-ops; it has no such failure mode.
  useEffect(() => {
    const next: Record<string, unknown> =
      mode === "quality"
        ? { mode, quality }
        : mode === "targetSize"
          ? {
              mode,
              // Decimal units, like the server (#1272): 1 MB = 1000 KB = 1,000,000 bytes.
              targetSizeKb:
                sizeUnit === "MB" ? Number(targetSizeValue) * 1000 : Number(targetSizeValue),
            }
          : { mode, minSizeKb: Number(minSizeValue) };

    if (initialSettings && canonicalSettings(next) === canonicalSettings(initialSettings)) {
      return;
    }

    onChangeRef.current?.(next);
  }, [mode, quality, targetSizeValue, sizeUnit, minSizeValue, initialSettings]);

  return (
    <div className="space-y-4">
      {/* Mode toggle */}
      <div>
        <p className="text-sm font-medium text-muted-foreground">
          {t.toolSettings.compress.compressionMode}
        </p>
        <div className="flex gap-1 mt-1">
          <button
            type="button"
            onClick={() => setMode("targetSize")}
            className={`flex-1 text-xs py-1.5 rounded ${mode === "targetSize" ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}
          >
            {t.toolSettings.compress.targetSize}
          </button>
          <button
            type="button"
            onClick={() => setMode("quality")}
            className={`flex-1 text-xs py-1.5 rounded ${mode === "quality" ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}
          >
            {t.toolSettings.compress.quality}
          </button>
          {allowMinSize && (
            <button
              type="button"
              onClick={() => setMode("minSize")}
              className={`flex-1 text-xs py-1.5 rounded ${mode === "minSize" ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}
            >
              {t.toolSettings.compress.minimumSize}
            </button>
          )}
        </div>
      </div>

      {mode === "targetSize" ? (
        <div>
          <label htmlFor="compress-target-size" className="text-xs text-muted-foreground">
            {t.toolSettings.compress.targetSize}
          </label>
          <div className="flex gap-1.5 mt-0.5">
            <input
              id="compress-target-size"
              type="number"
              value={targetSizeValue}
              onChange={(e) => setTargetSizeValue(e.target.value)}
              min={1}
              placeholder={format(t.common.examplePlaceholder, {
                value: sizeUnit === "KB" ? "200" : "2",
              })}
              className="flex-1 min-w-0 px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
            />
            <select
              value={sizeUnit}
              onChange={(e) => setSizeUnit(e.target.value as SizeUnit)}
              className="px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground"
            >
              <option value="KB">KB</option>
              <option value="MB">MB</option>
            </select>
          </div>
        </div>
      ) : mode === "minSize" ? (
        <div>
          <label htmlFor="compress-min-size" className="text-xs text-muted-foreground">
            {t.toolSettings.compress.minimumSize} (KB)
          </label>
          <input
            id="compress-min-size"
            type="number"
            value={minSizeValue}
            onChange={(e) => setMinSizeValue(e.target.value)}
            min={1}
            placeholder={format(t.common.examplePlaceholder, { value: "20" })}
            className="mt-0.5 w-full px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
          />
        </div>
      ) : (
        <div>
          <div className="flex justify-between items-center">
            <label htmlFor="compress-quality" className="text-xs text-muted-foreground">
              {t.toolSettings.compress.quality}
            </label>
            <span className="text-xs font-mono text-foreground">{quality}</span>
          </div>
          <div className="flex items-center gap-1.5 mt-1">
            <button
              type="button"
              onClick={() => setQuality((q) => Math.max(1, q - 1))}
              disabled={quality <= 1}
              className="p-1 rounded border border-border text-muted-foreground hover:text-foreground hover:bg-muted disabled:opacity-30 disabled:cursor-not-allowed shrink-0"
            >
              <Minus className="h-3 w-3" />
            </button>
            <input
              id="compress-quality"
              type="range"
              min={1}
              max={100}
              value={quality}
              onChange={(e) => setQuality(Number(e.target.value))}
              className="flex-1 min-w-0"
            />
            <button
              type="button"
              onClick={() => setQuality((q) => Math.min(100, q + 1))}
              disabled={quality >= 100}
              className="p-1 rounded border border-border text-muted-foreground hover:text-foreground hover:bg-muted disabled:opacity-30 disabled:cursor-not-allowed shrink-0"
            >
              <Plus className="h-3 w-3" />
            </button>
          </div>
          <div className="flex justify-between text-[10px] text-muted-foreground mt-0.5">
            <span>{t.toolSettings.compress.smallestFile}</span>
            <span>{t.toolSettings.compress.bestQuality}</span>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Says when compress had to scale an image down to fit its target (#1272), or
 * keep fewer frames of an animated PNG (#5930), from the selected file's own
 * result. After a batch it also sums up how many files were scaled down or
 * lost frames, since a batch otherwise settles every file as done whatever
 * happened to it (#1292).
 */
export function CompressResizeNote() {
  const { t } = useTranslation();
  const { entries, currentEntry } = useFileStore();
  const done = entries.filter((entry) => entry.status === "completed");
  const resized = done.filter((entry) => entry.resultNotes?.resizedTo);
  const reduced = done.filter((entry) => entry.resultNotes?.frames);
  const notes = currentEntry?.status === "completed" ? currentEntry.resultNotes : null;
  const summaryKb = resized[0]?.resultNotes?.targetKb;
  const framesSummaryKb = reduced[0]?.resultNotes?.targetKb;
  const showSummary = entries.length > 1 && resized.length > 0 && summaryKb != null;
  const showFramesSummary = entries.length > 1 && reduced.length > 0 && framesSummaryKb != null;
  const showFileLine = notes?.resizedTo != null && notes.targetKb != null;
  const showFramesLine = notes?.frames != null && notes.targetKb != null;
  if (!showSummary && !showFramesSummary && !showFileLine && !showFramesLine) return null;
  return (
    <>
      {showSummary && (
        <p className="text-xs font-medium text-foreground" data-testid="compress-resized-summary">
          {format(t.toolSettings.compress.batchResized, {
            count: resized.length,
            total: entries.length,
            size: summaryKb,
          })}
        </p>
      )}
      {showFramesSummary && (
        <p className="text-xs font-medium text-foreground" data-testid="compress-frames-summary">
          {format(t.toolSettings.compress.batchFramesDropped, {
            count: reduced.length,
            total: entries.length,
            size: framesSummaryKb,
          })}
        </p>
      )}
      {showFileLine && notes?.resizedTo && (
        <p className="text-xs text-foreground" data-testid="compress-resized-note">
          {format(t.toolSettings.compress.resizedToFit, {
            width: notes.resizedTo.width,
            height: notes.resizedTo.height,
            size: notes.targetKb ?? "",
          })}
        </p>
      )}
      {showFramesLine && notes?.frames && (
        <p className="text-xs text-foreground" data-testid="compress-frames-note">
          {format(t.toolSettings.compress.framesDroppedToFit, {
            kept: notes.frames.kept,
            original: notes.frames.original,
            size: notes.targetKb ?? "",
          })}
        </p>
      )}
    </>
  );
}

/**
 * Says what minimum-size mode did to the selected file (#1065): whether it was
 * already big enough, how far it was raised, and which lever reached the floor.
 */
export function CompressMinSizeNote() {
  const { t } = useTranslation();
  const { currentEntry } = useFileStore();
  if (currentEntry?.status !== "completed") return null;
  const notes = currentEntry.resultNotes;
  const floor = notes?.minSizeKb;
  if (floor == null) return null;
  const size =
    currentEntry.processedSize != null
      ? Number((currentEntry.processedSize / 1000).toFixed(3))
      : "";
  const minimum = floor;
  return (
    <div className="space-y-0.5" data-testid="compress-min-size-note">
      {notes?.minSizeAlreadyAbove ? (
        <p className="text-xs text-foreground">
          {format(t.toolSettings.compress.minSizeAlready, { size, min: minimum })}
        </p>
      ) : (
        <p className="text-xs text-foreground">
          {format(t.toolSettings.compress.minSizeRaised, { size, min: minimum })}
        </p>
      )}
      {notes?.minSizeUpscaledTo && (
        <p className="text-xs text-muted-foreground">
          {format(t.toolSettings.compress.minSizeUpscaled, {
            width: notes.minSizeUpscaledTo.width,
            height: notes.minSizeUpscaledTo.height,
            min: minimum,
          })}
        </p>
      )}
      {notes?.minSizePadded && (
        <p className="text-xs text-muted-foreground">
          {format(t.toolSettings.compress.minSizePadded, { min: minimum })}
        </p>
      )}
    </div>
  );
}

export function CompressSettings() {
  const { t } = useTranslation();
  const { files } = useFileStore();
  const {
    processFiles,
    processAllFiles,
    processing,
    error,
    downloadUrl,
    originalSize,
    processedSize,
    progress,
  } = useToolProcessor("compress");
  const [settings, setSettings] = useState<Record<string, unknown>>({});
  const { applyKey } = useToolPresetBridge("compress", settings, setSettings);

  const handleProcess = () => {
    if (files.length > 1) {
      processAllFiles(files, settings);
    } else {
      processFiles(files, settings);
    }
  };

  const hasFile = files.length > 0;
  const canProcess =
    settings.mode === "quality" ||
    (settings.mode === "targetSize" && Number(settings.targetSizeKb) > 0) ||
    (settings.mode === "minSize" && Number(settings.minSizeKb) > 0);
  const disabledReason =
    hasFile &&
    ((settings.mode === "targetSize" && !(Number(settings.targetSizeKb) > 0)) ||
      (settings.mode === "minSize" && !(Number(settings.minSizeKb) > 0)))
      ? t.toolSubmit.enterTargetSize
      : undefined;

  const minSizeKb = Number(settings.minSizeKb);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (hasFile && canProcess && !processing) handleProcess();
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <CompressControls key={applyKey} settings={settings} onChange={setSettings} allowMinSize />

      {/* Error */}
      {error && <p className="text-xs text-destructive-ink">{error}</p>}

      {/* Size info */}
      {originalSize != null && processedSize != null && (
        <div className="text-xs text-muted-foreground space-y-0.5">
          <p>
            {format(t.toolSettings.compress.original, { size: (originalSize / 1024).toFixed(1) })}
          </p>
          <p>
            {format(t.toolSettings.compress.processed, { size: (processedSize / 1024).toFixed(1) })}
          </p>
          {processedSize <= originalSize && (
            <p className="font-medium text-foreground">
              {format(t.toolSettings.compress.saved, {
                percent:
                  originalSize > 0 ? ((1 - processedSize / originalSize) * 100).toFixed(1) : "0",
              })}
            </p>
          )}
        </div>
      )}

      {/* Scaled-down notes: the selected file, and a batch summary (#1292) */}
      <CompressResizeNote />

      {/* Minimum-size note: what was done to reach the floor (#1065) */}
      <CompressMinSizeNote />

      {/* Process */}
      {processing ? (
        <ProgressCard
          active={processing}
          phase={progress.phase === "idle" ? "uploading" : progress.phase}
          label={t.toolSettings.compress.progressLabel}
          stage={progress.stage}
          percent={progress.percent}
          elapsed={progress.elapsed}
        />
      ) : (
        <ToolSubmitButton
          disabled={!hasFile || !canProcess || processing}
          disabledReason={disabledReason}
          processing={processing}
          testId="compress-submit"
        >
          {files.length > 1
            ? format(t.toolSettings.compress.submitBatch, { count: files.length })
            : settings.mode === "minSize" && minSizeKb > 0
              ? format(t.toolSettings.compress.submitMinSize, { size: minSizeKb })
              : t.toolSettings.compress.submit}
        </ToolSubmitButton>
      )}

      {/* Download */}
      {downloadUrl && <ResultDownloadLink href={downloadUrl} testId="compress-download" />}
    </form>
  );
}
