import { formatTargetKb, kbToBytes } from "@snapotter/shared";
import { useEffect, useRef, useState } from "react";
import { ProgressCard } from "@/components/common/progress-card";
import { ToolSubmitButton } from "@/components/common/tool-submit-button";
import { useToolPresetBridge } from "@/components/tools/tool-presets";
import { useTranslation } from "@/contexts/i18n-context";
import { useToolProcessor } from "@/hooks/use-tool-processor";
import { format } from "@/lib/format";
import { useFileStore } from "@/stores/file-store";

type Quality = "light" | "balanced" | "strong";
type Resolution = "original" | "1080p" | "720p" | "480p";
type CompressMode = "quality" | "targetSize";
type SizeUnit = "KB" | "MB";

/**
 * The caps a video hits when it has to travel, smallest first (#1060).
 * Decimal KB throughout, like every target-size tool (#1272): Discord's 10 MB
 * limit is 10,485,760 bytes, so planning against 10,000,000 is safely under it.
 */
export const VIDEO_TARGET_PRESETS = [
  { id: "discord", sizeKb: 10_000, labelKey: "presetDiscord" },
  { id: "whatsapp", sizeKb: 16_000, labelKey: "presetWhatsApp" },
  { id: "email", sizeKb: 25_000, labelKey: "presetEmail" },
] as const;

/** Stable serialization (sorted keys) for comparing two settings payloads. */
function canonicalSettings(settings: Record<string, unknown>): string {
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(settings).sort()) {
    sorted[key] = settings[key];
  }
  return JSON.stringify(sorted);
}

export interface CompressVideoControlsProps {
  settings?: Record<string, unknown>;
  onChange?: (settings: Record<string, unknown>) => void;
}

