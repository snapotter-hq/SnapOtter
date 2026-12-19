import { IMAGE_DPI_FORMATS, IMAGE_DPI_PRESETS, MAX_IMAGE_DPI } from "@snapotter/shared";
import { Loader2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ProgressCard } from "@/components/common/progress-card";
import { ResultDownloadLink } from "@/components/common/result-download-link";
import { useToolPresetBridge } from "@/components/tools/tool-presets";
import { useTranslation } from "@/contexts/i18n-context";
import { useToolProcessor } from "@/hooks/use-tool-processor";
import { formatHeaders } from "@/lib/api";
import { appUrl } from "@/lib/app-url";
import { format } from "@/lib/format";
import { useFileStore } from "@/stores/file-store";

type DpiMode = "metadataOnly" | "resample";

interface ReadDpi {
  width: number;
  height: number;
  density: number | null;
  format: string;
}

function isReadDpi(value: unknown): value is ReadDpi {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const data = value as Record<string, unknown>;
  return (
    typeof data.width === "number" &&
    Number.isFinite(data.width) &&
    data.width > 0 &&
    typeof data.height === "number" &&
    Number.isFinite(data.height) &&
    data.height > 0 &&
    typeof data.format === "string" &&
    data.format.length > 0 &&
    (data.density === null ||
      (typeof data.density === "number" && Number.isFinite(data.density) && data.density > 0))
  );
}

function clampDpi(value: number): number {
  if (!Number.isFinite(value)) return 300;
  return Math.max(1, Math.min(MAX_IMAGE_DPI, Math.round(value)));
}

function dpiCapable(format: string): boolean {
  return (IMAGE_DPI_FORMATS as readonly string[]).includes(format);
}

interface ImageDpiFieldsProps {
  dpi: number;
  mode: DpiMode;
  onDpiChange: (dpi: number) => void;
  onModeChange: (mode: DpiMode) => void;
  /** Resampling is impossible when the input carries no DPI to scale from. */
  resampleDisabled?: boolean;
  /** Explanatory line under the mode toggle, when the caller has one. */
  outcome?: string;
}

/** Presets, a custom value, and the two outcomes, shared by the page and pipelines. */
export function ImageDpiFields({
  dpi,
  mode,
  onDpiChange,
  onModeChange,
  resampleDisabled = false,
  outcome,
}: ImageDpiFieldsProps) {
  const { t } = useTranslation();
  const ts = t.toolSettings["image-dpi"];

  return (
    <>
      <div>
        <label htmlFor="image-dpi-value" className="text-xs text-muted-foreground">
          {ts.targetDpi}
        </label>
        <div className="mt-1 flex items-center gap-2">
          <input
            id="image-dpi-value"
            type="number"
            min={1}
            max={MAX_IMAGE_DPI}
            value={dpi}
            onChange={(e) => onDpiChange(clampDpi(Number(e.target.value)))}
            className="w-24 px-2 py-1 rounded border border-border bg-background text-sm text-foreground font-mono"
          />
          <div className="flex flex-wrap gap-1">
            {IMAGE_DPI_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => onDpiChange(preset)}
                className={`text-xs px-2 py-1 rounded transition-colors ${
                  dpi === preset
                    ? "bg-primary text-primary-foreground"
                    : "bg-muted text-muted-foreground hover:bg-muted/80"
                }`}
              >
                {preset}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div>
        <p className="text-xs text-muted-foreground mb-1.5">{ts.mode}</p>
        <div className="flex gap-1">
          {(["metadataOnly", "resample"] as const).map((option) => {
            const disabled = option === "resample" && resampleDisabled;
            return (
              <button
                key={option}
                type="button"
                onClick={() => onModeChange(option)}
                disabled={disabled}
                className={`flex-1 text-xs py-1.5 rounded transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
                  mode === option
                    ? "bg-primary text-primary-foreground"
                    : "bg-muted text-muted-foreground hover:bg-muted/80"
                }`}
              >
                {option === "metadataOnly" ? ts.metadataOnly : ts.resample}
              </button>
            );
          })}
        </div>
      </div>

      {outcome && <p className="text-xs text-muted-foreground">{outcome}</p>}
    </>
  );
}

interface ImageDpiControlsProps {
  settings?: Record<string, unknown>;
  onChange?: (settings: Record<string, unknown>) => void;
}

/** Pipeline step control: same fields, settings in and out. */
export function ImageDpiControls({ settings, onChange }: ImageDpiControlsProps) {
  const [dpi, setDpi] = useState(() =>
    typeof settings?.dpi === "number" ? clampDpi(settings.dpi) : 300,
  );
  const [mode, setMode] = useState<DpiMode>(() =>
    settings?.mode === "resample" ? "resample" : "metadataOnly",
  );

  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  useEffect(() => {
    onChangeRef.current?.({ dpi, mode });
  }, [dpi, mode]);

  return <ImageDpiFields dpi={dpi} mode={mode} onDpiChange={setDpi} onModeChange={setMode} />;
}

