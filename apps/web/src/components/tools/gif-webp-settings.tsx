import { useCallback, useMemo, useState } from "react";
import { ProgressCard } from "@/components/common/progress-card";
import { ResultDownloadLink } from "@/components/common/result-download-link";
import { useToolPresetBridge } from "@/components/tools/tool-presets";
import { useTranslation } from "@/contexts/i18n-context";
import { useToolProcessor } from "@/hooks/use-tool-processor";
import { useFileStore } from "@/stores/file-store";

function formatKB(bytes: number): string {
  return `${(bytes / 1024).toFixed(1)} KB`;
}

export function GifWebpSettings() {
  const { t } = useTranslation();
  const { files } = useFileStore();
  const {
    processFiles,
    processAllFiles,
    processing,
    error,
    downloadUrl,
    progress,
    originalSize,
    processedSize,
  } = useToolProcessor("gif-webp");

  const [quality, setQuality] = useState(80);
  const [lossless, setLossless] = useState(false);
  const [resizePercent, setResizePercent] = useState(100);

  const presetSettings = useMemo(
    () => ({ quality, lossless, resizePercent }),
    [quality, lossless, resizePercent],
  );
  const applyPreset = useCallback((next: Record<string, unknown>) => {
    if (next.quality != null) setQuality(Number(next.quality));
    if (next.lossless != null) setLossless(Boolean(next.lossless));
    if (next.resizePercent != null) setResizePercent(Number(next.resizePercent));
  }, []);
  useToolPresetBridge("gif-webp", presetSettings, applyPreset);

  const handleProcess = () => {
    const settings = presetSettings;
    if (files.length > 1) {
      processAllFiles(files, settings);
    } else {
      processFiles(files, settings);
    }
  };

  const hasFile = files.length > 0;
  const canProcess = hasFile && !processing;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (canProcess) handleProcess();
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <p className="text-xs text-muted-foreground">
        {t.toolSettings["gif-webp"].convertsGifToWebpAnd}
      </p>

      {/* Lossless toggle */}
      <div>
        <span className="text-xs text-muted-foreground">
          {t.toolSettings["gif-webp"].compression}
        </span>
        <div className="flex gap-1 mt-1">
          <button
            type="button"
            onClick={() => setLossless(false)}
            className={`flex-1 text-xs py-1.5 rounded ${!lossless ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}
          >
            {t.toolSettings["gif-webp"].lossy}
          </button>
          <button
            type="button"
            onClick={() => setLossless(true)}
            className={`flex-1 text-xs py-1.5 rounded ${lossless ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}
          >
            {t.toolSettings["gif-webp"].lossless}
          </button>
        </div>
      </div>

      {/* Quality slider (hidden when lossless) */}
      {!lossless && (
        <div>
          <div className="flex justify-between items-center">
            <span className="text-xs text-muted-foreground">
              {t.toolSettings["gif-webp"].quality}
            </span>
            <span className="text-xs font-mono text-foreground">{quality}</span>
          </div>
          <input
            type="range"
            min={1}
            max={100}
            value={quality}
            onChange={(e) => setQuality(Number(e.target.value))}
            className="w-full mt-1"
          />
        </div>
      )}

      {/* Resize slider */}
      <div>
        <div className="flex justify-between items-center">
          <span className="text-xs text-muted-foreground">{t.toolSettings["gif-webp"].resize}</span>
          <span className="text-xs font-mono text-foreground">{resizePercent}%</span>
        </div>
        <input
          type="range"
          min={10}
          max={100}
          value={resizePercent}
          onChange={(e) => setResizePercent(Number(e.target.value))}
          className="w-full mt-1"
        />
      </div>

      {error && <p className="text-xs text-destructive-ink">{error}</p>}

      {processing ? (
        <ProgressCard
          active={processing}
          phase={progress.phase === "idle" ? "uploading" : progress.phase}
          label={t.toolSettings["gif-webp"].progressLabel}
          stage={progress.stage}
          percent={progress.percent}
          elapsed={progress.elapsed}
        />
      ) : (
        <button
          type="submit"
          data-testid="gif-webp-submit"
          disabled={!canProcess}
          className="w-full py-2.5 rounded-lg bg-primary text-primary-foreground font-medium disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
        >
          {files.length > 1
            ? t.toolSettings["gif-webp"].submitBatch.replace("{count}", String(files.length))
            : t.toolSettings["gif-webp"].submit}
        </button>
      )}

      {downloadUrl && (
        <>
          <ResultDownloadLink href={downloadUrl} testId="gif-webp-download" />
          {originalSize != null && processedSize != null && (
            <p className="text-xs text-muted-foreground text-center">
              {formatKB(originalSize)} &rarr; {formatKB(processedSize)}
            </p>
          )}
        </>
      )}
    </form>
  );
}
