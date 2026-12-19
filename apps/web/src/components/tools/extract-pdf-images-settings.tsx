import { MAX_RESIZE_OUTPUT_DIMENSION } from "@snapotter/shared";
import { useCallback, useMemo, useState } from "react";
import { ProgressCard } from "@/components/common/progress-card";
import { useToolPresetBridge } from "@/components/tools/tool-presets";
import { useTranslation } from "@/contexts/i18n-context";
import { useToolProcessor } from "@/hooks/use-tool-processor";
import { format, plural } from "@/lib/format";
import { useFileStore } from "@/stores/file-store";

type ImageFormat = "original" | "png" | "jpg";

function resultCount(payload: Record<string, unknown> | null, key: string): number {
  const value = payload?.[key];
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

export function ExtractPdfImagesSettings() {
  const { t, locale } = useTranslation();
  const s = t.toolSettings["extract-pdf-images"];
  const { files } = useFileStore();
  const { processFiles, processAllFiles, processing, error, progress, downloadUrl, resultPayload } =
    useToolProcessor("extract-pdf-images");

  const [pages, setPages] = useState("all");
  const [minSize, setMinSize] = useState(0);
  const [imageFormat, setImageFormat] = useState<ImageFormat>("original");

  const presetSettings = useMemo(
    () => ({ pages: pages.trim() || "all", minSize, format: imageFormat }),
    [pages, minSize, imageFormat],
  );
  const applyPreset = useCallback((next: Record<string, unknown>) => {
    if (typeof next.pages === "string") setPages(next.pages);
    if (next.minSize != null) setMinSize(Number(next.minSize));
    if (typeof next.format === "string") setImageFormat(next.format as ImageFormat);
  }, []);
  useToolPresetBridge("extract-pdf-images", presetSettings, applyPreset);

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

  // The payload describes the last run; only trust it while its download link
  // is still on screen, so a file swap cannot leave these counts behind.
  const count = downloadUrl ? resultCount(resultPayload, "count") : 0;
  const skippedSmall = downloadUrl ? resultCount(resultPayload, "skippedSmall") : 0;
  const skippedLarge = downloadUrl ? resultCount(resultPayload, "skippedLarge") : 0;

  return (
    <div className="space-y-4">
      <div>
        <label htmlFor="epi-pages" className="text-xs text-muted-foreground">
          {s.pages}
        </label>
        <input
          id="epi-pages"
          type="text"
          value={pages}
          onChange={(e) => setPages(e.target.value)}
          placeholder={s.allPages}
          className="w-full mt-0.5 px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground placeholder:text-muted-foreground"
        />
        <p className="text-xs text-muted-foreground mt-1">{s.pagesHint}</p>
      </div>

      <div>
        <label htmlFor="epi-min-size" className="text-xs text-muted-foreground">
          {s.minSize}
        </label>
        <input
          id="epi-min-size"
          type="number"
          min={0}
          max={MAX_RESIZE_OUTPUT_DIMENSION}
          step={1}
          value={minSize}
          onChange={(e) =>
            setMinSize(
              Math.max(0, Math.min(MAX_RESIZE_OUTPUT_DIMENSION, Number(e.target.value) || 0)),
            )
          }
          className="w-full mt-0.5 px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground"
        />
        <p className="text-xs text-muted-foreground mt-1">{s.minSizeHint}</p>
      </div>

      <div>
        <label htmlFor="epi-format" className="text-xs text-muted-foreground">
          {s.outputFormat}
        </label>
        <select
          id="epi-format"
          value={imageFormat}
          onChange={(e) => setImageFormat(e.target.value as ImageFormat)}
          className="w-full mt-0.5 px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground"
        >
          <option value="original">{s.formatOriginal}</option>
          <option value="png">{s.formatPng}</option>
          <option value="jpg">{s.formatJpg}</option>
        </select>
        <p className="text-xs text-muted-foreground mt-1">{s.formatHint}</p>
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
          data-testid="extract-pdf-images-submit"
          onClick={handleProcess}
          disabled={!hasFile || processing}
          className="w-full py-2.5 rounded-lg bg-primary text-primary-foreground font-medium disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {hasMultiple ? format(s.submitBatch, { count: files.length }) : s.submit}
        </button>
      )}

      {downloadUrl && count > 0 && (
        <div className="rounded-lg bg-muted p-3 space-y-1">
          <p className="text-sm font-medium text-foreground">
            {format(plural(count, s.resultCount, locale), { count })}
          </p>
          {skippedSmall > 0 && (
            <p className="text-xs text-muted-foreground">
              {format(plural(skippedSmall, s.skippedSmall, locale), { count: skippedSmall })}
            </p>
          )}
          {skippedLarge > 0 && (
            <p className="text-xs text-muted-foreground">
              {format(plural(skippedLarge, s.skippedLarge, locale), { count: skippedLarge })}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
