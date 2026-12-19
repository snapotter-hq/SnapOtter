import { Check, ClipboardCopy, X } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { CopyFeedback, useCopyNonce } from "@/components/common/copy-feedback";
import { ProgressCard } from "@/components/common/progress-card";
import { ResultDownloadLink } from "@/components/common/result-download-link";
import { useToolPresetBridge } from "@/components/tools/tool-presets";
import { useTranslation } from "@/contexts/i18n-context";
import { useTimeouts } from "@/hooks/use-timeouts";
import { useToolProcessor } from "@/hooks/use-tool-processor";
import { format as formatMessage } from "@/lib/format";
import { copyToClipboard } from "@/lib/utils";
import { useFileStore } from "@/stores/file-store";

type OutputFormat = "png" | "webp" | "jpeg";
type ExportKind = "css" | "json";
/** Which export was copied last, and whether it reached the clipboard. */
type ExportCopy = { kind: ExportKind; ok: boolean };

interface Frame {
  index: number;
  left: number;
  top: number;
  width: number;
  height: number;
}

export function SpriteSheetSettings() {
  const { t } = useTranslation();
  const { files } = useFileStore();
  const { processFiles, processing, error, downloadUrl, progress, resultPayload } =
    useToolProcessor("sprite-sheet");

  const [columns, setColumns] = useState(4);
  const [padding, setPadding] = useState(0);
  const [background, setBackground] = useState("#ffffff");
  const [format, setFormat] = useState<OutputFormat>("png");
  const [quality, setQuality] = useState(90);
  const [exportCopy, setExportCopy] = useState<ExportCopy | null>(null);
  const [exportCopyNonce, bumpExportCopyNonce] = useCopyNonce();
  // The copy state lives here, so its reset does too: a re-run unmounts SpriteOutput
  // but not this panel, and a reset owned by the child would leave it stuck.
  const later = useTimeouts();
  const flashCopy = (kind: ExportKind, ok: boolean) => {
    setExportCopy({ kind, ok });
    bumpExportCopyNonce();
    later(() => setExportCopy(null), 1500, "exportCopy");
  };

  const presetSettings = useMemo(
    () => ({ columns, padding, background, format, quality }),
    [columns, padding, background, format, quality],
  );
  const applyPreset = useCallback((next: Record<string, unknown>) => {
    if (next.columns != null) setColumns(Number(next.columns));
    if (next.padding != null) setPadding(Number(next.padding));
    if (typeof next.background === "string") setBackground(next.background);
    if (next.format === "png" || next.format === "webp" || next.format === "jpeg") {
      setFormat(next.format);
    }
    if (next.quality != null) setQuality(Number(next.quality));
  }, []);
  useToolPresetBridge("sprite-sheet", presetSettings, applyPreset);

  const handleProcess = () => {
    const settings = presetSettings;
    // sprite-sheet packs every image into ONE sheet, so all files go in a
    // single request. It is a MULTI_FILE tool, so processFiles appends them
    // all; processAllFiles would wrongly fan out to the per-file batch route.
    processFiles(files, settings);
  };

  const hasFile = files.length > 0;
  const canProcess = hasFile && !processing;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (canProcess) handleProcess();
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {/* Columns */}
      <div>
        <div className="flex justify-between items-center">
          <label htmlFor="sprite-columns" className="text-xs text-muted-foreground">
            {t.toolSettings["sprite-sheet"].columns}
          </label>
          <span className="text-xs font-mono text-foreground">{columns}</span>
        </div>
        <input
          id="sprite-columns"
          type="range"
          min={1}
          max={16}
          value={columns}
          onChange={(e) => setColumns(Number(e.target.value))}
          className="w-full mt-1"
        />
      </div>

      {/* Padding */}
      <div>
        <div className="flex justify-between items-center">
          <label htmlFor="sprite-padding" className="text-xs text-muted-foreground">
            {t.toolSettings["sprite-sheet"].padding}
          </label>
          <span className="text-xs font-mono text-foreground">{padding}px</span>
        </div>
        <input
          id="sprite-padding"
          type="range"
          min={0}
          max={64}
          value={padding}
          onChange={(e) => setPadding(Number(e.target.value))}
          className="w-full mt-1"
        />
      </div>

      {/* Background Color */}
      <div>
        <label htmlFor="sprite-background" className="text-xs text-muted-foreground">
          {t.toolSettings["sprite-sheet"].background}
        </label>
        <div className="flex items-center gap-2 mt-0.5">
          <input
            id="sprite-background"
            type="color"
            value={background}
            onChange={(e) => setBackground(e.target.value)}
            className="w-8 h-8 rounded border border-border shrink-0"
          />
          <input
            type="text"
            value={background}
            onChange={(e) => setBackground(e.target.value)}
            className="flex-1 px-2 py-1 rounded border border-border bg-background text-xs text-foreground font-mono"
          />
        </div>
      </div>

      {/* Format */}
      <div>
        <span className="text-xs text-muted-foreground">
          {t.toolSettings["sprite-sheet"].format}
        </span>
        <div className="flex gap-1 mt-1">
          {(["png", "webp", "jpeg"] as const).map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => setFormat(f)}
              className={`flex-1 text-xs py-1.5 rounded ${
                format === f
                  ? "bg-primary text-primary-foreground"
                  : "bg-muted text-muted-foreground"
              }`}
              data-testid={`sprite-sheet-format-${f}`}
            >
              {f === "webp" ? t.toolSettings["sprite-sheet"].webp : f.toUpperCase()}
            </button>
          ))}
        </div>
      </div>

      {/* Quality (webp/jpeg only) */}
      {format !== "png" && (
        <div>
          <div className="flex justify-between items-center">
            <span className="text-xs text-muted-foreground">
              {t.toolSettings["sprite-sheet"].quality}
            </span>
            <span className="text-xs font-mono text-foreground">{quality}</span>
          </div>
          <input
            type="range"
            min={1}
            max={100}
            value={quality}
            onChange={(e) => setQuality(Number(e.target.value))}
            className="w-full mt-1"
            data-testid="sprite-sheet-quality"
          />
        </div>
      )}

      {error && <p className="text-xs text-destructive-ink">{error}</p>}

      {processing ? (
        <ProgressCard
          active={processing}
          phase={progress.phase === "idle" ? "uploading" : progress.phase}
          label={t.toolSettings["sprite-sheet"].progressLabel}
          stage={progress.stage}
          percent={progress.percent}
          elapsed={progress.elapsed}
        />
      ) : (
        <button
          type="submit"
          data-testid="sprite-sheet-submit"
          disabled={!canProcess}
          className="w-full py-2.5 rounded-lg bg-primary text-primary-foreground font-medium disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
        >
          {t.toolSettings["sprite-sheet"].submit}
        </button>
      )}

      {downloadUrl && <ResultDownloadLink href={downloadUrl} testId="sprite-sheet-download" />}

      {/* Coordinate map output */}
      {downloadUrl && Array.isArray(resultPayload?.frames) && (
        <SpriteOutput
          payload={resultPayload}
          format={format}
          exportCopy={exportCopy}
          exportCopyNonce={exportCopyNonce}
          onCopy={flashCopy}
        />
      )}
    </form>
  );
}

