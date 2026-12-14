import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ProgressCard } from "@/components/common/progress-card";
import { ResultDownloadLink } from "@/components/common/result-download-link";
import { useToolPresetBridge } from "@/components/tools/tool-presets";
import { useTranslation } from "@/contexts/i18n-context";
import { useToolProcessor } from "@/hooks/use-tool-processor";
import { useFileStore } from "@/stores/file-store";

const PREVIEW_D = 200; // circle diameter in the inline preview, px

export function CircleCropSettings() {
  const { t } = useTranslation();
  const { files } = useFileStore();
  const entry = useFileStore((s) => s.entries[s.selectedIndex]);
  const blobUrl = entry?.blobUrl;
  const { processFiles, processAllFiles, processing, error, downloadUrl, progress } =
    useToolProcessor("circle-crop");

  const [dims, setDims] = useState<{ w: number; h: number } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [offsetX, setOffsetX] = useState(0.5);
  const [offsetY, setOffsetY] = useState(0.5);
  const [borderWidth, setBorderWidth] = useState(0);
  const [borderColor, setBorderColor] = useState("#ffffff");
  const [bgMode, setBgMode] = useState<"transparent" | "color">("transparent");
  const [bgColor, setBgColor] = useState("#ffffff");
  const [outputSize, setOutputSize] = useState("");

  // Natural image dimensions, for accurate framing math.
  useEffect(() => {
    if (!blobUrl) {
      setDims(null);
      return;
    }
    const img = new Image();
    img.onload = () => setDims({ w: img.naturalWidth, h: img.naturalHeight });
    img.src = blobUrl;
  }, [blobUrl]);

  // Preview geometry (mirrors the backend region math).
  const W = dims?.w ?? 1;
  const H = dims?.h ?? 1;
  const d = Math.max(1, Math.min(W, H) / zoom);
  const scale = PREVIEW_D / d;
  const left = (W - d) * offsetX;
  const top = (H - d) * offsetY;
  const bwPx = borderWidth * scale;

  // Drag-to-pan the circle.
  const drag = useRef<{ px: number; py: number; ox: number; oy: number } | null>(null);
  const onPointerDown = (e: React.PointerEvent) => {
    if (!dims) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { px: e.clientX, py: e.clientY, ox: offsetX, oy: offsetY };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!drag.current || !dims) return;
    const dx = e.clientX - drag.current.px;
    const dy = e.clientY - drag.current.py;
    const rangeX = W - d;
    const rangeY = H - d;
    if (rangeX > 0) {
      const nl = Math.min(Math.max(drag.current.ox * rangeX - dx / scale, 0), rangeX);
      setOffsetX(nl / rangeX);
    }
    if (rangeY > 0) {
      const nt = Math.min(Math.max(drag.current.oy * rangeY - dy / scale, 0), rangeY);
      setOffsetY(nt / rangeY);
    }
  };
  const onPointerUp = () => {
    drag.current = null;
  };

  const presetSettings = useMemo(() => {
    const settings: Record<string, unknown> = {
      zoom,
      offsetX,
      offsetY,
      borderWidth,
      borderColor,
      background: bgMode === "transparent" ? "transparent" : bgColor,
    };
    const sz = Number.parseInt(outputSize, 10);
    if (!Number.isNaN(sz) && sz >= 16) settings.outputSize = sz;
    return settings;
  }, [zoom, offsetX, offsetY, borderWidth, borderColor, bgMode, bgColor, outputSize]);

  const applyPreset = useCallback((next: Record<string, unknown>) => {
    if (next.zoom != null) setZoom(Number(next.zoom));
    if (next.offsetX != null) setOffsetX(Number(next.offsetX));
    if (next.offsetY != null) setOffsetY(Number(next.offsetY));
    if (next.borderWidth != null) setBorderWidth(Number(next.borderWidth));
    if (typeof next.borderColor === "string") setBorderColor(next.borderColor);
    if (next.background === "transparent") {
      setBgMode("transparent");
    } else if (typeof next.background === "string") {
      setBgMode("color");
      setBgColor(next.background);
    }
    if (next.outputSize != null) setOutputSize(String(next.outputSize));
  }, []);

  useToolPresetBridge("circle-crop", presetSettings, applyPreset);

  const handleProcess = () => {
    const settings = presetSettings;
    if (files.length > 1) processAllFiles(files, settings);
    else processFiles(files, settings);
  };

  const hasFile = files.length > 0;

  return (
    <div className="space-y-4">
      {/* Live framing preview */}
      {hasFile && blobUrl && (
        <div className="flex justify-center">
          <div
            className="relative rounded-full"
            style={{
              width: PREVIEW_D + bwPx * 2,
              height: PREVIEW_D + bwPx * 2,
              padding: bwPx,
              background: bwPx > 0 ? borderColor : "transparent",
            }}
          >
            <div
              className="relative overflow-hidden rounded-full touch-none cursor-grab active:cursor-grabbing"
              style={{
                width: PREVIEW_D,
                height: PREVIEW_D,
                background: bgMode === "color" ? bgColor : "transparent",
              }}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerUp}
            >
              {/* checkerboard hint for transparency */}
              {bgMode === "transparent" && (
                <div
                  className="absolute inset-0"
                  style={{
                    backgroundImage:
                      "linear-gradient(45deg,#0001 25%,transparent 25%),linear-gradient(-45deg,#0001 25%,transparent 25%),linear-gradient(45deg,transparent 75%,#0001 75%),linear-gradient(-45deg,transparent 75%,#0001 75%)",
                    backgroundSize: "16px 16px",
                    backgroundPosition: "0 0,0 8px,8px -8px,-8px 0",
                  }}
                />
              )}
              <img
                src={blobUrl}
                alt=""
                draggable={false}
                className="absolute max-w-none select-none"
                style={{
                  width: W * scale,
                  height: H * scale,
                  left: -left * scale,
                  top: -top * scale,
                }}
              />
            </div>
          </div>
        </div>
      )}
      {hasFile && (
        <p className="text-center text-[10px] text-muted-foreground">
          {t.toolSettings["circle-crop"].dragThePreviewToReposition}
        </p>
      )}

      {/* Zoom */}
      <div>
        <div className="flex justify-between items-center">
          <span className="text-xs text-muted-foreground">
            {t.toolSettings["circle-crop"].zoom}
          </span>
          <span className="text-xs font-mono text-foreground">{zoom.toFixed(1)}x</span>
        </div>
        <input
          type="range"
          min={1}
          max={5}
          step={0.1}
          value={zoom}
          onChange={(e) => setZoom(Number(e.target.value))}
          className="w-full mt-1"
        />
      </div>

      {/* Border */}
      <div>
        <div className="flex justify-between items-center">
          <span className="text-xs text-muted-foreground">
            {t.toolSettings["circle-crop"].border}
          </span>
          <span className="text-xs font-mono text-foreground">{borderWidth}px</span>
        </div>
        <div className="flex items-center gap-2 mt-1">
          <input
            type="range"
            min={0}
            max={100}
            value={borderWidth}
            onChange={(e) => setBorderWidth(Number(e.target.value))}
            className="flex-1 min-w-0"
          />
          <input
            type="color"
            value={borderColor}
            onChange={(e) => setBorderColor(e.target.value)}
            aria-label={t.toolSettings["circle-crop"].borderColor}
            className="h-7 w-9 shrink-0 rounded border border-border bg-background"
          />
        </div>
      </div>

      {/* Background */}
      <div>
        <span className="text-xs text-muted-foreground">
          {t.toolSettings["circle-crop"].background}
        </span>
        <div className="flex items-center gap-2 mt-1">
          <div className="flex flex-1 gap-1">
            <button
              type="button"
              onClick={() => setBgMode("transparent")}
              className={`flex-1 text-xs py-1.5 rounded ${bgMode === "transparent" ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}
            >
              {t.toolSettings["circle-crop"].transparent}
            </button>
            <button
              type="button"
              onClick={() => setBgMode("color")}
              className={`flex-1 text-xs py-1.5 rounded ${bgMode === "color" ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}
            >
              {t.toolSettings["circle-crop"].color}
            </button>
          </div>
          {bgMode === "color" && (
            <input
              type="color"
              value={bgColor}
              onChange={(e) => setBgColor(e.target.value)}
              aria-label={t.a11y.backgroundColor}
              className="h-7 w-9 shrink-0 rounded border border-border bg-background"
            />
          )}
        </div>
      </div>

      {/* Output size */}
      <div>
        <label htmlFor="cc-output-size" className="text-xs text-muted-foreground">
          {t.toolSettings["circle-crop"].outputSizePx}
        </label>
        <input
          id="cc-output-size"
          type="number"
          min={16}
          value={outputSize}
          onChange={(e) => setOutputSize(e.target.value)}
          placeholder={t.toolPage.original}
          className="w-full mt-0.5 px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
        />
      </div>

      {error && <p className="text-xs text-destructive-ink">{error}</p>}

      {processing ? (
        <ProgressCard
          active={processing}
          phase={progress.phase === "idle" ? "uploading" : progress.phase}
          label={t.toolSettings["circle-crop"].progressLabel}
          stage={progress.stage}
          percent={progress.percent}
          elapsed={progress.elapsed}
        />
      ) : (
        <button
          type="button"
          data-testid="circle-crop-submit"
          onClick={handleProcess}
          disabled={!hasFile || processing}
          className="w-full py-2.5 rounded-lg bg-primary text-primary-foreground font-medium disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {files.length > 1
            ? t.toolSettings["circle-crop"].submitBatch.replace("{count}", String(files.length))
            : t.toolSettings["circle-crop"].submit}
        </button>
      )}

      {downloadUrl && <ResultDownloadLink href={downloadUrl} testId="circle-crop-download" />}
    </div>
  );
}