export function CompressVideoControls({ settings: initial, onChange }: CompressVideoControlsProps) {
  const { t } = useTranslation();
  const s = t.toolSettings["compress-video"];
  // Quality is the default so a loaded file can run immediately; target size
  // needs a value before the server will accept it (#5439).
  const [mode, setMode] = useState<CompressMode>("quality");
  const [quality, setQuality] = useState<Quality>("balanced");
  const [resolution, setResolution] = useState<Resolution>("original");
  const [targetValue, setTargetValue] = useState("");
  const [unit, setUnit] = useState<SizeUnit>("MB");

  // Seed local state from preloaded settings exactly once (a pipeline step can
  // mount this control with non-default settings). One-time, not a re-sync: see
  // compress-settings.tsx for why a re-sync loops (React error #185).
  const initializedRef = useRef(false);
  useEffect(() => {
    if (!initial || initializedRef.current) return;
    initializedRef.current = true;
    if (initial.mode === "targetSize") setMode("targetSize");
    if (initial.quality != null) setQuality(initial.quality as Quality);
    if (initial.resolution != null) setResolution(initial.resolution as Resolution);
    if (initial.targetSizeKb != null) {
      setTargetValue(String(initial.targetSizeKb));
      setUnit("KB");
    }
  }, [initial]);

  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  });

  // Decimal units, like the server (#1272): 1 MB = 1000 KB = 1,000,000 bytes.
  const targetKb = unit === "MB" ? Number(targetValue) * 1000 : Number(targetValue);
  const activePreset =
    VIDEO_TARGET_PRESETS.find((preset) => preset.sizeKb === targetKb)?.id ?? "custom";

  // Emit settings on change, skipping the echo of preloaded settings so a
  // pipeline step's own value is not immediately written back (#5439).
  useEffect(() => {
    const next: Record<string, unknown> =
      mode === "quality"
        ? { mode, quality, resolution }
        : {
            mode,
            quality,
            resolution,
            targetSizeKb: Number.isFinite(targetKb) ? targetKb : 0,
          };

    if (initial && canonicalSettings(next) === canonicalSettings(initial)) {
      return;
    }

    onChangeRef.current?.(next);
  }, [mode, quality, resolution, targetKb, initial]);

  const choosePreset = (sizeKb: number) => {
    setUnit("MB");
    setTargetValue(String(sizeKb / 1000));
  };

  return (
    <div className="space-y-4">
      <div>
        <p className="text-sm font-medium text-muted-foreground">{s.mode}</p>
        <div className="flex gap-1 mt-1">
          <button
            type="button"
            onClick={() => setMode("quality")}
            className={`flex-1 text-xs py-1.5 rounded ${mode === "quality" ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}
          >
            {s.modeQuality}
          </button>
          <button
            type="button"
            onClick={() => setMode("targetSize")}
            className={`flex-1 text-xs py-1.5 rounded ${mode === "targetSize" ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}
          >
            {s.modeTargetSize}
          </button>
        </div>
      </div>

      {mode === "quality" ? (
        <div>
          <label htmlFor="cpvp-quality" className="text-xs text-muted-foreground">
            {s.quality}
          </label>
          <select
            id="cpvp-quality"
            value={quality}
            onChange={(e) => setQuality(e.target.value as Quality)}
            className="w-full mt-0.5 px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground"
          >
            <option value="light">{s.light}</option>
            <option value="balanced">{s.balanced}</option>
            <option value="strong">{s.strong}</option>
          </select>
        </div>
      ) : (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">{s.preset}</p>
          <div className="grid grid-cols-2 gap-1">
            {VIDEO_TARGET_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => choosePreset(preset.sizeKb)}
                className={`text-xs py-1.5 px-2 rounded ${activePreset === preset.id ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}
              >
                {format(s.presetOption, {
                  name: s[preset.labelKey],
                  size: preset.sizeKb / 1000,
                })}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setTargetValue("")}
              className={`text-xs py-1.5 px-2 rounded ${activePreset === "custom" ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}
            >
              {s.presetCustom}
            </button>
          </div>
          <label htmlFor="cpvp-target-size" className="text-xs text-muted-foreground">
            {s.modeTargetSize}
          </label>
          <div className="flex gap-1.5">
            <input
              id="cpvp-target-size"
              type="number"
              value={targetValue}
              onChange={(e) => setTargetValue(e.target.value)}
              min={1}
              placeholder={format(t.common.examplePlaceholder, {
                value: unit === "KB" ? "10000" : "10",
              })}
              className="flex-1 min-w-0 px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
            />
            <select
              value={unit}
              onChange={(e) => setUnit(e.target.value as SizeUnit)}
              className="px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground"
            >
              <option value="KB">KB</option>
              <option value="MB">MB</option>
            </select>
          </div>
        </div>
      )}

      <div>
        <label htmlFor="cpvp-resolution" className="text-xs text-muted-foreground">
          {s.resolution}
        </label>
        <select
          id="cpvp-resolution"
          value={resolution}
          onChange={(e) => setResolution(e.target.value as Resolution)}
          className="w-full mt-0.5 px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground"
        >
          <option value="original">{s.original}</option>
          <option value="1080p">1080p</option>
          <option value="720p">720p</option>
          <option value="480p">480p</option>
        </select>
      </div>
    </div>
  );
}

export function CompressVideoSettings() {
  const { t } = useTranslation();
  const s = t.toolSettings["compress-video"];
  const { files, currentEntry } = useFileStore();
  const { processFiles, processAllFiles, processing, error, progress } =
    useToolProcessor("compress-video");
  const [settings, setSettings] = useState<Record<string, unknown>>({});
  const { applyKey } = useToolPresetBridge("compress-video", settings, setSettings);

  const hasFile = files.length > 0;
  const hasMultiple = files.length > 1;
  const targetMissing = settings.mode === "targetSize" && !(Number(settings.targetSizeKb) > 0);
  const canProcess = !targetMissing;
  const disabledReason = hasFile && targetMissing ? t.toolSubmit.enterTargetSize : undefined;

  // Target mode always either lands under the target or fails, so a completed
  // run has one honest thing to report: what it ended up at.
  const done = currentEntry?.status === "completed";
  const notes = done ? currentEntry.resultNotes : null;
  const targetKb = notes?.targetKb;
  const achieved = done ? currentEntry.processedSize : null;

  const handleProcess = () => {
    if (hasMultiple) {
      processAllFiles(files, settings);
    } else {
      processFiles(files, settings);
    }
  };

  return (
    <div className="space-y-4">
      <CompressVideoControls key={applyKey} settings={settings} onChange={setSettings} />

      {settings.mode === "targetSize" && (
        <p className="text-[11px] text-muted-foreground">{s.targetSizeHint}</p>
      )}

      {targetKb != null && notes?.targetMet && achieved != null && (
        <p className="text-xs text-success-ink" data-testid="compress-video-target-met">
          {format(s.targetReached, {
            target: formatTargetKb(kbToBytes(targetKb)),
            size: formatTargetKb(achieved),
          })}
        </p>
      )}

      {error && <p className="text-xs text-destructive-ink">{error}</p>}

      {processing ? (
        <ProgressCard
          active={processing}
          phase={progress.phase === "idle" ? "uploading" : progress.phase}
          label={s.progressLabel}
          stage={progress.stage}
          percent={progress.percent}
          elapsed={progress.elapsed}
        />
      ) : (
        <ToolSubmitButton
          type="button"
          disabled={!hasFile || !canProcess || processing}
          disabledReason={disabledReason}
          processing={processing}
          testId="compress-video-submit"
          onClick={handleProcess}
        >
          {hasMultiple ? format(s.submitBatch, { count: files.length }) : s.submit}
        </ToolSubmitButton>
      )}
    </div>
  );
}
