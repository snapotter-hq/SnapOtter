import { useCallback, useMemo, useState } from "react";
import { ProgressCard } from "@/components/common/progress-card";
import { useToolPresetBridge } from "@/components/tools/tool-presets";
import { useTranslation } from "@/contexts/i18n-context";
import { useToolProcessor } from "@/hooks/use-tool-processor";
import { format } from "@/lib/format";
import { useFileStore } from "@/stores/file-store";

export function FadeAudioSettings() {
  const { t } = useTranslation();
  const s = t.toolSettings["fade-audio"];
  const { files } = useFileStore();
  const { processFiles, processAllFiles, processing, error, progress } =
    useToolProcessor("fade-audio");

  const [fadeInS, setFadeInS] = useState(1);
  const [fadeOutS, setFadeOutS] = useState(1);

  const presetSettings = useMemo(() => ({ fadeInS, fadeOutS }), [fadeInS, fadeOutS]);
  const applyPreset = useCallback((next: Record<string, unknown>) => {
    if (next.fadeInS != null) setFadeInS(Number(next.fadeInS));
    if (next.fadeOutS != null) setFadeOutS(Number(next.fadeOutS));
  }, []);
  useToolPresetBridge("fade-audio", presetSettings, applyPreset);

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
        <label htmlFor="fa-fadein" className="text-xs text-muted-foreground">
          {s["fade-in-s"]}
        </label>
        <input
          id="fa-fadein"
          type="number"
          min={0}
          max={30}
          step={0.5}
          value={fadeInS}
          onChange={(e) => setFadeInS(Number(e.target.value))}
          className="w-full mt-0.5 px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground"
        />
      </div>

      <div>
        <label htmlFor="fa-fadeout" className="text-xs text-muted-foreground">
          {s["fade-out-s"]}
        </label>
        <input
          id="fa-fadeout"
          type="number"
          min={0}
          max={30}
          step={0.5}
          value={fadeOutS}
          onChange={(e) => setFadeOutS(Number(e.target.value))}
          className="w-full mt-0.5 px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground"
        />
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
          data-testid="fade-audio-submit"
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
