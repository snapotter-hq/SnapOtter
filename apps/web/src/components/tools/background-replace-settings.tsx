import { useCallback, useMemo, useState } from "react";
import { ProgressCard } from "@/components/common/progress-card";
import { ResultDownloadLink, SOLID_CLASS_NAME } from "@/components/common/result-download-link";
import { useToolPresetBridge } from "@/components/tools/tool-presets";
import { useTranslation } from "@/contexts/i18n-context";
import { useToolProcessor } from "@/hooks/use-tool-processor";
import { format } from "@/lib/format";
import { useFileStore } from "@/stores/file-store";

type BgType = "color" | "gradient";
type OutputFormat = "png" | "webp";

export function BackgroundReplaceSettings() {
  const { t } = useTranslation();
  const { files } = useFileStore();
  const { processFiles, processAllFiles, processing, error, downloadUrl, progress } =
    useToolProcessor("background-replace");

  const [backgroundType, setBackgroundType] = useState<BgType>("color");
  const [color, setColor] = useState("#ffffff");
  const [gradientColor1, setGradientColor1] = useState("#ffffff");
  const [gradientColor2, setGradientColor2] = useState("#000000");
  const [gradientAngle, setGradientAngle] = useState(180);
  const [feather, setFeather] = useState(0);
  const [outputFormat, setOutputFormat] = useState<OutputFormat>("png");

  const ts = t.toolSettings["background-replace"];
  const hasFile = files.length > 0;
  const hasMultiple = files.length > 1;

  const presetSettings = useMemo<Record<string, unknown>>(
    () => ({
      backgroundType,
      color,
      ...(backgroundType === "gradient" && {
        gradientColor1,
        gradientColor2,
        gradientAngle,
      }),
      feather,
      format: outputFormat,
    }),
    [backgroundType, color, gradientColor1, gradientColor2, gradientAngle, feather, outputFormat],
  );
  const applyPreset = useCallback((next: Record<string, unknown>) => {
    if (next.backgroundType === "color" || next.backgroundType === "gradient") {
      setBackgroundType(next.backgroundType);
    }
    if (typeof next.color === "string") setColor(next.color);
    if (typeof next.gradientColor1 === "string") setGradientColor1(next.gradientColor1);
    if (typeof next.gradientColor2 === "string") setGradientColor2(next.gradientColor2);
    if (next.gradientAngle != null) setGradientAngle(Number(next.gradientAngle));
    if (next.feather != null) setFeather(Number(next.feather));
    if (next.format === "png" || next.format === "webp") setOutputFormat(next.format);
  }, []);
  useToolPresetBridge("background-replace", presetSettings, applyPreset);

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
      {/* Background Type Toggle */}
      <div>
        <span className="mb-1.5 block text-sm font-medium">{ts.backgroundType}</span>
        <div className="flex gap-1 rounded-md border border-border p-1">
          {(["color", "gradient"] as const).map((type) => (
            <button
              key={type}
              type="button"
              onClick={() => setBackgroundType(type)}
              className={`flex-1 rounded px-3 py-1.5 text-xs font-medium transition-colors ${
                backgroundType === type
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {type === "color" ? ts.color2 : ts.gradient}
            </button>
          ))}
        </div>
      </div>

      {/* Solid Color Picker */}
      {backgroundType === "color" && (
        <div>
          <label htmlFor="bg-replace-color" className="mb-1.5 block text-sm font-medium">
            {ts.color}
          </label>
          <div className="flex items-center gap-3">
            <input
              id="bg-replace-color"
              type="color"
              value={color}
              onChange={(e) => setColor(e.target.value)}
              className="h-10 w-14 cursor-pointer rounded-md border border-border"
            />
            <input
              type="text"
              value={color}
              onChange={(e) => {
                const v = e.target.value;
                if (/^#[0-9a-fA-F]{0,6}$/.test(v)) setColor(v);
              }}
              className="border-border bg-background w-28 rounded-md border px-3 py-2 font-mono text-sm"
              maxLength={7}
            />
          </div>
        </div>
      )}

      {/* Gradient Controls */}
      {backgroundType === "gradient" && (
        <>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="bg-replace-grad1"
                className="mb-1.5 block text-xs text-muted-foreground"
              >
                {ts.color1}
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="bg-replace-grad1"
                  type="color"
                  value={gradientColor1}
                  onChange={(e) => setGradientColor1(e.target.value)}
                  className="h-9 w-12 cursor-pointer rounded-md border border-border"
                />
                <input
                  type="text"
                  value={gradientColor1}
                  onChange={(e) => {
                    const v = e.target.value;
                    if (/^#[0-9a-fA-F]{0,6}$/.test(v)) setGradientColor1(v);
                  }}
                  className="border-border bg-background w-full rounded-md border px-2 py-1.5 font-mono text-xs"
                  maxLength={7}
                />
              </div>
            </div>
            <div>
              <label
                htmlFor="bg-replace-grad2"
                className="mb-1.5 block text-xs text-muted-foreground"
              >
                {ts.color22}
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="bg-replace-grad2"
                  type="color"
                  value={gradientColor2}
                  onChange={(e) => setGradientColor2(e.target.value)}
                  className="h-9 w-12 cursor-pointer rounded-md border border-border"
                />
                <input
                  type="text"
                  value={gradientColor2}
                  onChange={(e) => {
                    const v = e.target.value;
                    if (/^#[0-9a-fA-F]{0,6}$/.test(v)) setGradientColor2(v);
                  }}
                  className="border-border bg-background w-full rounded-md border px-2 py-1.5 font-mono text-xs"
                  maxLength={7}
                />
              </div>
            </div>
          </div>
          <div>
            <label
              htmlFor="bg-replace-angle"
              className="mb-1.5 block text-xs text-muted-foreground"
            >
              {format(ts.angleValue, { angle: gradientAngle })}
            </label>
            <input
              id="bg-replace-angle"
              type="range"
              min={0}
              max={360}
              value={gradientAngle}
              onChange={(e) => setGradientAngle(Number(e.target.value))}
              className="w-full"
            />
          </div>
        </>
      )}

      {/* Edge Feather */}
      <div>
        <label htmlFor="bg-replace-feather" className="mb-1.5 block text-sm font-medium">
          {format(ts.edgeFeatherValue, { feather })}
        </label>
        <input
          id="bg-replace-feather"
          type="range"
          min={0}
          max={20}
          value={feather}
          onChange={(e) => setFeather(Number(e.target.value))}
          className="w-full"
        />
      </div>

      {/* Output Format Toggle */}
      <div>
        <span className="mb-1.5 block text-sm font-medium">{ts.outputFormat}</span>
        <div className="flex gap-1 rounded-md border border-border p-1">
          {(["png", "webp"] as const).map((fmt) => (
            <button
              key={fmt}
              type="button"
              onClick={() => setOutputFormat(fmt)}
              className={`flex-1 rounded px-3 py-1.5 text-xs font-medium uppercase transition-colors ${
                outputFormat === fmt
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:text-foreground"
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
          toolId="background-replace"
          className={SOLID_CLASS_NAME}
        />
      )}
    </form>
  );
}
