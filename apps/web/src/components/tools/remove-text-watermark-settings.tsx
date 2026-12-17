import { Plus, Trash2 } from "lucide-react";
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
const DETECTORS = ["fast", "balanced", "best"] as const;
type Detector = (typeof DETECTORS)[number];
const LANGUAGES = ["auto", "en", "de", "fr", "es", "zh", "ja", "ko", "ar"] as const;
// Mirrors MAX_WATERMARK_REGIONS in the API.
const MAX_REGIONS = 8;
const MIN_SIDE = 0.01;

/** Fractions (0-1) of the image, the unit the API and saved presets use. */
interface Region {
  x: number;
  y: number;
  width: number;
  height: number;
}

type RegionField = keyof Region;
const REGION_FIELDS: ReadonlyArray<RegionField> = ["x", "y", "width", "height"];

const TEMPLATES = {
  bottomStrip: { x: 0, y: 0.85, width: 1, height: 0.15 },
  topStrip: { x: 0, y: 0, width: 1, height: 0.15 },
  centerBand: { x: 0, y: 0.4, width: 1, height: 0.2 },
  bottomRight: { x: 0.6, y: 0.85, width: 0.4, height: 0.15 },
} as const satisfies Record<string, Region>;

function clampFraction(value: number): number {
  return Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));
}

/** A saved region the API would accept: finite, inside the image, at least 1% on a side. */
function isRegion(value: unknown): value is Region {
  if (typeof value !== "object" || value === null) return false;
  const region = value as Region;
  if (!REGION_FIELDS.every((field) => Number.isFinite(region[field]))) return false;
  return (
    region.x >= 0 &&
    region.y >= 0 &&
    region.width >= MIN_SIDE &&
    region.height >= MIN_SIDE &&
    region.x + region.width <= 1 + 1e-6 &&
    region.y + region.height <= 1 + 1e-6
  );
}

function percent(value: unknown, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(100, Math.max(0, Math.round(n))) : fallback;
}

