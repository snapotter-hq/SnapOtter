import { useCallback, useMemo, useState } from "react";
import { ProgressCard } from "@/components/common/progress-card";
import { ResultDownloadLink } from "@/components/common/result-download-link";
import { useToolPresetBridge } from "@/components/tools/tool-presets";
import { useTranslation } from "@/contexts/i18n-context";
import { useToolProcessor } from "@/hooks/use-tool-processor";
import { format } from "@/lib/format";
import { useFileStore } from "@/stores/file-store";

type Model = "auto" | "ddcolor" | "opencv";

const MODEL_OPTIONS: Model[] = ["opencv", "auto", "ddcolor"];

export function ColorizeSettings() {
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
  } = useToolProcessor("colorize");

  const [model, setModel] = useState<Model>("auto");
  const [intensity, setIntensity] = useState(100);

  const modelText: Record<Model, { label: string; desc: string }> = {
    opencv: { label: t.toolSettings.colorize.fast, desc: t.toolSettings.colorize.fastDesc },
    auto: { label: t.toolSettings.colorize.balanced, desc: t.toolSettings.colorize.balancedDesc },
    ddcolor: { label: t.toolSettings.colorize.best, desc: t.toolSettings.colorize.bestDesc },
  };

  const hasFile = files.length > 0;
  const hasMultiple = files.length > 1;

  const presetSettings = useMemo(
    () => ({
      model,
      intensity: intensity / 100,
    }),
    [model, intensity],
  );
  const applyPreset = useCallback((next: Record<string, unknown>) => {
    if (next.model === "auto" || next.model === "ddcolor" || next.model === "opencv") {
      setModel(next.model);
    }
    if (next.intensity != null) setIntensity(Math.round(Number(next.intensity) * 100));
  }, []);
  useToolPresetBridge("colorize", presetSettings, applyPreset);

  const handleProcess = () => {
    const settings = presetSettings;
    if (hasMultiple) {
      processAllFiles(files, settings);
    } else {
      processFiles(files, settings);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (hasFile && !processing) handleProcess();
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-3">
      {/* Model selector */}
      <SectionLabel>{t.toolSettings.colorize.aiModel}</SectionLabel>
      <div className="grid grid-cols-3 gap-1">
        {MODEL_OPTIONS.map((value) => (
          <button
            type="button"
            key={value}
            onClick={() => setModel(value)}
            className={`text-xs py-2 rounded transition-colors ${
              model === value
                ? "bg-primary text-primary-foreground"
                : "bg-muted text-muted-foreground hover:bg-primary/10"
            }`}
          >
            <span className="block font-medium">{modelText[value].label}</span>
            <span className="block text-[10px] opacity-70">{modelText[value].desc}</span>
          </button>
        ))}
      </div>

      {/* Color intensity */}
      <SectionLabel>{t.toolSettings.colorize.colorIntensity}</SectionLabel>
      <div>
        <div className="flex justify-between items-center">
          <span className="text-xs text-muted-foreground">
            {intensity === 0
              ? t.toolSettings.colorize.grayscaleLabel
              : intensity < 50
                ? t.toolSettings.colorize.subtleLabel
                : intensity < 80
                  ? t.toolSettings.colorize.naturalLabel
                  : t.toolSettings.colorize.vividLabel}
          </span>
          <span className="text-xs font-mono text-foreground tabular-nums w-10 text-end">
            {intensity}%
          </span>
        </div>
        <input
          type="range"
          min={10}
          max={100}
          step={5}
          value={intensity}
          onChange={(e) => setIntensity(Number(e.target.value))}
          className="w-full mt-0.5"
        />
        <p className="text-[10px] text-muted-foreground mt-0.5">
          {t.toolSettings.colorize.intensityHint}
        </p>
      </div>

      {error && <p className="text-xs text-destructive-ink">{error}</p>}

      {originalSize != null && processedSize != null && (
        <div className="text-xs text-muted-foreground space-y-0.5">
          <p>
            {format(t.toolSettings.colorize.originalKb, {
              size: (originalSize / 1024).toFixed(1),
            })}
          </p>
          <p>
            {format(t.toolSettings.colorize.colorizedKb, {
              size: (processedSize / 1024).toFixed(1),
            })}
          </p>
        </div>
      )}

      {processing ? (
        <ProgressCard
          active={processing}
          phase={progress.phase === "idle" ? "uploading" : progress.phase}
          label={
            hasMultiple
              ? format(t.toolSettings.colorize.progressLabelBatch, { count: files.length })
              : t.toolSettings.colorize.progressLabel
          }
          stage={progress.stage}
          percent={progress.percent}
          elapsed={progress.elapsed}
        />
      ) : (
        <button
          type="submit"
          data-testid="colorize-submit"
          disabled={!hasFile || processing}
          className="w-full py-2.5 rounded-lg bg-primary text-primary-foreground font-medium disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
        >
          {hasMultiple
            ? format(t.toolSettings.colorize.submitBatch, { count: files.length })
            : t.toolSettings.colorize.submit}
        </button>
      )}

      {!hasMultiple && downloadUrl && (
        <ResultDownloadLink href={downloadUrl} testId="colorize-download" />
      )}
    </form>
  );
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground pt-1">
      {children}
    </p>
  );
}
