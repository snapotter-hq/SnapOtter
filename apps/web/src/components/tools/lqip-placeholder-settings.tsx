import { TOOL_SETTING_LIMITS } from "@snapotter/shared";
import { Check, Copy, X } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { CopyFeedback, useCopyNonce } from "@/components/common/copy-feedback";
import { NumberSlider } from "@/components/common/number-slider";
import { ProgressCard } from "@/components/common/progress-card";
import { ResultDownloadLink } from "@/components/common/result-download-link";
import { useToolPresetBridge } from "@/components/tools/tool-presets";
import { useTranslation } from "@/contexts/i18n-context";
import { useTimeouts } from "@/hooks/use-timeouts";
import { useToolProcessor } from "@/hooks/use-tool-processor";
import { copyToClipboard } from "@/lib/utils";
import { useFileStore } from "@/stores/file-store";

type Strategy = "blur" | "pixelate" | "solid";
type Format = "webp" | "png" | "jpeg";
type CopyStatus = "copied" | "failed" | null;

export function LqipPlaceholderSettings() {
  const { t, locale } = useTranslation();
  const { files } = useFileStore();
  const { processFiles, processAllFiles, processing, error, downloadUrl, progress, resultPayload } =
    useToolProcessor("lqip-placeholder");

  const [width, setWidth] = useState(16);
  const [blur, setBlur] = useState(2);
  const [strategy, setStrategy] = useState<Strategy>("blur");
  const [format, setFormat] = useState<Format>("webp");
  const [quality, setQuality] = useState(50);
  const [copyResult, setCopyResult] = useState<{ label: string; ok: boolean } | null>(null);
  const [copyNonce, bumpCopyNonce] = useCopyNonce();
  const later = useTimeouts();

  const presetSettings = useMemo(
    () => ({ width, blur, strategy, format, quality }),
    [width, blur, strategy, format, quality],
  );
  const applyPreset = useCallback((next: Record<string, unknown>) => {
    if (next.width != null) setWidth(Number(next.width));
    if (next.blur != null) setBlur(Number(next.blur));
    if (next.strategy === "blur" || next.strategy === "pixelate" || next.strategy === "solid") {
      setStrategy(next.strategy);
    }
    if (next.format === "webp" || next.format === "png" || next.format === "jpeg") {
      setFormat(next.format);
    }
    if (next.quality != null) setQuality(Number(next.quality));
  }, []);
  useToolPresetBridge("lqip-placeholder", presetSettings, applyPreset);

  const handleProcess = () => {
    const settings = presetSettings;
    if (files.length > 1) {
      processAllFiles(files, settings);
    } else {
      processFiles(files, settings);
    }
  };

  const hasFile = files.length > 0;
  const canProcess = hasFile && !processing;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (canProcess) handleProcess();
  };

  const handleCopy = async (text: string, label: string) => {
    const ok = await copyToClipboard(text);
    setCopyResult({ label, ok });
    bumpCopyNonce();
    later(() => setCopyResult(null), 1500, "copyResult");
  };

  /** The copy outcome to show on one block, or null while it is idle. */
  const statusOf = (label: string): CopyStatus =>
    copyResult?.label !== label ? null : copyResult.ok ? "copied" : "failed";

  const activePayload = downloadUrl ? resultPayload : null;
  const dataUri = activePayload?.dataUri as string | undefined;
  const resultWidth = activePayload?.width as number | undefined;
  const resultHeight = activePayload?.height as number | undefined;
  const resultBytes = activePayload?.bytes as number | undefined;
  const resultHtml = activePayload?.html as string | undefined;
  const resultCss = activePayload?.css as string | undefined;

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {/* Strategy */}
      <div>
        <span className="text-xs text-muted-foreground">
          {t.toolSettings["lqip-placeholder"].strategy}
        </span>
        <div className="flex gap-1 mt-1">
          {(["blur", "pixelate", "solid"] as const).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setStrategy(s)}
              className={`flex-1 text-xs py-1.5 rounded ${
                strategy === s
                  ? "bg-primary text-primary-foreground"
                  : "bg-muted text-muted-foreground"
              }`}
            >
              {s.charAt(0).toUpperCase() + s.slice(1)}
            </button>
          ))}
        </div>
      </div>

      {/* Width */}
      <NumberSlider
        id="lqip-width"
        label={t.toolSettings["lqip-placeholder"].width}
        value={width}
        onChange={setWidth}
        min={4}
        max={TOOL_SETTING_LIMITS["lqip-placeholder"].width}
        unit="px"
      />

      {/* Blur (only for blur strategy) */}
      {strategy === "blur" && (
        <div>
          <div className="flex justify-between items-center">
            <label htmlFor="lqip-blur" className="text-xs text-muted-foreground">
              {t.toolSettings["lqip-placeholder"].blur}
            </label>
            <span className="text-xs font-mono text-foreground">{blur}</span>
          </div>
          <input
            id="lqip-blur"
            type="range"
            min={0}
            max={20}
            value={blur}
            onChange={(e) => setBlur(Number(e.target.value))}
            className="w-full mt-1"
          />
        </div>
      )}

      {/* Format */}
      <div>
        <span className="text-xs text-muted-foreground">
          {t.toolSettings["lqip-placeholder"].format}
        </span>
        <div className="flex gap-1 mt-1">
          {(["webp", "png", "jpeg"] as const).map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => setFormat(f)}
              className={`flex-1 text-xs py-1.5 rounded ${
                format === f
                  ? "bg-primary text-primary-foreground"
                  : "bg-muted text-muted-foreground"
              }`}
            >
              {f === "webp" ? t.toolSettings["lqip-placeholder"].webp : f.toUpperCase()}
            </button>
          ))}
        </div>
      </div>

      {/* Quality (only for webp/jpeg) */}
      {format !== "png" && (
        <div>
          <div className="flex justify-between items-center">
            <span className="text-xs text-muted-foreground">
              {t.toolSettings["lqip-placeholder"].quality}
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
          />
        </div>
      )}

      {error && <p className="text-xs text-destructive-ink">{error}</p>}

      {processing ? (
        <ProgressCard
          active={processing}
          phase={progress.phase === "idle" ? "uploading" : progress.phase}
          label={t.toolSettings["lqip-placeholder"].progressLabel}
          stage={progress.stage}
          percent={progress.percent}
          elapsed={progress.elapsed}
        />
      ) : (
        <button
          type="submit"
          data-testid="lqip-placeholder-submit"
          disabled={!canProcess}
          className="w-full py-2.5 rounded-lg bg-primary text-primary-foreground font-medium disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
        >
          {files.length > 1
            ? t.toolSettings["lqip-placeholder"].submitBatch.replace(
                "{count}",
                String(files.length),
              )
            : t.toolSettings["lqip-placeholder"].submit}
        </button>
      )}

      {downloadUrl && <ResultDownloadLink href={downloadUrl} testId="lqip-placeholder-download" />}

      {/* Output section */}
      {dataUri && (
        <div className="space-y-3 pt-2 border-t border-border">
          {/* Preview + stats */}
          <div className="flex items-start gap-3">
            <img
              src={dataUri}
              alt={t.toolSettings["lqip-placeholder"].previewAlt}
              className="rounded border border-border"
              style={{ width: 96, imageRendering: "auto" }}
            />
            <div className="text-xs text-muted-foreground space-y-0.5">
              <p>
                {resultWidth} x {resultHeight} px
              </p>
              {resultBytes !== undefined && (
                <p>
                  {new Intl.NumberFormat(locale, {
                    style: "unit",
                    unit: "byte",
                    unitDisplay: "long",
                  }).format(resultBytes)}
                </p>
              )}
            </div>
          </div>

          {/* Data URI */}
          <CopyBlock
            label="Data URI"
            value={dataUri}
            status={statusOf("dataUri")}
            nonce={copyNonce}
            onCopy={() => handleCopy(dataUri, "dataUri")}
          />

          {/* HTML snippet */}
          {resultHtml && (
            <CopyBlock
              label="HTML"
              value={resultHtml}
              status={statusOf("html")}
              nonce={copyNonce}
              onCopy={() => handleCopy(resultHtml, "html")}
            />
          )}

          {/* CSS snippet */}
          {resultCss && (
            <CopyBlock
              label="CSS"
              value={resultCss}
              status={statusOf("css")}
              nonce={copyNonce}
              onCopy={() => handleCopy(resultCss, "css")}
            />
          )}
        </div>
      )}
    </form>
  );
}

function CopyBlock({
  label,
  value,
  status,
  nonce,
  onCopy,
}: {
  label: string;
  value: string;
  status: CopyStatus;
  nonce: number;
  onCopy: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div>
      <div className="flex justify-between items-center mb-1">
        <span className="text-xs text-muted-foreground">{label}</span>
        <button
          type="button"
          onClick={onCopy}
          className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
          title={status === "failed" ? t.common.copyFailed : undefined}
        >
          {status === "copied" ? (
            <Check className="h-3 w-3 text-success-ink" />
          ) : status === "failed" ? (
            <X className="h-3 w-3 text-destructive" />
          ) : (
            <Copy className="h-3 w-3" />
          )}
          {t.common.copy}
        </button>
        <CopyFeedback status={status} nonce={nonce} />
      </div>
      <div className="p-2 rounded bg-muted text-xs font-mono text-foreground overflow-hidden text-ellipsis whitespace-nowrap">
        {value}
      </div>
    </div>
  );
}