export function RemoveTextWatermarkSettings() {
  const { t } = useTranslation();
  const { files } = useFileStore();
  const { processFiles, processAllFiles, processing, error, downloadUrl, progress } =
    useToolProcessor("remove-text-watermark");

  const [regions, setRegions] = useState<Region[]>([]);
  const [detect, setDetect] = useState(false);
  const [sensitivity, setSensitivity] = useState(50);
  const [padding, setPadding] = useState(20);
  const [detector, setDetector] = useState<Detector>("fast");
  const [language, setLanguage] = useState<(typeof LANGUAGES)[number]>("en");
  const [outputFormat, setOutputFormat] = useState<OutputFormat>("png");

  const ts = t.toolSettings["remove-text-watermark"];
  const hasFile = files.length > 0;
  const hasMultiple = files.length > 1;
  const canSubmit = hasFile && (regions.length > 0 || detect);

  const presetSettings = useMemo(
    () => ({
      regions,
      detect,
      sensitivity,
      padding,
      detector,
      language,
      outputFormat,
    }),
    [regions, detect, sensitivity, padding, detector, language, outputFormat],
  );
  const applyPreset = useCallback((next: Record<string, unknown>) => {
    if (Array.isArray(next.regions)) {
      setRegions(next.regions.filter(isRegion).slice(0, MAX_REGIONS));
    }
    if (typeof next.detect === "boolean") setDetect(next.detect);
    if (next.sensitivity != null) setSensitivity((current) => percent(next.sensitivity, current));
    if (next.padding != null) setPadding((current) => percent(next.padding, current));
    if (DETECTORS.includes(next.detector as Detector)) setDetector(next.detector as Detector);
    if (LANGUAGES.includes(next.language as (typeof LANGUAGES)[number])) {
      setLanguage(next.language as (typeof LANGUAGES)[number]);
    }
    if (OUTPUT_FORMATS.includes(next.outputFormat as OutputFormat)) {
      setOutputFormat(next.outputFormat as OutputFormat);
    }
  }, []);
  useToolPresetBridge("remove-text-watermark", presetSettings, applyPreset);

  const addRegion = (region: Region) => {
    setRegions((current) => (current.length >= MAX_REGIONS ? current : [...current, region]));
  };
  const updateRegion = (index: number, field: RegionField, percent: number) => {
    setRegions((current) =>
      current.map((region, i) => {
        if (i !== index) return region;
        const next = { ...region, [field]: clampFraction(percent / 100) };
        // Keep the region inside the image and at least 1% on a side, so the
        // API never rejects an edit the form allowed.
        next.x = Math.min(next.x, 1 - MIN_SIDE);
        next.y = Math.min(next.y, 1 - MIN_SIDE);
        next.width = Math.min(Math.max(next.width, MIN_SIDE), 1 - next.x);
        next.height = Math.min(Math.max(next.height, MIN_SIDE), 1 - next.y);
        return next;
      }),
    );
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (hasMultiple) {
      processAllFiles(files, presetSettings);
    } else {
      processFiles(files, presetSettings);
    }
  };

  const fieldLabel: Record<RegionField, string> = {
    x: ts.regionX,
    y: ts.regionY,
    width: ts.regionWidth,
    height: ts.regionHeight,
  };
  const templateLabel: Record<keyof typeof TEMPLATES, string> = {
    bottomStrip: ts.templateBottomStrip,
    topStrip: ts.templateTopStrip,
    centerBand: ts.templateCenterBand,
    bottomRight: ts.templateBottomRight,
  };
  const detectorLabel: Record<Detector, string> = {
    fast: ts.detectorFast,
    balanced: ts.detectorBalanced,
    best: ts.detectorBest,
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <p className="text-xs text-muted-foreground">{ts.description}</p>

      <div>
        <p className="mb-1.5 text-sm font-medium">{ts.regions}</p>
        <p className="mb-2 text-xs text-muted-foreground">{ts.regionsHint}</p>
        <div className="mb-2 grid grid-cols-2 gap-1.5">
          {(Object.keys(TEMPLATES) as Array<keyof typeof TEMPLATES>).map((key) => (
            <button
              key={key}
              type="button"
              data-testid={`rtw-template-${key}`}
              disabled={regions.length >= MAX_REGIONS}
              onClick={() => addRegion({ ...TEMPLATES[key] })}
              className="rounded-lg border border-border px-2 py-2 text-xs font-medium text-muted-foreground transition-colors hover:border-primary/50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {templateLabel[key]}
            </button>
          ))}
        </div>
        <div className="space-y-2">
          {regions.map((region, index) => (
            <div
              // Regions have no identity beyond their position in the list.
              // biome-ignore lint/suspicious/noArrayIndexKey: rows are edited in place and removed by index
              key={index}
              data-testid={`rtw-region-${index}`}
              className="rounded-lg border border-border p-2"
            >
              <div className="mb-1.5 flex items-center justify-between">
                <span className="text-xs font-medium">
                  {format(ts.regionLabel, { n: index + 1 })}
                </span>
                <button
                  type="button"
                  data-testid={`rtw-region-remove-${index}`}
                  aria-label={ts.removeRegion}
                  onClick={() => setRegions((current) => current.filter((_, i) => i !== index))}
                  className="text-muted-foreground hover:text-foreground"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {REGION_FIELDS.map((field) => (
                  <label key={field} className="text-xs text-muted-foreground">
                    {fieldLabel[field]} (%)
                    <input
                      type="number"
                      min={0}
                      max={100}
                      step={1}
                      data-testid={`rtw-region-${index}-${field}`}
                      value={Math.round(region[field] * 100)}
                      onChange={(e) => updateRegion(index, field, Number(e.target.value))}
                      className="mt-0.5 block w-full rounded border border-border bg-background px-2 py-1 text-sm text-foreground"
                    />
                  </label>
                ))}
              </div>
            </div>
          ))}
        </div>
        <button
          type="button"
          data-testid="rtw-add-region"
          disabled={regions.length >= MAX_REGIONS}
          onClick={() => addRegion({ x: 0.7, y: 0.9, width: 0.3, height: 0.1 })}
          className="mt-2 flex items-center gap-1 text-xs font-medium text-primary-ink disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Plus className="h-3.5 w-3.5" />
          {ts.addRegion}
        </button>
      </div>

      <div>
        <label className="flex items-start gap-2 text-sm font-medium">
          <input
            type="checkbox"
            data-testid="rtw-detect"
            checked={detect}
            onChange={(e) => setDetect(e.target.checked)}
            className="mt-0.5"
          />
          <span>
            {ts.detect}
            <span className="mt-0.5 block text-xs font-normal text-muted-foreground">
              {ts.detectHint}
            </span>
          </span>
        </label>
      </div>

      {detect && (
        <>
          {detector === "fast" && (
            <div>
              <label htmlFor="rtw-sensitivity" className="mb-1.5 block text-sm font-medium">
                {ts.sensitivity}: {sensitivity}
              </label>
              <input
                id="rtw-sensitivity"
                data-testid="rtw-sensitivity"
                type="range"
                min={0}
                max={100}
                value={sensitivity}
                onChange={(e) => setSensitivity(Number(e.target.value))}
                className="w-full"
              />
              <p className="mt-0.5 text-xs text-muted-foreground">{ts.sensitivityHint}</p>
            </div>
          )}

          <div>
            <label htmlFor="rtw-padding" className="mb-1.5 block text-sm font-medium">
              {ts.padding}: {padding}%
            </label>
            <input
              id="rtw-padding"
              data-testid="rtw-padding"
              type="range"
              min={0}
              max={100}
              value={padding}
              onChange={(e) => setPadding(Number(e.target.value))}
              className="w-full"
            />
            <p className="mt-0.5 text-xs text-muted-foreground">{ts.paddingHint}</p>
          </div>

          <div>
            <p className="mb-1.5 text-sm font-medium">{ts.detector}</p>
            <div className="grid grid-cols-3 gap-1.5">
              {DETECTORS.map((mode) => (
                <button
                  key={mode}
                  type="button"
                  data-testid={`rtw-detector-${mode}`}
                  onClick={() => setDetector(mode)}
                  className={`rounded-lg border py-2 px-2 text-xs font-medium transition-colors ${
                    detector === mode
                      ? "border-primary bg-primary/10 text-primary-ink"
                      : "border-border text-muted-foreground hover:border-primary/50"
                  }`}
                >
                  {detectorLabel[mode]}
                </button>
              ))}
            </div>
            <p className="mt-0.5 text-xs text-muted-foreground">{ts.detectorHint}</p>
          </div>

          <div>
            <label htmlFor="rtw-language" className="mb-1.5 block text-sm font-medium">
              {ts.language}
            </label>
            <select
              id="rtw-language"
              data-testid="rtw-language"
              value={language}
              onChange={(e) => setLanguage(e.target.value as (typeof LANGUAGES)[number])}
              className="w-full rounded border border-border bg-background px-2 py-1.5 text-sm"
            >
              {LANGUAGES.map((code) => (
                <option key={code} value={code}>
                  {ts.languages[code]}
                </option>
              ))}
            </select>
          </div>
        </>
      )}

      <div>
        <p className="mb-1.5 text-sm font-medium">{ts.outputFormat}</p>
        <div className="grid grid-cols-4 gap-1.5">
          {OUTPUT_FORMATS.map((fmt) => (
            <button
              key={fmt}
              type="button"
              data-testid={`rtw-format-${fmt}`}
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

      {hasFile && !canSubmit && (
        <p className="text-xs text-muted-foreground">{ts.needsRegionOrDetect}</p>
      )}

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
          data-testid="rtw-submit"
          disabled={!canSubmit || processing}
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
          testId="remove-text-watermark-download"
          className={SOLID_CLASS_NAME}
        />
      )}
    </form>
  );
}
