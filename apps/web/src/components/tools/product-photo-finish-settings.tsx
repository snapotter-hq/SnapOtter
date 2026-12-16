import { useCallback, useMemo, useState } from "react";
import { ProgressCard } from "@/components/common/progress-card";
import { ResultDownloadLink, SOLID_CLASS_NAME } from "@/components/common/result-download-link";
import { useToolPresetBridge } from "@/components/tools/tool-presets";
import { useTranslation } from "@/contexts/i18n-context";
import { useToolProcessor } from "@/hooks/use-tool-processor";
import { format } from "@/lib/format";
import { useFileStore } from "@/stores/file-store";

const OUTPUT_FORMATS = ["png", "jpeg", "webp", "avif"] as const;
type OutputFormat = (typeof OUTPUT_FORMATS)[number];
type Backdrop = "keep" | "color";

export function ProductPhotoFinishSettings() {
  const { t } = useTranslation();
  const { files } = useFileStore();
  const { processFiles, processAllFiles, processing, error, downloadUrl, progress } =
    useToolProcessor("product-photo-finish");

  const [margin, setMargin] = useState(6);
  const [liftStrength, setLiftStrength] = useState(1);
  const [backdrop, setBackdrop] = useState<Backdrop>("keep");
  const [backgroundColor, setBackgroundColor] = useState("#ffffff");
  const [outputFormat, setOutputFormat] = useState<OutputFormat>("png");

  const ts = t.toolSettings["product-photo-finish"];
  const hasFile = files.length > 0;
  const hasMultiple = files.length > 1;

  const presetSettings = useMemo(
    () => ({
      margin,
      liftStrength,
      backdrop,
      outputFormat,
      ...(backdrop === "color" ? { backgroundColor } : {}),
    }),
    [margin, liftStrength, backdrop, backgroundColor, outputFormat],
  );
  const applyPreset = useCallback((next: Record<string, unknown>) => {
    if (next.margin != null) setMargin(Number(next.margin));
    if (next.liftStrength != null) setLiftStrength(Number(next.liftStrength));
    if (next.backdrop === "keep" || next.backdrop === "color") setBackdrop(next.backdrop);
    if (typeof next.backgroundColor === "string") setBackgroundColor(next.backgroundColor);
    if (OUTPUT_FORMATS.includes(next.outputFormat as OutputFormat)) {
      setOutputFormat(next.outputFormat as OutputFormat);
    }
  }, []);
  useToolPresetBridge("product-photo-finish", presetSettings, applyPreset);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (hasMultiple) {
      processAllFiles(files, presetSettings);
    } else {
      processFiles(files, presetSettings);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <p className="text-xs text-muted-foreground">{ts.finishDescription}</p>

      <div>
        <label htmlFor="ppf-margin" className="mb-1.5 block text-sm font-medium">
          {ts.margin}: {margin}%
        </label>
        <input
          id="ppf-margin"
          data-testid="ppf-margin"
          type="range"
          min={0}
          max={50}
          value={margin}
          onChange={(e) => setMargin(Number(e.target.value))}
          className="w-full"
        />
        <p className="mt-0.5 text-xs text-muted-foreground">{ts.marginHint}</p>
      </div>

      <div>
        <label htmlFor="ppf-lift" className="mb-1.5 block text-sm font-medium">
          {ts.liftStrength}: {liftStrength.toFixed(1)}x
        </label>
        <input
          id="ppf-lift"
          data-testid="ppf-lift"
          type="range"
          min={0}
          max={2}
          step={0.1}
          value={liftStrength}
          onChange={(e) => setLiftStrength(Number(e.target.value))}
          className="w-full"
        />
        <p className="mt-0.5 text-xs text-muted-foreground">{ts.liftStrengthHint}</p>
      </div>

      <div>
        <p className="mb-1.5 text-sm font-medium">{ts.backdrop}</p>
        <div className="grid grid-cols-2 gap-1.5">
          {(["keep", "color"] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              data-testid={`ppf-backdrop-${mode}`}
              onClick={() => setBackdrop(mode)}
              className={`rounded-lg border py-2 px-2 text-xs font-medium transition-colors ${
                backdrop === mode
                  ? "border-primary bg-primary/10 text-primary-ink"
                  : "border-border text-muted-foreground hover:border-primary/50"
              }`}
            >
              {mode === "keep" ? ts.keepBackdrop : ts.flatColor}
            </button>
          ))}
        </div>
        {backdrop === "color" && (
          <div className="mt-2">
            <label htmlFor="ppf-color" className="text-xs text-muted-foreground">
              {ts.backgroundColor}
            </label>
            <input
              id="ppf-color"
              data-testid="ppf-color"
              type="color"
              value={backgroundColor}
              onChange={(e) => setBackgroundColor(e.target.value)}
              className="mt-0.5 block h-[34px] w-12 cursor-pointer rounded border border-border bg-background"
            />
          </div>
        )}
      </div>

      <div>
        <p className="mb-1.5 text-sm font-medium">{ts.outputFormat}</p>
        <div className="grid grid-cols-4 gap-1.5">
          {OUTPUT_FORMATS.map((fmt) => (
            <button
              key={fmt}
              type="button"
              data-testid={`ppf-format-${fmt}`}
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
          data-testid="ppf-submit"
          disabled={!hasFile || processing}
          className="bg-primary text-primary-foreground hover:bg-primary/90 disabled:bg-muted w-full rounded-md px-4 py-2 text-sm font-medium disabled:cursor-not-allowed"
        >
          {hasMultiple ? format(ts.submitBatch, { count: files.length }) : ts.submit}
        </button>
      )}

      {error && (
        <div className="text-destructive rounded-md bg-red-50 p-3 text-sm dark:bg-red-950">
          {error}
        </div>
      )}

      {downloadUrl && (
        <ResultDownloadLink
          href={downloadUrl}
          testId="product-photo-finish-download"
          className={SOLID_CLASS_NAME}
        />
      )}
    </form>
  );
}