export function ImageDpiSettings() {
  const { t } = useTranslation();
  const { files } = useFileStore();
  const entry = useFileStore((s) => s.entries[s.selectedIndex]);
  const { processFiles, processAllFiles, processing, error, downloadUrl, progress } =
    useToolProcessor("image-dpi");

  const ts = t.toolSettings["image-dpi"];
  const infoLabels = t.toolSettings.info;

  const [dpi, setDpi] = useState(300);
  const [mode, setMode] = useState<DpiMode>("metadataOnly");

  const presetSettings = useMemo(() => ({ dpi, mode }), [dpi, mode]);
  const applyPreset = useCallback((next: Record<string, unknown>) => {
    if (next.dpi != null) setDpi(clampDpi(Number(next.dpi)));
    if (next.mode === "metadataOnly" || next.mode === "resample") setMode(next.mode);
  }, []);
  useToolPresetBridge("image-dpi", presetSettings, applyPreset);
  const [fileInfo, setFileInfo] = useState<ReadDpi | null>(null);
  const [reading, setReading] = useState(false);
  const [readError, setReadError] = useState(false);
  const cacheRef = useRef<Map<string, ReadDpi>>(new Map());

  const currentFile = entry?.file ?? null;
  const fileKey = currentFile
    ? `${currentFile.name}-${currentFile.size}-${currentFile.lastModified}`
    : null;

  useEffect(() => {
    if (!currentFile || !fileKey) {
      setFileInfo(null);
      setReading(false);
      setReadError(false);
      return;
    }

    const cached = cacheRef.current.get(fileKey);
    if (cached) {
      setFileInfo(cached);
      setReading(false);
      setReadError(false);
      return;
    }

    const controller = new AbortController();
    setReading(true);
    setFileInfo(null);
    setReadError(false);

    (async () => {
      try {
        const formData = new FormData();
        formData.append("file", currentFile);
        const res = await fetch(appUrl("/api/v1/tools/image/info"), {
          method: "POST",
          headers: formatHeaders(),
          body: formData,
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        if (!res.ok) throw new Error("info request failed");
        const data = await res.json().catch((err: unknown) => {
          if (err instanceof SyntaxError) return null;
          throw err;
        });
        if (controller.signal.aborted) return;
        if (!isReadDpi(data)) throw new Error("unexpected info response");
        cacheRef.current.set(fileKey, data);
        setFileInfo(data);
      } catch {
        if (controller.signal.aborted) return;
        setReadError(true);
      } finally {
        if (!controller.signal.aborted) setReading(false);
      }
    })();

    return () => controller.abort();
  }, [currentFile, fileKey]);

  const sourceDpi = fileInfo?.density ?? null;
  const resampleDisabled = fileInfo !== null && sourceDpi === null;
  const effectiveMode: DpiMode = resampleDisabled ? "metadataOnly" : mode;
  const unsupported = fileInfo !== null && !dpiCapable(fileInfo.format);
  const hasFile = files.length > 0;

  let outcome: string | undefined;
  if (fileInfo) {
    const width = fileInfo.width;
    const height = fileInfo.height;
    if (effectiveMode === "resample" && sourceDpi !== null) {
      const scale = dpi / sourceDpi;
      outcome = format(ts.resampleOutcome, {
        width: Math.max(1, Math.round(width * scale)),
        height: Math.max(1, Math.round(height * scale)),
        widthIn: (width / sourceDpi).toFixed(1),
        heightIn: (height / sourceDpi).toFixed(1),
      });
    } else {
      outcome = format(ts.metadataOnlyOutcome, {
        width,
        height,
        widthIn: (width / dpi).toFixed(1),
        heightIn: (height / dpi).toFixed(1),
      });
    }
  }

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!hasFile || processing || unsupported) return;
    const payload = { dpi, mode: effectiveMode };
    if (files.length > 1) {
      processAllFiles(files, payload);
    } else {
      processFiles(files, payload);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="flex items-center justify-between text-xs">
        <span className="text-muted-foreground">{ts.currentDpi}</span>
        <span className="inline-flex items-center gap-1.5 text-foreground font-mono">
          {reading && <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />}
          {reading
            ? ts.readingDpi
            : fileInfo
              ? sourceDpi !== null
                ? format(infoLabels.dpiValue, { dpi: Math.round(sourceDpi) })
                : ts.noDensity
              : infoLabels.na}
        </span>
      </div>

      {readError && <p className="text-[10px] text-destructive-ink">{ts.dpiReadFailed}</p>}

      {resampleDisabled && <p className="text-[10px] text-muted-foreground">{ts.noDensityHint}</p>}

      {unsupported && <p className="text-[10px] text-destructive-ink">{ts.unsupportedFormat}</p>}

      <ImageDpiFields
        dpi={dpi}
        mode={effectiveMode}
        onDpiChange={setDpi}
        onModeChange={setMode}
        resampleDisabled={resampleDisabled}
        outcome={outcome}
      />

      {error && <p className="text-xs text-destructive-ink">{error}</p>}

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
        <button
          type="submit"
          data-testid="image-dpi-submit"
          disabled={!hasFile || unsupported}
          className="w-full py-2.5 rounded-lg bg-primary text-primary-foreground font-medium disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
        >
          {files.length > 1 ? format(ts.submitBatch, { count: files.length }) : ts.submit}
        </button>
      )}

      {downloadUrl && <ResultDownloadLink href={downloadUrl} testId="image-dpi-download" />}
    </form>
  );
}
