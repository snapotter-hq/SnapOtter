import { useCallback, useEffect, useMemo, useState } from "react";
import { ProgressCard } from "@/components/common/progress-card";
import { ResultDownloadLink } from "@/components/common/result-download-link";
import { useToolPresetBridge } from "@/components/tools/tool-presets";
import { useTranslation } from "@/contexts/i18n-context";
import { useToolProcessor } from "@/hooks/use-tool-processor";
import { format } from "@/lib/format";
import { useFileStore } from "@/stores/file-store";

type Tier = "fast" | "balanced" | "high";

const TIERS: Tier[] = ["fast", "balanced", "high"];

const EXTEND_PRESETS = [
  { label: "16:9", aspect: 16 / 9 },
  { label: "1:1", aspect: 1 },
  { label: "4:3", aspect: 4 / 3 },
  { label: "3:2", aspect: 3 / 2 },
  { label: "9:16", aspect: 9 / 16 },
  { label: "4:5", aspect: 4 / 5 },
];

export function AiCanvasExpandSettings() {
  const { t } = useTranslation();
  const { files } = useFileStore();
  const { processFiles, processAllFiles, processing, error, downloadUrl, progress } =
    useToolProcessor("ai-canvas-expand");
  const tierLabels: Record<Tier, string> = {
    fast: t.toolSettings["ai-canvas-expand"].fast,
    balanced: t.toolSettings["ai-canvas-expand"].balanced,
    high: t.toolSettings["ai-canvas-expand"].highQuality,
  };
  const tierDescs: Record<Tier, string> = {
    fast: t.toolSettings["ai-canvas-expand"].fastDesc,
    balanced: t.toolSettings["ai-canvas-expand"].balancedDesc,
    high: t.toolSettings["ai-canvas-expand"].highQualityDesc,
  };

  const [extendTop, setExtendTop] = useState(0);
  const [extendRight, setExtendRight] = useState(0);
  const [extendBottom, setExtendBottom] = useState(0);
  const [extendLeft, setExtendLeft] = useState(0);
  const [tier, setTier] = useState<Tier>("balanced");
  const [imgDimensions, setImgDimensions] = useState<{ width: number; height: number } | null>(
    null,
  );

  const firstFile = files[0];
  useEffect(() => {
    if (!firstFile) {
      setImgDimensions(null);
      return;
    }
    const url = URL.createObjectURL(firstFile);
    const img = new Image();
    img.onload = () => setImgDimensions({ width: img.naturalWidth, height: img.naturalHeight });
    img.src = url;
    return () => URL.revokeObjectURL(url);
  }, [firstFile]);

  const handleExtendPreset = useCallback(
    (targetAspect: number) => {
      if (!imgDimensions) return;
      const { width: w, height: h } = imgDimensions;
      const currentAspect = w / h;
      let top = 0;
      let right = 0;
      let bottom = 0;
      let left = 0;
      if (targetAspect > currentAspect) {
        const newWidth = Math.round(h * targetAspect);
        const extra = newWidth - w;
        left = Math.round(extra / 2);
        right = extra - left;
      } else {
        const newHeight = Math.round(w / targetAspect);
        const extra = newHeight - h;
        top = Math.round(extra / 2);
        bottom = extra - top;
      }
      setExtendTop(top);
      setExtendRight(right);
      setExtendBottom(bottom);
      setExtendLeft(left);
    },
    [imgDimensions],
  );

  const hasFile = files.length > 0;
  const hasExtension = extendTop > 0 || extendRight > 0 || extendBottom > 0 || extendLeft > 0;

  const presetSettings = useMemo(
    () => ({ extendTop, extendRight, extendBottom, extendLeft, tier }),
    [extendTop, extendRight, extendBottom, extendLeft, tier],
  );
  const applyPreset = useCallback((next: Record<string, unknown>) => {
    if (next.extendTop != null) setExtendTop(Number(next.extendTop));
    if (next.extendRight != null) setExtendRight(Number(next.extendRight));
    if (next.extendBottom != null) setExtendBottom(Number(next.extendBottom));
    if (next.extendLeft != null) setExtendLeft(Number(next.extendLeft));
    if (next.tier === "fast" || next.tier === "balanced" || next.tier === "high") {
      setTier(next.tier);
    }
  }, []);
  useToolPresetBridge("ai-canvas-expand", presetSettings, applyPreset);

  const handleProcess = () => {
    const settings = presetSettings;
    if (files.length > 1) {
      processAllFiles(files, settings);
    } else {
      processFiles(files, settings);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (hasFile && hasExtension && !processing) handleProcess();
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {/* Quality tier */}
      <div>
        <p className="text-xs text-muted-foreground mb-1">
          {t.toolSettings["ai-canvas-expand"].quality}
        </p>
        <div className="grid grid-cols-3 gap-1">
          {TIERS.map((tierId) => (
            <button
              key={tierId}
              type="button"
              data-testid={`tier-${tierId}`}
              onClick={() => setTier(tierId)}
              className={`text-xs py-2 rounded transition-colors ${
                tier === tierId
                  ? "bg-primary text-primary-foreground"
                  : "bg-muted text-muted-foreground hover:bg-muted/80"
              }`}
            >
              {tierLabels[tierId]}
            </button>
          ))}
        </div>
        <p className="text-[10px] text-muted-foreground mt-1">{tierDescs[tier]}</p>
      </div>

      {/* Aspect ratio presets */}
      <div>
        <p className="text-xs text-muted-foreground mb-1">
          {t.toolSettings["ai-canvas-expand"].extendToAspectRatio}
        </p>
        <div className="flex flex-wrap gap-1">
          {EXTEND_PRESETS.map(({ label, aspect }) => (
            <button
              key={label}
              type="button"
              onClick={() => handleExtendPreset(aspect)}
              className="px-2 py-1.5 rounded text-xs bg-muted text-muted-foreground hover:bg-primary/20 hover:text-foreground transition-colors"
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Per-side extension */}
      <div>
        <p className="text-xs text-muted-foreground mb-1">
          {t.toolSettings["ai-canvas-expand"].extendByPixels}
        </p>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label htmlFor="cac-top" className="text-[10px] text-muted-foreground">
              {t.toolSettings["ai-canvas-expand"].top}
            </label>
            <input
              id="cac-top"
              type="number"
              value={extendTop}
              onChange={(e) => setExtendTop(Math.max(0, Number(e.target.value)))}
              min={0}
              className="w-full mt-0.5 px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground tabular-nums"
            />
          </div>
          <div>
            <label htmlFor="cac-right" className="text-[10px] text-muted-foreground">
              {t.toolSettings["ai-canvas-expand"].right}
            </label>
            <input
              id="cac-right"
              type="number"
              value={extendRight}
              onChange={(e) => setExtendRight(Math.max(0, Number(e.target.value)))}
              min={0}
              className="w-full mt-0.5 px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground tabular-nums"
            />
          </div>
          <div>
            <label htmlFor="cac-bottom" className="text-[10px] text-muted-foreground">
              {t.toolSettings["ai-canvas-expand"].bottom}
            </label>
            <input
              id="cac-bottom"
              type="number"
              value={extendBottom}
              onChange={(e) => setExtendBottom(Math.max(0, Number(e.target.value)))}
              min={0}
              className="w-full mt-0.5 px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground tabular-nums"
            />
          </div>
          <div>
            <label htmlFor="cac-left" className="text-[10px] text-muted-foreground">
              {t.toolSettings["ai-canvas-expand"].left}
            </label>
            <input
              id="cac-left"
              type="number"
              value={extendLeft}
              onChange={(e) => setExtendLeft(Math.max(0, Number(e.target.value)))}
              min={0}
              className="w-full mt-0.5 px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground tabular-nums"
            />
          </div>
        </div>
      </div>

      {/* Output size display */}
      {imgDimensions &&
        (extendTop > 0 || extendRight > 0 || extendBottom > 0 || extendLeft > 0) && (
          <p className="text-xs text-muted-foreground">
            {format(t.toolSettings["ai-canvas-expand"].newSize, {
              width: imgDimensions.width + extendLeft + extendRight,
              height: imgDimensions.height + extendTop + extendBottom,
            })}
          </p>
        )}

      {error && <p className="text-xs text-destructive-ink">{error}</p>}

      {processing ? (
        <ProgressCard
          active={processing}
          phase={progress.phase === "idle" ? "uploading" : progress.phase}
          label={t.toolSettings["ai-canvas-expand"].progressLabel}
          stage={progress.stage}
          percent={progress.percent}
          elapsed={progress.elapsed}
        />
      ) : (
        <button
          type="submit"
          data-testid="ai-canvas-expand-submit"
          disabled={!hasFile || !hasExtension || processing}
          className="w-full py-2.5 rounded-lg bg-primary text-primary-foreground font-medium disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
        >
          {files.length > 1
            ? format(t.toolSettings["ai-canvas-expand"].submitBatch, { count: files.length })
            : t.toolSettings["ai-canvas-expand"].submit}
        </button>
      )}

      {downloadUrl && <ResultDownloadLink href={downloadUrl} testId="ai-canvas-expand-download" />}
    </form>
  );
}
