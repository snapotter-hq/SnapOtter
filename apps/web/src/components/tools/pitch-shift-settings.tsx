import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ProgressCard } from "@/components/common/progress-card";
import { useToolPresetBridge } from "@/components/tools/tool-presets";
import { useTranslation } from "@/contexts/i18n-context";
import { useToolProcessor } from "@/hooks/use-tool-processor";
import { format } from "@/lib/format";
import { useFileStore } from "@/stores/file-store";

export function PitchShiftSettings() {
  const { t } = useTranslation();
  const s = t.toolSettings["pitch-shift"];
  const { files } = useFileStore();
  const { processFiles, processAllFiles, processing, error, progress } =
    useToolProcessor("pitch-shift");

  const [semitones, setSemitones] = useState(3);

  const presetSettings = useMemo(() => ({ semitones }), [semitones]);
  const applyPreset = useCallback((next: Record<string, unknown>) => {
    if (next.semitones != null) setSemitones(Number(next.semitones));
  }, []);
  useToolPresetBridge("pitch-shift", presetSettings, applyPreset);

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
        <label htmlFor="ps-semi" className="text-xs text-muted-foreground">
          {s.semitones}
        </label>
        <input
          id="ps-semi"
          type="number"
          min={-12}
          max={12}
          step={1}
          value={semitones}
          onChange={(e) => setSemitones(Number(e.target.value))}
          className="w-full mt-0.5 px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground"
        />
        <p className="text-[10px] text-muted-foreground mt-0.5">{s.hint}</p>
      </div>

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
          data-testid="pitch-shift-submit"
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

export interface PitchShiftControlsProps {
  settings?: Record<string, unknown>;
  onChange?: (settings: Record<string, unknown>) => void;
}

export function PitchShiftControls({ settings: initial, onChange }: PitchShiftControlsProps) {
  const { t } = useTranslation();
  const s = t.toolSettings["pitch-shift"];
  const [semitones, setSemitones] = useState(3);

  const initializedRef = useRef(false);
  useEffect(() => {
    if (!initial || initializedRef.current) return;
    initializedRef.current = true;
    if (initial.semitones != null) setSemitones(Number(initial.semitones));
  }, [initial]);

  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  });
  useEffect(() => {
    onChangeRef.current?.({ semitones });
  }, [semitones]);

  return (
    <div className="space-y-4">
      <div>
        <label htmlFor="psp-semi" className="text-xs text-muted-foreground">
          {s.semitones}
        </label>
        <input
          id="psp-semi"
          type="number"
          min={-12}
          max={12}
          step={1}
          value={semitones}
          onChange={(e) => setSemitones(Number(e.target.value))}
          className="w-full mt-0.5 px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground"
        />
      </div>
    </div>
  );
}
