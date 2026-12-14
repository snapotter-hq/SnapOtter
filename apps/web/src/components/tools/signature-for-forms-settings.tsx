import { useEffect, useRef, useState } from "react";
import { ProgressCard } from "@/components/common/progress-card";
import { ResultDownloadLink } from "@/components/common/result-download-link";
import { ToolSubmitButton } from "@/components/common/tool-submit-button";
import { useToolPresetBridge } from "@/components/tools/tool-presets";
import { useTranslation } from "@/contexts/i18n-context";
import { useToolProcessor } from "@/hooks/use-tool-processor";
import { format } from "@/lib/format";
import { useFileStore } from "@/stores/file-store";

type SignatureBackground = "white" | "transparent";
type SignatureFormat = "png" | "jpeg";

const PRESETS = [
  { id: "140x60", width: 140, height: 60 },
  { id: "100x70", width: 100, height: 70 },
] as const;

export interface SignatureForFormsControlsProps {
  settings?: Record<string, unknown>;
  onChange?: (settings: Record<string, unknown>) => void;
}

/** Stable serialization (sorted keys) for comparing two settings payloads. */
function canonicalSettings(settings: Record<string, unknown>): string {
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(settings).sort()) {
    sorted[key] = settings[key];
  }
  return JSON.stringify(sorted);
}

export function SignatureForFormsControls({
  settings: initialSettings,
  onChange,
}: SignatureForFormsControlsProps) {
  const { t } = useTranslation();
  const copy = t.toolSettings["signature-for-forms"];
  const [presetId, setPresetId] = useState<string>("140x60");
  const [width, setWidth] = useState(140);
  const [height, setHeight] = useState(60);
  const [background, setBackground] = useState<SignatureBackground>("white");
  const [outputFormat, setOutputFormat] = useState<SignatureFormat>("png");
  const [maxSizeKb, setMaxSizeKb] = useState("10");
  const [threshold, setThreshold] = useState(180);

  // Seed local state from preloaded settings exactly once (a pipeline step can
  // mount this control with saved settings). One-time, not a re-sync, so the
  // emit effect below cannot ping-pong against the store (React error #185).
  const initializedRef = useRef(false);
  useEffect(() => {
    if (!initialSettings || initializedRef.current) return;
    initializedRef.current = true;
    if (initialSettings.width != null) setWidth(Number(initialSettings.width));
    if (initialSettings.height != null) setHeight(Number(initialSettings.height));
    if (initialSettings.background === "transparent" || initialSettings.background === "white") {
      setBackground(initialSettings.background);
    }
    if (initialSettings.format === "jpeg" || initialSettings.format === "png") {
      setOutputFormat(initialSettings.format);
    }
    if (initialSettings.maxSizeKb != null) setMaxSizeKb(String(initialSettings.maxSizeKb));
    if (initialSettings.threshold != null) setThreshold(Number(initialSettings.threshold));
    const seededWidth = Number(initialSettings.width);
    const seededHeight = Number(initialSettings.height);
    setPresetId(
      PRESETS.find((p) => p.width === seededWidth && p.height === seededHeight)?.id ?? "custom",
    );
  }, [initialSettings]);

  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  });

  // Emit settings on change, skipping the echo once local state has converged
  // on initialSettings. Mirrors compress-settings.
  useEffect(() => {
    const next: Record<string, unknown> = {
      width,
      height,
      background,
      format: background === "transparent" ? "png" : outputFormat,
      maxSizeKb: Number(maxSizeKb),
      threshold,
    };
    if (initialSettings && canonicalSettings(next) === canonicalSettings(initialSettings)) {
      return;
    }
    onChangeRef.current?.(next);
  }, [width, height, background, outputFormat, maxSizeKb, threshold, initialSettings]);

  const applyPreset = (id: string) => {
    setPresetId(id);
    const preset = PRESETS.find((entry) => entry.id === id);
    if (preset) {
      setWidth(preset.width);
      setHeight(preset.height);
    }
  };

  return (
    <div className="space-y-4">
      <p className="text-xs text-muted-foreground">{copy.description}</p>

      <div>
        <label htmlFor="signature-preset" className="text-xs text-muted-foreground">
          {copy.preset}
        </label>
        <select
          id="signature-preset"
          value={presetId}
          onChange={(e) => applyPreset(e.target.value)}
          className="mt-0.5 w-full px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground"
        >
          {PRESETS.map((preset) => (
            <option key={preset.id} value={preset.id}>
              {preset.width} x {preset.height} px
            </option>
          ))}
          <option value="custom">{copy.presetCustom}</option>
        </select>
      </div>

      <div className="flex gap-2">
        <div className="flex-1">
          <label htmlFor="signature-width" className="text-xs text-muted-foreground">
            {copy.width}
          </label>
          <input
            id="signature-width"
            type="number"
            min={1}
            value={width}
            onChange={(e) => {
              setPresetId("custom");
              setWidth(Number(e.target.value));
            }}
            className="mt-0.5 w-full min-w-0 px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground tabular-nums"
          />
        </div>
        <div className="flex-1">
          <label htmlFor="signature-height" className="text-xs text-muted-foreground">
            {copy.height}
          </label>
          <input
            id="signature-height"
            type="number"
            min={1}
            value={height}
            onChange={(e) => {
              setPresetId("custom");
              setHeight(Number(e.target.value));
            }}
            className="mt-0.5 w-full min-w-0 px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground tabular-nums"
          />
        </div>
      </div>

      <div>
        <p className="text-xs text-muted-foreground">{copy.background}</p>
        <div className="flex gap-1 mt-1">
          <button
            type="button"
            onClick={() => setBackground("white")}
            className={`flex-1 text-xs py-1.5 rounded ${background === "white" ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}
          >
            {copy.white}
          </button>
          <button
            type="button"
            onClick={() => {
              setBackground("transparent");
              setOutputFormat("png");
            }}
            className={`flex-1 text-xs py-1.5 rounded ${background === "transparent" ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}
          >
            {copy.transparent}
          </button>
        </div>
      </div>

      <div>
        <label htmlFor="signature-format" className="text-xs text-muted-foreground">
          {copy.format}
        </label>
        <select
          id="signature-format"
          value={background === "transparent" ? "png" : outputFormat}
          onChange={(e) => setOutputFormat(e.target.value as SignatureFormat)}
          className="mt-0.5 w-full px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground"
        >
          <option value="png">PNG</option>
          <option value="jpeg" disabled={background === "transparent"}>
            JPEG
          </option>
        </select>
        {background === "transparent" && (
          <p className="mt-1 text-[10px] text-muted-foreground">{copy.transparentNeedsPng}</p>
        )}
      </div>

      <div>
        <label htmlFor="signature-max-size" className="text-xs text-muted-foreground">
          {copy.maxSizeKb}
        </label>
        <input
          id="signature-max-size"
          type="number"
          min={0.1}
          step={0.1}
          value={maxSizeKb}
          onChange={(e) => setMaxSizeKb(e.target.value)}
          className="mt-0.5 w-full px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground tabular-nums"
        />
        <p className="mt-1 text-[10px] text-muted-foreground">{copy.capHint}</p>
      </div>

      <div>
        <div className="flex justify-between items-center">
          <label htmlFor="signature-threshold" className="text-xs text-muted-foreground">
            {copy.threshold}
          </label>
          <span className="text-xs font-mono text-foreground tabular-nums">{threshold}</span>
        </div>
        <input
          id="signature-threshold"
          type="range"
          min={1}
          max={254}
          value={threshold}
          onChange={(e) => setThreshold(Number(e.target.value))}
          className="w-full mt-1"
        />
        <p className="mt-1 text-[10px] text-muted-foreground">{copy.thresholdHint}</p>
      </div>
    </div>
  );
}

