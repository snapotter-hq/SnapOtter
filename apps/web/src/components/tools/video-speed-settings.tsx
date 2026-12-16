import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ProgressCard } from "@/components/common/progress-card";
import { useToolPresetBridge } from "@/components/tools/tool-presets";
import { useTranslation } from "@/contexts/i18n-context";
import { useToolProcessor } from "@/hooks/use-tool-processor";
import { format } from "@/lib/format";
import { useFileStore } from "@/stores/file-store";

export function VideoSpeedSettings() {
  const { t } = useTranslation();
  const s = t.toolSettings["video-speed"];
  const { files } = useFileStore();
  const { processFiles, processAllFiles, processing, error, progress } =
    useToolProcessor("video-speed");

  const [factor, setFactor] = useState(2);
  const [keepPitch, setKeepPitch] = useState(true);

  const presetSettings = useMemo(() => ({ factor, keepPitch }), [factor, keepPitch]);
  const applyPreset = useCallback((next: Record<string, unknown>) => {
    if (next.factor != null) setFactor(Number(next.factor));
    if (next.keepPitch != null) setKeepPitch(Boolean(next.keepPitch));
  }, []);
  useToolPresetBridge("video-speed", presetSettings, applyPreset);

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
        <label htmlFor="vs-factor" className="text-xs text-muted-foreground">
          {s.factor}
        </label>
        <input
          id="vs-factor"
          type="number"
          min={0.25}
          max={4}
          step={0.25}
          value={factor}
          onChange={(e) => setFactor(Number(e.target.value))}
          className="w-full mt-0.5 px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground"
        />
      </div>

      <label className="flex items-center gap-2 text-sm text-foreground">
        <input
          type="checkbox"
          checked={keepPitch}
          onChange={(e) => setKeepPitch(e.target.checked)}
          className="rounded"
        />
        {s.keepPitch}
      </label>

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
          data-testid="video-speed-submit"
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

export interface VideoSpeedControlsProps {
  settings?: Record<string, unknown>;
  onChange?: (settings: Record<string, unknown>) => void;
}

export function VideoSpeedControls({ settings: initial, onChange }: VideoSpeedControlsProps) {
  const { t } = useTranslation();
  const s = t.toolSettings["video-speed"];
  const [factor, setFactor] = useState(2);
  const [keepPitch, setKeepPitch] = useState(true);

  const initializedRef = useRef(false);
  useEffect(() => {
    if (!initial || initializedRef.current) return;
    initializedRef.current = true;
    if (initial.factor != null) setFactor(Number(initial.factor));
    if (initial.keepPitch != null) setKeepPitch(Boolean(initial.keepPitch));
  }, [initial]);

  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  });
  useEffect(() => {
    onChangeRef.current?.({ factor, keepPitch });
  }, [factor, keepPitch]);

  return (
    <div className="space-y-4">
      <div>
        <label htmlFor="vsp-factor" className="text-xs text-muted-foreground">
          {s.factor}
        </label>
        <input
          id="vsp-factor"
          type="number"
          min={0.25}
          max={4}
          step={0.25}
          value={factor}
          onChange={(e) => setFactor(Number(e.target.value))}
          className="w-full mt-0.5 px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground"
        />
      </div>
      <label className="flex items-center gap-2 text-sm text-foreground">
        <input
          type="checkbox"
          checked={keepPitch}
          onChange={(e) => setKeepPitch(e.target.checked)}
          className="rounded"
        />
        {s.keepPitch}
      </label>
    </div>
  );
}
