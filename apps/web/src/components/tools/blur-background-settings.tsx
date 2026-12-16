import { useCallback, useMemo, useState } from "react";
import { ProgressCard } from "@/components/common/progress-card";
import { ResultDownloadLink, SOLID_CLASS_NAME } from "@/components/common/result-download-link";
import { useToolPresetBridge } from "@/components/tools/tool-presets";
import { useTranslation } from "@/contexts/i18n-context";
import { useToolProcessor } from "@/hooks/use-tool-processor";
import { format } from "@/lib/format";
import { useFileStore } from "@/stores/file-store";

type OutputFormat = "png" | "webp";

export function BlurBackgroundSettings() {
  const { t } = useTranslation();
  const { files } = useFileStore();
  const { processFiles, processAllFiles, processing, error, downloadUrl, progress } =
    useToolProcessor("blur-background");

  const [intensity, setIntensity] = useState(50);
  const [feather, setFeather] = useState(0);
  const [outputFormat, setOutputFormat] = useState<OutputFormat>("png");

  const ts = t.toolSettings["blur-background"];
  const hasFile = files.length > 0;
  const hasMultiple = files.length > 1;

  const presetSettings = useMemo(
    () => ({ intensity, feather, format: outputFormat }),
    [intensity, feather, outputFormat],
  );
  const applyPreset = useCallback((next: Record<string, unknown>) => {
    if (next.intensity != null) setIntensity(Number(next.intensity));
    if (next.feather != null) setFeather(Number(next.feather));
    if (next.format === "png" || next.format === "webp") setOutputFormat(next.format);
  }, []);
  useToolPresetBridge("blur-background", presetSettings, applyPreset);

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
    handleProcess();
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {/* Intensity */}
      <div>
        <label htmlFor="blur-bg-intensity" className="mb-1.5 block text-sm font-medium">
          {ts.intensity}: {intensity}%
        </label>
        <input
          id="blur-bg-intensity"
          data-testid="blur-bg-intensity"
          type="range"
          min={1}
          max={100}
          value={intensity}
          onChange={(e) => setIntensity(Number(e.target.value))}
          className="w-full"
        />
      </div>

      {/* Edge Feather */}
      <div>
        <div className="mb-1.5 flex items-center justify-between">
          <label htmlFor="blur-bg-feather" className="text-sm font-medium">
            {ts.edgeFeather}
          </label>
          <span className="text-xs font-mono text-muted-foreground tabular-nums">
            {feather === 0 ? ts.off : `${feather}px`}
          </span>
        </div>
        <input
          id="blur-bg-feather"
          data-testid="blur-bg-feather"
          type="range"
          min={0}
          max={20}
          value={feather}
          onChange={(e) => setFeather(Number(e.target.value))}
          className="w-full"
        />
        <p className="mt-0.5 text-xs text-muted-foreground">{ts.softensTheEdgeBetweenSubject}</p>
      </div>

      {/* Output Format */}
      <div>
        <p className="mb-1.5 text-sm font-medium">{ts.outputFormat}</p>
        <div className="grid grid-cols-2 gap-1.5">
          {(["png", "webp"] as const).map((fmt) => (
            <button
              key={fmt}
              type="button"
              data-testid={`blur-bg-format-${fmt}`}
              onClick={() => setOutputFormat(fmt)}
              className={`rounded-lg border py-2 px-2 text-xs font-medium uppercase transition-colors ${
                outputFormat === fmt
                  ? "border-primary bg-primary/10 text-primary-ink"
                  : "border-border text-muted-foreground hover:border-primary/50"
              }`}
            >
              {fmt}
            </button>
          ))}
        </div>
      </div>

      {/* Progress / Submit */}
      {processing && progress ? (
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
          data-testid="blur-bg-submit"
          disabled={!hasFile || processing}
          className="bg-primary text-primary-foreground hover:bg-primary/90 disabled:bg-muted w-full rounded-md px-4 py-2 text-sm font-medium disabled:cursor-not-allowed"
        >
          {hasMultiple ? format(ts.submitBatch, { count: files.length }) : ts.submit}
        </button>
      )}

      {/* Error */}
      {error && (
        <div className="text-destructive rounded-md bg-red-50 p-3 text-sm dark:bg-red-950">
          {error}
        </div>
      )}

      {/* Download */}
      {downloadUrl && (
        <ResultDownloadLink
          href={downloadUrl}
          testId="blur-bg-download"
          className={SOLID_CLASS_NAME}
        />
      )}
    </form>
  );
}
