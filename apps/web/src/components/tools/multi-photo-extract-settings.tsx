import { useCallback, useMemo, useState } from "react";
import { ProgressCard } from "@/components/common/progress-card";
import { ResultDownloadLink } from "@/components/common/result-download-link";
import { ToolSubmitButton } from "@/components/common/tool-submit-button";
import { useToolPresetBridge } from "@/components/tools/tool-presets";
import { useTranslation } from "@/contexts/i18n-context";
import { useToolProcessor } from "@/hooks/use-tool-processor";
import { format } from "@/lib/format";
import { useFileStore } from "@/stores/file-store";

type OutputFormat = "png" | "jpg" | "webp";

const FORMATS: OutputFormat[] = ["png", "jpg", "webp"];
const FORMAT_LABELS: Record<OutputFormat, string> = { png: "PNG", jpg: "JPG", webp: "WebP" };

interface NumberField {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
}

export function MultiPhotoExtractSettings() {
  const { t } = useTranslation();
  const { files } = useFileStore();
  const { processFiles, processAllFiles, processing, error, downloadUrl, progress } =
    useToolProcessor("multi-photo-extract");

  const [backgroundTolerance, setBackgroundTolerance] = useState(28);
  const [minArea, setMinArea] = useState(1);
  const [maxPhotos, setMaxPhotos] = useState(20);
  const [padding, setPadding] = useState(0);
  const [outputFormat, setOutputFormat] = useState<OutputFormat>("png");
  const [quality, setQuality] = useState(90);

  const labels = t.toolSettings["multi-photo-extract"];

  const fields: NumberField[] = [
    {
      id: "multi-photo-tolerance",
      label: labels.backgroundTolerance,
      value: backgroundTolerance,
      min: 1,
      max: 255,
      step: 1,
      onChange: setBackgroundTolerance,
    },
    {
      id: "multi-photo-min-area",
      label: labels.minArea,
      value: minArea,
      min: 0.1,
      max: 50,
      step: 0.1,
      onChange: setMinArea,
    },
    {
      id: "multi-photo-max",
      label: labels.maxPhotos,
      value: maxPhotos,
      min: 1,
      max: 50,
      step: 1,
      onChange: setMaxPhotos,
    },
    {
      id: "multi-photo-padding",
      label: labels.padding,
      value: padding,
      min: 0,
      max: 200,
      step: 1,
      onChange: setPadding,
    },
  ];

  const hasFile = files.length > 0;
  const canSubmit = hasFile && !processing;

  const presetSettings = useMemo(
    () => ({
      backgroundTolerance,
      minArea,
      maxPhotos,
      padding,
      outputFormat,
      ...(outputFormat === "png" ? {} : { quality }),
    }),
    [backgroundTolerance, minArea, maxPhotos, padding, outputFormat, quality],
  );
  const applyPreset = useCallback((next: Record<string, unknown>) => {
    if (next.backgroundTolerance != null) setBackgroundTolerance(Number(next.backgroundTolerance));
    if (next.minArea != null) setMinArea(Number(next.minArea));
    if (next.maxPhotos != null) setMaxPhotos(Number(next.maxPhotos));
    if (next.padding != null) setPadding(Number(next.padding));
    if (
      next.outputFormat === "png" ||
      next.outputFormat === "jpg" ||
      next.outputFormat === "webp"
    ) {
      setOutputFormat(next.outputFormat);
    }
    if (next.quality != null) setQuality(Number(next.quality));
  }, []);
  useToolPresetBridge("multi-photo-extract", presetSettings, applyPreset);

  const handleSubmit = (event: React.SyntheticEvent) => {
    event.preventDefault();
    if (!canSubmit) return;
    const settings = presetSettings;
    if (files.length > 1) processAllFiles(files, settings);
    else processFiles(files, settings);
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div>
        <p className="text-xs text-muted-foreground">{labels.outputFormat}</p>
        <div className="flex flex-wrap gap-1 mt-1">
          {FORMATS.map((option) => (
            <button
              key={option}
              type="button"
              onClick={() => setOutputFormat(option)}
              aria-pressed={outputFormat === option}
              className={`px-2 py-1.5 rounded text-xs transition-colors ${
                outputFormat === option
                  ? "bg-primary text-primary-foreground"
                  : "bg-muted text-muted-foreground hover:bg-primary/20 hover:text-foreground"
              }`}
            >
              {FORMAT_LABELS[option]}
            </button>
          ))}
        </div>
      </div>

      {outputFormat !== "png" && (
        <div>
          <label
            htmlFor="multi-photo-quality"
            className="flex items-center justify-between text-xs text-muted-foreground"
          >
            <span>{labels.quality}</span>
            <span className="tabular-nums text-foreground">{quality}</span>
          </label>
          <input
            id="multi-photo-quality"
            type="range"
            min={1}
            max={100}
            step={1}
            value={quality}
            onChange={(event) => setQuality(Number(event.target.value))}
            className="mt-1 w-full accent-primary"
          />
        </div>
      )}

      <div className="grid grid-cols-2 gap-2">
        {fields.map((field) => (
          <div key={field.id}>
            <label htmlFor={field.id} className="text-xs text-muted-foreground">
              {field.label}
            </label>
            <input
              id={field.id}
              type="number"
              min={field.min}
              max={field.max}
              step={field.step}
              value={field.value}
              onChange={(event) => field.onChange(Number(event.target.value))}
              className="mt-1 w-full px-2 py-1.5 rounded border border-border bg-background text-xs text-foreground tabular-nums"
            />
          </div>
        ))}
      </div>

      <p className="text-[11px] leading-snug text-muted-foreground/80">
        {labels.backgroundToleranceHint}
      </p>
      <p className="text-[11px] leading-snug text-muted-foreground/80">{labels.hint}</p>

      {error && <p className="text-xs text-destructive-ink">{error}</p>}

      {processing ? (
        <ProgressCard
          active={processing}
          phase={progress.phase === "idle" ? "uploading" : progress.phase}
          label={labels.extracting}
          stage={progress.stage}
          percent={progress.percent}
          elapsed={progress.elapsed}
        />
      ) : (
        <ToolSubmitButton
          disabled={!canSubmit}
          processing={processing}
          testId="multi-photo-extract-submit"
        >
          {files.length > 1 ? format(labels.extractBatch, { count: files.length }) : labels.extract}
        </ToolSubmitButton>
      )}

      {downloadUrl && (
        <ResultDownloadLink href={downloadUrl} testId="multi-photo-extract-download" />
      )}
    </form>
  );
}