function SpriteOutput({
  payload,
  format,
  exportCopy,
  exportCopyNonce,
  onCopy,
}: {
  payload: Record<string, unknown>;
  format: OutputFormat;
  exportCopy: ExportCopy | null;
  exportCopyNonce: number;
  onCopy: (kind: ExportKind, ok: boolean) => void;
}) {
  const { t } = useTranslation();
  const frames = payload.frames as Frame[];
  const cols = payload.cols as number;
  const rows = payload.rows as number;
  const cellWidth = payload.cellWidth as number;
  const cellHeight = payload.cellHeight as number;
  const canvasWidth = payload.canvasWidth as number;
  const canvasHeight = payload.canvasHeight as number;

  const ext = format === "jpeg" ? "jpg" : format;

  const copyCss = async () => {
    const base = `.sprite {\n  background-image: url('sprite.${ext}');\n  background-repeat: no-repeat;\n  display: inline-block;\n}`;
    const rules = frames
      .map(
        (f) =>
          `.sprite-${f.index} {\n  width: ${f.width}px;\n  height: ${f.height}px;\n  background-position: -${f.left}px -${f.top}px;\n}`,
      )
      .join("\n");
    onCopy("css", await copyToClipboard(`${base}\n${rules}`));
  };

  const copyJson = async () => {
    const ok = await copyToClipboard(
      JSON.stringify(
        { frames, cols, rows, cellWidth, cellHeight, canvasWidth, canvasHeight },
        null,
        2,
      ),
    );
    onCopy("json", ok);
  };

  const copyIcon = (kind: ExportKind) =>
    exportCopy?.kind !== kind ? (
      <ClipboardCopy className="h-3 w-3" />
    ) : exportCopy.ok ? (
      <Check className="h-3 w-3 text-success-ink" />
    ) : (
      <X className="h-3 w-3 text-destructive" />
    );
  const copyTitle = (kind: ExportKind) =>
    exportCopy?.kind === kind && !exportCopy.ok ? t.common.copyFailed : undefined;

  return (
    <div className="space-y-3 pt-2 border-t border-border" data-testid="sprite-sheet-output">
      <p className="text-xs text-muted-foreground">
        {formatMessage(t.toolSettings["sprite-sheet"].sheetSummary, {
          cols,
          rows,
          cellWidth,
          cellHeight,
          canvasWidth,
          canvasHeight,
        })}
      </p>
      <div className="flex gap-1">
        <button
          type="button"
          onClick={copyCss}
          className="flex items-center gap-1 px-2 py-1 rounded text-xs text-muted-foreground hover:bg-muted transition-colors"
          data-testid="sprite-sheet-copy-css"
          title={copyTitle("css")}
        >
          {copyIcon("css")}
          {t.toolSettings["sprite-sheet"].copyCss}
        </button>
        <button
          type="button"
          onClick={copyJson}
          className="flex items-center gap-1 px-2 py-1 rounded text-xs text-muted-foreground hover:bg-muted transition-colors"
          data-testid="sprite-sheet-copy-json"
          title={copyTitle("json")}
        >
          {copyIcon("json")}
          {t.toolSettings["sprite-sheet"].copyJson}
        </button>
        <CopyFeedback key={exportCopy?.kind} status={exportCopy} nonce={exportCopyNonce} />
      </div>
    </div>
  );
}
