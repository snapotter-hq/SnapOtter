import { ANALYTICS_EVENTS } from "@snapotter/shared";
import { Download, Loader2, PackageOpen } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CollapsibleSection } from "@/components/common/collapsible-section";
import { useToolPresetBridge } from "@/components/tools/tool-presets";
import { useTranslation } from "@/contexts/i18n-context";
import { track } from "@/lib/analytics";
import { failedAnswerMessage, formatHeaders, userErrorMessage } from "@/lib/api";
import { appUrl } from "@/lib/app-url";
import { quietImport } from "@/lib/chunk-reload";
import { format } from "@/lib/format";
import { useFileStore } from "@/stores/file-store";
import type { SplitMode } from "@/stores/split-store";
import { beginSplitRun, useSplitStore } from "@/stores/split-store";
import {
  claimToolResult,
  claimToolResultItem,
  splitResultKey,
  splitTileKey,
} from "@/stores/tool-result-claims";

const MODES: SplitMode[] = ["grid", "tile-size"];

const PRESETS = [
  { label: "2x1", c: 2, r: 1, hintId: "horizontalHalf" },
  { label: "1x2", c: 1, r: 2, hintId: "verticalHalf" },
  { label: "2x2", c: 2, r: 2, hintId: "quarters" },
  { label: "3x1", c: 3, r: 1, hintId: "horizontalStrip" },
  { label: "1x3", c: 1, r: 3, hintId: "verticalStrip" },
  { label: "3x3", c: 3, r: 3, hintId: "grid9" },
  { label: "2x3", c: 2, r: 3, hintId: "portrait6" },
  { label: "3x2", c: 3, r: 2, hintId: "landscape6" },
  { label: "4x4", c: 4, r: 4, hintId: "grid16" },
] as const;

const OUTPUT_FORMATS = [
  { value: "original" },
  { value: "png", label: "PNG" },
  { value: "jpg", label: "JPG" },
  { value: "webp", label: "WebP" },
  { value: "avif", label: "AVIF" },
  { value: "jxl", label: "JXL" },
] as const;

const LOSSY_FORMATS = new Set(["jpg", "webp", "avif", "jxl"]);

