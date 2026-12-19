import { useCallback, useMemo, useState } from "react";
import { ProgressCard } from "@/components/common/progress-card";
import { ResultDownloadLink } from "@/components/common/result-download-link";
import { ToolSubmitButton } from "@/components/common/tool-submit-button";
import { useToolPresetBridge } from "@/components/tools/tool-presets";
import { useTranslation } from "@/contexts/i18n-context";
import { useToolProcessor } from "@/hooks/use-tool-processor";
import { format } from "@/lib/format";
import { useFileStore } from "@/stores/file-store";

const MODES = ["color", "grayscale", "black-white"] as const;
type ScanMode = (typeof MODES)[number];

interface Corner {
  x: number;
  y: number;
}

// Percent of the frame, in top-left, top-right, bottom-right, bottom-left order.
const DEFAULT_CORNERS: [Corner, Corner, Corner, Corner] = [
  { x: 2, y: 2 },
  { x: 98, y: 2 },
  { x: 98, y: 98 },
  { x: 2, y: 98 },
];

const CORNER_KEYS = ["topLeft", "topRight", "bottomRight", "bottomLeft"] as const;

export function DocumentScannerSettings() {
  const { t } = useTranslation();
  const { files } = useFileStore();
  const { processFiles, processAllFiles, processing, error, downloadUrl, progress } =
    useToolProcessor("document-scanner");

  const [mode, setMode] = useState<ScanMode>("color");
  const [autoDetect, setAutoDetect] = useState(true);
  const [corners, setCorners] = useState<[Corner, Corner, Corner, Corner]>(DEFAULT_CORNERS);

  const labels = t.toolSettings["document-scanner"];

  const updateCorner = (index: number, axis: "x" | "y", value: number) => {
    setCorners((current) => {
      const next = current.map((corner) => ({ ...corner })) as [Corner, Corner, Corner, Corner];
      next[index][axis] = value;
      return next;
    });
  };

  const hasFile = files.length > 0;
  const canSubmit = hasFile && !processing;

  const presetSettings = useMemo<Record<string, unknown>>(() => {
    const settings: Record<string, unknown> = { mode };
    if (!autoDetect) settings.corners = corners;
    return settings;
  }, [mode, autoDetect, corners]);
  const applyPreset = useCallback((next: Record<string, unknown>) => {
    if (next.mode === "color" || next.mode === "grayscale" || next.mode === "black-white") {
      setMode(next.mode);
    }
    if (Array.isArray(next.corners) && next.corners.length === 4) {
      setAutoDetect(false);
      setCorners(next.corners as [Corner, Corner, Corner, Corner]);
    } else if (next.mode != null) {
      setAutoDetect(true);
    }
  }, []);
  useToolPresetBridge("document-scanner", presetSettings, applyPreset);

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
        <p className="text-xs text-muted-foreground">{labels.mode}</p>
        <div className="flex flex-wrap gap-1 mt-1">
          {MODES.map((option) => (
            <button
              key={option}
              type="button"
              onClick={() => setMode(option)}
              aria-pressed={mode === option}
              className={`px-2 py-1.5 rounded text-xs transition-colors ${
                mode === option
                  ? "bg-primary text-primary-foreground"
                  : "bg-muted text-muted-foreground hover:bg-primary/20 hover:text-foreground"
              }`}
            >
              {option === "color"
                ? labels.color
                : option === "grayscale"
                  ? labels.grayscale
                  : labels.blackWhite}
            </button>
          ))}
        </div>
      </div>

      <div>
        <label className="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer select-none">
          <input
            type="checkbox"
            checked={autoDetect}
            onChange={(event) => setAutoDetect(event.target.checked)}
            className="accent-primary h-3.5 w-3.5"
          />
          {labels.autoDetect}
        </label>
        <p className="mt-1 text-[11px] leading-snug text-muted-foreground/80">
          {labels.autoDetectHint}
        </p>
      </div>

      {!autoDetect && (
        <div>
          <p className="text-xs text-muted-foreground">{labels.corners}</p>
          <div className="grid grid-cols-2 gap-2 mt-1">
            {corners.map((corner, index) => (
              <div key={CORNER_KEYS[index]} className="rounded border border-border p-2">
                <p className="text-[10px] font-medium text-muted-foreground">
                  {labels[CORNER_KEYS[index]]}
                </p>
                <div className="flex items-center gap-1 mt-1">
                  <label
                    htmlFor={`scan-corner-${index}-x`}
                    className="text-[10px] text-muted-foreground"
                  >
                    {labels.x}
                  </label>
                  <input
                    id={`scan-corner-${index}-x`}
                    type="number"
                    min={0}
                    max={100}
                    step={0.1}
                    value={corner.x}
                    onChange={(event) => updateCorner(index, "x", Number(event.target.value))}
                    className="w-full px-1.5 py-1 rounded border border-border bg-background text-xs text-foreground tabular-nums"
                  />
                  <label
                    htmlFor={`scan-corner-${index}-y`}
                    className="text-[10px] text-muted-foreground"
                  >
                    {labels.y}
                  </label>
                  <input
                    id={`scan-corner-${index}-y`}
                    type="number"
                    min={0}
                    max={100}
                    step={0.1}
                    value={corner.y}
                    onChange={(event) => updateCorner(index, "y", Number(event.target.value))}
                    className="w-full px-1.5 py-1 rounded border border-border bg-background text-xs text-foreground tabular-nums"
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {error && <p className="text-xs text-destructive-ink">{error}</p>}

      {processing ? (
        <ProgressCard
          active={processing}
          phase={progress.phase === "idle" ? "uploading" : progress.phase}
          label={labels.scanning}
          stage={progress.stage}
          percent={progress.percent}
          elapsed={progress.elapsed}
        />
      ) : (
        <ToolSubmitButton
          disabled={!canSubmit}
          processing={processing}
          testId="document-scanner-submit"
        >
          {files.length > 1 ? format(labels.scanBatch, { count: files.length }) : labels.scan}
        </ToolSubmitButton>
      )}

      {downloadUrl && <ResultDownloadLink href={downloadUrl} testId="document-scanner-download" />}
    </form>
  );
}