export function SignatureForFormsSettings() {
  const { t } = useTranslation();
  const copy = t.toolSettings["signature-for-forms"];
  const { files } = useFileStore();
  const {
    processFiles,
    processAllFiles,
    processing,
    error,
    downloadUrl,
    processedSize,
    progress,
    resultPayload,
  } = useToolProcessor("signature-for-forms");
  const [settings, setSettings] = useState<Record<string, unknown>>({});
  const { applyKey } = useToolPresetBridge("signature-for-forms", settings, setSettings);

  const handleProcess = () => {
    if (files.length > 1) {
      processAllFiles(files, settings);
    } else {
      processFiles(files, settings);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!files.length || processing) return;
    handleProcess();
  };

  const hasFile = files.length > 0;
  const canProcess =
    Number(settings.maxSizeKb) > 0 && Number(settings.width) > 0 && Number(settings.height) > 0;
  const disabledReason = hasFile && !canProcess ? copy.enterSize : undefined;
  const resultSize =
    typeof resultPayload?.byteSize === "number" ? resultPayload.byteSize : processedSize;
  const resultWidth = resultPayload?.width ?? settings.width;
  const resultHeight = resultPayload?.height ?? settings.height;

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <SignatureForFormsControls key={applyKey} settings={settings} onChange={setSettings} />

      {error && <p className="text-xs text-destructive-ink">{error}</p>}

      {downloadUrl && resultSize != null && (
        <p className="text-xs text-muted-foreground" data-testid="signature-result-size">
          {format(copy.resultSize, {
            size: (resultSize / 1024).toFixed(1),
            width: String(resultWidth ?? ""),
            height: String(resultHeight ?? ""),
          })}
        </p>
      )}

      {processing ? (
        <ProgressCard
          active={processing}
          phase={progress.phase === "idle" ? "uploading" : progress.phase}
          label={
            files.length > 1
              ? format(copy.progressLabelBatch, { count: files.length })
              : copy.progressLabel
          }
          stage={progress.stage}
          percent={progress.percent}
          elapsed={progress.elapsed}
        />
      ) : (
        <ToolSubmitButton
          disabled={!hasFile || !canProcess || processing}
          disabledReason={disabledReason}
          processing={processing}
          testId="signature-for-forms-submit"
        >
          {files.length > 1 ? format(copy.submitBatch, { count: files.length }) : copy.submit}
        </ToolSubmitButton>
      )}

      {downloadUrl && (
        <ResultDownloadLink href={downloadUrl} testId="signature-for-forms-download" />
      )}
    </form>
  );
}
