import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ProgressCard } from "@/components/common/progress-card";
import { useToolPresetBridge } from "@/components/tools/tool-presets";
import { useTranslation } from "@/contexts/i18n-context";
import { useToolProcessor } from "@/hooks/use-tool-processor";
import { format } from "@/lib/format";
import { useFileStore } from "@/stores/file-store";

type Mode = "fps" | "multiplier";
type Quality = "standard" | "high";

const selectClass =
  "w-full mt-0.5 px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground";

export function InterpolateVideoSettings() {
  const { t } = useTranslation();
  const s = t.toolSettings["interpolate-video"];
  const { files } = useFileStore();
  const { processFiles, processAllFiles, processing, error, progress } =
    useToolProcessor("interpolate-video");

  const [mode, setMode] = useState<Mode>("fps");
  const [fps, setFps] = useState(60);
  const [multiplier, setMultiplier] = useState(2);
  const [quality, setQuality] = useState<Quality>("standard");

  const presetSettings = useMemo(
    () => ({ mode, fps, multiplier, quality }),
    [mode, fps, multiplier, quality],
  );
  const applyPreset = useCallback((next: Record<string, unknown>) => {
    if (typeof next.mode === "string") setMode(next.mode as Mode);
    if (next.fps != null) setFps(Number(next.fps));
    if (next.multiplier != null) setMultiplier(Number(next.multiplier));
    if (typeof next.quality === "string") setQuality(next.quality as Quality);
  }, []);
  useToolPresetBridge("interpolate-video", presetSettings, applyPreset);

  const hasFile = files.length > 0;
  const hasMultiple = files.length > 1;

  const handleProcess = () => {
    const settings = presetSettings;
    if (hasMultiple) {
      processAllFiles(files, settings);
    } else {
      processFiles(files, settings);
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <label htmlFor="iv-mode" className="text-xs text-muted-foreground">
          {s.mode}
        </label>
        <select
          id="iv-mode"
          value={mode}
          onChange={(e) => setMode(e.target.value as Mode)}
          className={selectClass}
        >
          <option value="fps">{s.modeFps}</option>
          <option value="multiplier">{s.modeMultiplier}</option>
        </select>
      </div>

      {mode === "fps" ? (
        <div>
          <label htmlFor="iv-fps" className="text-xs text-muted-foreground">
            {s.fps}
          </label>
          <input
            id="iv-fps"
            type="number"
            min={1}
            max={240}
            step={1}
            value={fps}
            onChange={(e) => setFps(Number(e.target.value))}
            className={selectClass}
          />
        </div>
      ) : (
        <div>
          <label htmlFor="iv-multiplier" className="text-xs text-muted-foreground">
            {s.multiplier}
          </label>
          <select
            id="iv-multiplier"
            value={multiplier}
            onChange={(e) => setMultiplier(Number(e.target.value))}
            className={selectClass}
          >
            <option value={2}>2x</option>
            <option value={4}>4x</option>
          </select>
        </div>
      )}

      <div>
        <label htmlFor="iv-quality" className="text-xs text-muted-foreground">
          {s.quality}
        </label>
        <select
          id="iv-quality"
          value={quality}
          onChange={(e) => setQuality(e.target.value as Quality)}
          className={selectClass}
        >
          <option value="standard">{s.qualityStandard}</option>
          <option value="high">{s.qualityHigh}</option>
        </select>
      </div>

      <p className="text-xs text-muted-foreground">{s.hint}</p>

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
        <button
          type="button"
          data-testid="interpolate-video-submit"
          onClick={handleProcess}
          disabled={!hasFile || processing}
          className="w-full py-2.5 rounded-lg bg-primary text-primary-foreground font-medium disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {hasMultiple ? format(s.submitBatch, { count: files.length }) : s.submit}
        </button>
      )}
    </div>
  );
}

export interface InterpolateVideoControlsProps {
  settings?: Record<string, unknown>;
  onChange?: (settings: Record<string, unknown>) => void;
}

export function InterpolateVideoControls({
  settings: initial,
  onChange,
}: InterpolateVideoControlsProps) {
  const { t } = useTranslation();
  const s = t.toolSettings["interpolate-video"];
  const [mode, setMode] = useState<Mode>("fps");
  const [fps, setFps] = useState(60);
  const [multiplier, setMultiplier] = useState(2);
  const [quality, setQuality] = useState<Quality>("standard");

  const initializedRef = useRef(false);
  useEffect(() => {
    if (!initial || initializedRef.current) return;
    initializedRef.current = true;
    if (initial.mode === "fps" || initial.mode === "multiplier") setMode(initial.mode);
    if (initial.fps != null) setFps(Number(initial.fps));
    if (initial.multiplier != null) setMultiplier(Number(initial.multiplier));
    if (initial.quality === "standard" || initial.quality === "high") setQuality(initial.quality);
  }, [initial]);

  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  });
  useEffect(() => {
    onChangeRef.current?.({ mode, fps, multiplier, quality });
  }, [mode, fps, multiplier, quality]);

  return (
    <div className="space-y-4">
      <div>
        <label htmlFor="ivp-mode" className="text-xs text-muted-foreground">
          {s.mode}
        </label>
        <select
          id="ivp-mode"
          value={mode}
          onChange={(e) => setMode(e.target.value as Mode)}
          className={selectClass}
        >
          <option value="fps">{s.modeFps}</option>
          <option value="multiplier">{s.modeMultiplier}</option>
        </select>
      </div>

      {mode === "fps" ? (
        <div>
          <label htmlFor="ivp-fps" className="text-xs text-muted-foreground">
            {s.fps}
          </label>
          <input
            id="ivp-fps"
            type="number"
            min={1}
            max={240}
            step={1}
            value={fps}
            onChange={(e) => setFps(Number(e.target.value))}
            className={selectClass}
          />
        </div>
      ) : (
        <div>
          <label htmlFor="ivp-multiplier" className="text-xs text-muted-foreground">
            {s.multiplier}
          </label>
          <select
            id="ivp-multiplier"
            value={multiplier}
            onChange={(e) => setMultiplier(Number(e.target.value))}
            className={selectClass}
          >
            <option value={2}>2x</option>
            <option value={4}>4x</option>
          </select>
        </div>
      )}

      <div>
        <label htmlFor="ivp-quality" className="text-xs text-muted-foreground">
          {s.quality}
        </label>
        <select
          id="ivp-quality"
          value={quality}
          onChange={(e) => setQuality(e.target.value as Quality)}
          className={selectClass}
        >
          <option value="standard">{s.qualityStandard}</option>
          <option value="high">{s.qualityHigh}</option>
        </select>
      </div>
    </div>
  );
}
