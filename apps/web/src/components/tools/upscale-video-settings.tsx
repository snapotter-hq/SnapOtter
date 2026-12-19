import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ProgressCard } from "@/components/common/progress-card";
import { useToolPresetBridge } from "@/components/tools/tool-presets";
import { useTranslation } from "@/contexts/i18n-context";
import { useToolProcessor } from "@/hooks/use-tool-processor";
import { format } from "@/lib/format";
import { useFeaturesStore } from "@/stores/features-store";
import { useFileStore } from "@/stores/file-store";

type Scale = 2 | 4;

const selectClass =
  "w-full mt-0.5 px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground";

/**
 * The features endpoint reports a CPU ceiling only when no GPU may run the
 * upscaler, so a non-null value means this server can't take a video job. The
 * server still refuses at run time; this just says so before the upload.
 */
function useNoGpu(): boolean {
  return useFeaturesStore((s) => s.upscaleCpuMaxMp !== null);
}

export function UpscaleVideoSettings() {
  const { t } = useTranslation();
  const s = t.toolSettings["upscale-video"];
  const { files } = useFileStore();
  const noGpu = useNoGpu();
  const { processFiles, processAllFiles, processing, error, progress } =
    useToolProcessor("upscale-video");

  const [scale, setScale] = useState<Scale>(2);

  const presetSettings = useMemo(() => ({ scale }), [scale]);
  const applyPreset = useCallback((next: Record<string, unknown>) => {
    if (next.scale === 2 || next.scale === 4) setScale(next.scale);
  }, []);
  useToolPresetBridge("upscale-video", presetSettings, applyPreset);

  const hasFile = files.length > 0;
  const hasMultiple = files.length > 1;

  const handleProcess = () => {
    if (noGpu) return;
    if (hasMultiple) {
      processAllFiles(files, presetSettings);
    } else {
      processFiles(files, presetSettings);
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <label htmlFor="uv-scale" className="text-xs text-muted-foreground">
          {s.scale}
        </label>
        <select
          id="uv-scale"
          value={scale}
          onChange={(e) => setScale(Number(e.target.value) as Scale)}
          className={selectClass}
        >
          <option value={2}>2x</option>
          <option value={4}>4x</option>
        </select>
      </div>

      <p className="text-xs text-muted-foreground">{s.hint}</p>

      {noGpu && (
        <p
          className="text-xs text-muted-foreground rounded-lg border border-border bg-muted/40 px-3 py-2"
          data-testid="upscale-video-no-gpu"
        >
          {s.gpuRequired}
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
        <button
          type="button"
          data-testid="upscale-video-submit"
          onClick={handleProcess}
          disabled={!hasFile || processing || noGpu}
          className="w-full py-2.5 rounded-lg bg-primary text-primary-foreground font-medium disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {hasMultiple ? format(s.submitBatch, { count: files.length }) : s.submit}
        </button>
      )}
    </div>
  );
}

export interface UpscaleVideoControlsProps {
  settings?: Record<string, unknown>;
  onChange?: (settings: Record<string, unknown>) => void;
}

export function UpscaleVideoControls({ settings: initial, onChange }: UpscaleVideoControlsProps) {
  const { t } = useTranslation();
  const s = t.toolSettings["upscale-video"];
  const [scale, setScale] = useState<Scale>(2);

  const initializedRef = useRef(false);
  useEffect(() => {
    if (!initial || initializedRef.current) return;
    initializedRef.current = true;
    if (initial.scale === 2 || initial.scale === 4) setScale(initial.scale);
  }, [initial]);

  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  });
  useEffect(() => {
    onChangeRef.current?.({ scale });
  }, [scale]);

  return (
    <div className="space-y-4">
      <div>
        <label htmlFor="uvp-scale" className="text-xs text-muted-foreground">
          {s.scale}
        </label>
        <select
          id="uvp-scale"
          value={scale}
          onChange={(e) => setScale(Number(e.target.value) as Scale)}
          className={selectClass}
        >
          <option value={2}>2x</option>
          <option value={4}>4x</option>
        </select>
      </div>
    </div>
  );
}