export function SplitSettings() {
  const { t } = useTranslation();
  const { files, processing: fileStoreProcessing } = useFileStore();
  const {
    mode,
    columns,
    rows,
    tileWidth,
    tileHeight,
    outputFormat,
    quality,
    imageDimensions,
    processing,
    error,
    tiles,
    zipBlobUrl,
    setMode,
    setColumns,
    setRows,
    setTileWidth,
    setTileHeight,
    setOutputFormat,
    setQuality,
    setProcessing,
    setError,
    setTiles,
    setZipBlobUrl,
    applyPreset,
    getEffectiveGrid,
    getComputedTileDimensions,
  } = useSplitStore();

  const [downloadingIndex, setDownloadingIndex] = useState<number | null>(null);
  const downloadingTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => () => clearTimeout(downloadingTimer.current), []);

  const presetSettings = useMemo(
    () => ({ mode, columns, rows, tileWidth, tileHeight, outputFormat, quality }),
    [mode, columns, rows, tileWidth, tileHeight, outputFormat, quality],
  );
  const applySavedPreset = useCallback(
    (next: Record<string, unknown>) => {
      if (next.mode === "grid" || next.mode === "tile-size") setMode(next.mode);
      if (next.columns != null) setColumns(Number(next.columns));
      if (next.rows != null) setRows(Number(next.rows));
      if (next.tileWidth != null) setTileWidth(Number(next.tileWidth));
      if (next.tileHeight != null) setTileHeight(Number(next.tileHeight));
      if (
        next.outputFormat === "original" ||
        next.outputFormat === "png" ||
        next.outputFormat === "jpg" ||
        next.outputFormat === "webp" ||
        next.outputFormat === "avif" ||
        next.outputFormat === "jxl"
      ) {
        setOutputFormat(next.outputFormat);
      }
      if (next.quality != null) setQuality(Number(next.quality));
    },
    [setMode, setColumns, setRows, setTileWidth, setTileHeight, setOutputFormat, setQuality],
  );
  useToolPresetBridge("split", presetSettings, applySavedPreset);

  const hasFile = files.length > 0;
  const grid = getEffectiveGrid();
  const tileCount = grid.columns * grid.rows;
  const tileDims = getComputedTileDimensions();
  const isLossy = LOSSY_FORMATS.has(outputFormat);
  const hasTiles = tiles.length > 0;

  const tileWarning =
    tileDims && (tileDims.width < 50 || tileDims.height < 50)
      ? format(t.toolSettings.split.tileWarningSmall, {
          width: tileDims.width,
          height: tileDims.height,
        })
      : null;

  // biome-ignore lint/correctness/useExhaustiveDependencies: files is a store value that triggers reset when changed
  useEffect(() => {
    setTiles([]);
    setZipBlobUrl(null);
    setError(null);
  }, [files, setTiles, setZipBlobUrl, setError]);

  const handleProcess = useCallback(async () => {
    if (files.length === 0) return;

    track(ANALYTICS_EVENTS.TOOL_STARTED, {
      tool_id: "split",
      is_batch: files.length > 1,
      file_count: files.length,
    });

    const controller = new AbortController();
    const run = beginSplitRun(() => controller.abort());

    setProcessing(true);
    setError(null);
    setTiles([]);
    setZipBlobUrl(null);

    const startEntries = useFileStore.getState().entries;
    const runFiles = new Set(files);
    const previewTiles: Array<{ row: number; col: number; blobUrl: string | null }> = [];
    const revokePreviewTiles = () => {
      for (const t of previewTiles.splice(0)) {
        if (t.blobUrl) URL.revokeObjectURL(t.blobUrl);
      }
    };
    let filesChanged = false;
    const unsubscribeFiles = useFileStore.subscribe((state) => {
      const hasRunEntries =
        startEntries.length > 0
          ? startEntries.every((b) => state.entries.some((e) => e.id === b.id && e.file === b.file))
          : state.files.length > 0 && Array.from(runFiles).every((f) => state.files.includes(f));
      if (!hasRunEntries) {
        filesChanged = true;
        unsubscribeFiles();
        controller.abort();
        revokePreviewTiles();
        if (run.isCurrent()) {
          setProcessing(false);
        }
      }
    });
    const isCanceled = () => !run.isCurrent() || controller.signal.aborted || filesChanged;

    try {
      const effectiveGrid = getEffectiveGrid();
      const settings: Record<string, unknown> = {
        columns: effectiveGrid.columns,
        rows: effectiveGrid.rows,
        outputFormat,
      };
      if (mode === "tile-size") {
        settings.tileWidth = tileWidth;
        settings.tileHeight = tileHeight;
      }
      if (LOSSY_FORMATS.has(outputFormat)) {
        settings.quality = quality;
      }
      const settingsJson = JSON.stringify(settings);

      const jszip = await quietImport(() => import("jszip")).catch(() => null);
      if (!jszip) {
        setError(t.errors.staleVersionReload);
        return;
      }
      const JSZip = jszip.default;
      if (isCanceled()) return;
      const combinedZip = new JSZip();
      const multiFile = files.length > 1;

      for (let fi = 0; fi < files.length; fi++) {
        if (isCanceled()) {
          revokePreviewTiles();
          return;
        }
        const file = files[fi];
        const formData = new FormData();
        formData.append("file", file);
        formData.append("settings", settingsJson);

        const res = await fetch(appUrl("/api/v1/tools/image/split"), {
          method: "POST",
          headers: formatHeaders(),
          body: formData,
          signal: controller.signal,
        });
        if (!res.ok) {
          const body = await res.json().catch(() => null);
          throw new Error(
            format(t.toolSettings.split.failedToSplit, {
              name: file.name,
              detail: failedAnswerMessage(t, body, res.status, String(res.status)),
            }),
          );
        }

        const blob = await res.blob();
        const fileZip = await JSZip.loadAsync(blob);
        if (isCanceled()) {
          revokePreviewTiles();
          return;
        }
        const baseName = file.name.replace(/\.[^.]+$/, "");
        const prefix = multiFile ? `${baseName}/` : "";

        const fileNames = Object.keys(fileZip.files).filter((n) => !fileZip.files[n].dir);
        fileNames.sort();

        for (const name of fileNames) {
          const data = await fileZip.files[name].async("uint8array");
          if (isCanceled()) {
            revokePreviewTiles();
            return;
          }
          combinedZip.file(`${prefix}${name}`, data);

          if (fi === 0) {
            const tileBlob = new Blob([data as BlobPart]);
            const tileBlobUrl = URL.createObjectURL(tileBlob);
            const match = name.match(/_r(\d+)_c(\d+)/);
            previewTiles.push({
              row: match ? Number.parseInt(match[1], 10) : 0,
              col: match ? Number.parseInt(match[2], 10) : 0,
              blobUrl: tileBlobUrl,
            });
          }
        }
      }

      const combinedBlob = await combinedZip.generateAsync({ type: "blob" });
      if (isCanceled()) {
        revokePreviewTiles();
        return;
      }
      setZipBlobUrl(URL.createObjectURL(combinedBlob));

      previewTiles.sort((a, b) => a.row - b.row || a.col - b.col);
      setTiles(
        previewTiles.map((t, i) => ({
          row: t.row,
          col: t.col,
          label: `${i + 1}`,
          width: 0,
          height: 0,
          blobUrl: t.blobUrl,
        })),
        files.length,
      );
    } catch (err) {
      revokePreviewTiles();
      if (isCanceled() || (err instanceof DOMException && err.name === "AbortError")) return;
      setError(userErrorMessage(t, err, t.toolSettings.split.splitFailed));
    } finally {
      unsubscribeFiles();
      run.end();
      if (run.isCurrent() && !filesChanged) {
        setProcessing(false);
      }
    }
  }, [
    files,
    mode,
    outputFormat,
    quality,
    tileWidth,
    tileHeight,
    getEffectiveGrid,
    setProcessing,
    setError,
    setTiles,
    setZipBlobUrl,
    t,
  ]);

  const handleDownloadZip = useCallback(() => {
    if (!zipBlobUrl) return;
    const a = document.createElement("a");
    a.href = zipBlobUrl;
    const baseName =
      files.length > 1 ? "split-batch" : (files[0]?.name?.replace(/\.[^.]+$/, "") ?? "split");
    a.download = `${baseName}-${grid.columns}x${grid.rows}.zip`;
    a.click();
    claimToolResult("split", splitResultKey(tiles, zipBlobUrl));
  }, [zipBlobUrl, tiles, files, grid]);

  const handleDownloadTile = useCallback(
    (index: number) => {
      const tile = tiles[index];
      if (!tile?.blobUrl) return;
      setDownloadingIndex(index);
      const a = document.createElement("a");
      a.href = tile.blobUrl;
      const baseName = files[0]?.name?.replace(/\.[^.]+$/, "") ?? "tile";
      const ext =
        outputFormat === "original" ? (files[0]?.name?.split(".").pop() ?? "png") : outputFormat;
      a.download = `${baseName}_r${tile.row}_c${tile.col}.${ext}`;
      a.click();
      clearTimeout(downloadingTimer.current);
      downloadingTimer.current = setTimeout(() => setDownloadingIndex(null), 500);
      // This tile only. The guard goes quiet once every tile of the run has
      // been taken, and never on a multi-file run, whose other files' tiles
      // are only in the zip (splitTileKeys, runFileCount).
      claimToolResultItem("split", splitTileKey(tile));
    },
    [tiles, files, outputFormat],
  );

  return (
    <div className="space-y-4">
      <div>
        <p className="text-xs text-muted-foreground mb-1.5">{t.toolSettings.split.splitMode}</p>
        <div className="flex gap-1">
          {MODES.map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setMode(m)}
              className={`flex-1 text-xs px-3 py-1.5 rounded-lg transition-colors ${
                mode === m
                  ? "bg-primary text-primary-foreground"
                  : "bg-muted text-muted-foreground hover:text-foreground"
              }`}
            >
              {m === "grid" ? t.toolSettings.split.modeGrid : t.toolSettings.split.modeTileSize}
            </button>
          ))}
        </div>
      </div>

      {mode === "grid" && (
        <>
          <div>
            <p className="text-xs text-muted-foreground mb-1.5">{t.toolSettings.split.presets}</p>
            <div className="grid grid-cols-3 gap-1">
              {PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => applyPreset(p.c, p.r)}
                  title={t.toolSettings.split.presetHints[p.hintId]}
                  className={`text-xs px-2 py-1.5 rounded-lg transition-colors ${
                    columns === p.c && rows === p.r
                      ? "bg-primary text-primary-foreground"
                      : "bg-muted text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>
          <div className="flex gap-2">
            <div className="flex-1">
              <label htmlFor="split-columns" className="text-xs text-muted-foreground">
                {t.toolSettings.split.columns}
              </label>
              <input
                id="split-columns"
                type="number"
                value={columns}
                onChange={(e) => setColumns(Number(e.target.value))}
                min={1}
                max={20}
                className="w-full mt-0.5 px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground tabular-nums"
              />
            </div>
            <div className="flex-1">
              <label htmlFor="split-rows" className="text-xs text-muted-foreground">
                {t.toolSettings.split.rows}
              </label>
              <input
                id="split-rows"
                type="number"
                value={rows}
                onChange={(e) => setRows(Number(e.target.value))}
                min={1}
                max={20}
                className="w-full mt-0.5 px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground tabular-nums"
              />
            </div>
          </div>
        </>
      )}

      {mode === "tile-size" && (
        <div className="space-y-3">
          <div className="flex gap-2">
            <div className="flex-1">
              <label htmlFor="split-tile-w" className="text-xs text-muted-foreground">
                {t.toolSettings.split.tileWidthPx}
              </label>
              <input
                id="split-tile-w"
                type="number"
                value={tileWidth}
                onChange={(e) => setTileWidth(Number(e.target.value))}
                min={10}
                max={imageDimensions?.width ?? 10000}
                className="w-full mt-0.5 px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground tabular-nums"
              />
            </div>
            <div className="flex-1">
              <label htmlFor="split-tile-h" className="text-xs text-muted-foreground">
                {t.toolSettings.split.tileHeightPx}
              </label>
              <input
                id="split-tile-h"
                type="number"
                value={tileHeight}
                onChange={(e) => setTileHeight(Number(e.target.value))}
                min={10}
                max={imageDimensions?.height ?? 10000}
                className="w-full mt-0.5 px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground tabular-nums"
              />
            </div>
          </div>
          {imageDimensions && (
            <p className="text-[11px] text-muted-foreground">
              {format(t.toolSettings.split.imageGridSummary, {
                width: imageDimensions.width,
                height: imageDimensions.height,
                cols: grid.columns,
                rows: grid.rows,
                count: tileCount,
              })}
            </p>
          )}
        </div>
      )}

      {mode === "grid" && (
        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <span>
            {format(t.toolSettings.split.gridSummary, {
              cols: grid.columns,
              rows: grid.rows,
              count: tileCount,
            })}
          </span>
          {tileDims && (
            <span className="tabular-nums">
              {format(t.toolSettings.split.tileDimsEach, {
                width: tileDims.width,
                height: tileDims.height,
              })}
            </span>
          )}
        </div>
      )}

      {tileWarning && (
        <p className="text-[11px] text-amber-700 dark:text-amber-400">{tileWarning}</p>
      )}

      <CollapsibleSection
        title={t.toolSettings.split.outputFormat}
        badge={outputFormat === "original" ? t.toolSettings.split.auto : outputFormat.toUpperCase()}
      >
        <div className="space-y-3 pt-1">
          <div className="grid grid-cols-2 gap-1">
            {OUTPUT_FORMATS.map((f) => (
              <button
                key={f.value}
                type="button"
                onClick={() => setOutputFormat(f.value as typeof outputFormat)}
                className={`text-xs px-2 py-1.5 rounded-lg transition-colors ${
                  outputFormat === f.value
                    ? "bg-primary text-primary-foreground"
                    : "bg-muted text-muted-foreground hover:text-foreground"
                }`}
              >
                {"label" in f ? f.label : t.toolSettings.split.keepOriginal}
              </button>
            ))}
          </div>
          {isLossy && (
            <div>
              <div className="flex justify-between items-center">
                <label htmlFor="split-quality" className="text-xs text-muted-foreground">
                  {t.toolSettings.split.quality}
                </label>
                <span className="text-xs font-mono text-foreground">{quality}</span>
              </div>
              <input
                id="split-quality"
                type="range"
                min={1}
                max={100}
                value={quality}
                onChange={(e) => setQuality(Number(e.target.value))}
                className="w-full mt-1"
              />
            </div>
          )}
        </div>
      </CollapsibleSection>

      {error && <p className="text-xs text-destructive-ink">{error}</p>}

      <button
        type="button"
        data-testid="split-submit"
        onClick={handleProcess}
        disabled={!hasFile || processing || fileStoreProcessing}
        className="w-full py-2.5 rounded-lg bg-primary text-primary-foreground font-medium disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
      >
        {processing && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
        {processing
          ? t.toolSettings.split.splitting
          : files.length > 1
            ? format(t.toolSettings.split.submitBatch, { count: files.length, tiles: tileCount })
            : format(t.toolSettings.split.splitIntoTiles, { count: tileCount })}
      </button>

      {hasTiles && (
        <div className="space-y-3 border-t border-border pt-3">
          <p className="text-xs font-medium text-foreground">
            {files.length > 1
              ? format(t.toolSettings.split.imagesSplitSummary, {
                  count: files.length,
                  tiles: tiles.length,
                })
              : format(t.toolSettings.split.tilesGenerated, { count: tiles.length })}
          </p>
          <div
            className="grid gap-1"
            style={{ gridTemplateColumns: `repeat(${grid.columns}, 1fr)` }}
          >
            {tiles.map((tile, i) => (
              <button
                key={tile.label}
                type="button"
                onClick={() => handleDownloadTile(i)}
                className="group relative aspect-square rounded border border-border overflow-hidden hover:border-primary transition-colors bg-muted"
                title={format(t.toolSettings.split.downloadTile, { label: tile.label })}
              >
                {tile.blobUrl && (
                  <img
                    src={tile.blobUrl}
                    alt={format(t.toolSettings.split.tileAlt, { label: tile.label })}
                    className="w-full h-full object-cover"
                  />
                )}
                <div className="absolute inset-0 bg-black/0 group-hover:bg-black/40 pointer-coarse:bg-black/30 transition-colors flex items-center justify-center">
                  <Download
                    className={`h-3.5 w-3.5 text-white opacity-0 group-hover:opacity-100 pointer-coarse:opacity-100 transition-opacity ${
                      downloadingIndex === i ? "animate-bounce" : ""
                    }`}
                  />
                </div>
                <span className="absolute top-0.5 left-0.5 bg-black/60 text-white text-[9px] font-bold px-1 rounded tabular-nums">
                  {tile.label}
                </span>
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={handleDownloadZip}
            className="w-full py-2.5 rounded-lg border border-primary text-primary-ink font-medium flex items-center justify-center gap-2 hover:bg-primary/5 transition-colors"
          >
            <PackageOpen className="h-4 w-4" />
            {t.toolSettings.split.downloadAllAsZip}
          </button>
        </div>
      )}
    </div>
  );
}
