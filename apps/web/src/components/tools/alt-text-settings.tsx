import { useCallback, useEffect, useMemo, useState } from "react";
import { ProgressCard } from "@/components/common/progress-card";
import { ResultDownloadLink } from "@/components/common/result-download-link";
import { useToolPresetBridge } from "@/components/tools/tool-presets";
import { useTranslation } from "@/contexts/i18n-context";
import { useToolProcessor } from "@/hooks/use-tool-processor";
import { format } from "@/lib/format";
import { copyToClipboard } from "@/lib/utils";
import { useFileStore } from "@/stores/file-store";

type Length = "short" | "medium" | "detailed";
type Style = "neutral" | "descriptive";

const LENGTHS: Length[] = ["short", "medium", "detailed"];
const STYLES: Style[] = ["neutral", "descriptive"];

export function AltTextSettings() {
  const { t } = useTranslation();
  const s = t.toolSettings["alt-text"];
  const { files } = useFileStore();
  const { processFiles, processAllFiles, processing, error, downloadUrl, progress, resultPayload } =
    useToolProcessor("alt-text");

  const [length, setLength] = useState<Length>("short");
  const [style, setStyle] = useState<Style>("neutral");
  const [copied, setCopied] = useState(false);

  const caption =
    downloadUrl && typeof resultPayload?.caption === "string" ? resultPayload.caption : null;
  const truncated = downloadUrl && resultPayload?.truncated === true;

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);

  const hasFile = files.length > 0;
  const hasMultiple = files.length > 1;

  const lengthText: Record<Length, string> = {
    short: s.lengthShort,
    medium: s.lengthMedium,
    detailed: s.lengthDetailed,
  };
  const styleText: Record<Style, string> = {
    neutral: s.styleNeutral,
    descriptive: s.styleDescriptive,
  };

  const presetSettings = useMemo(() => ({ length, style }), [length, style]);
  const applyPreset = useCallback((next: Record<string, unknown>) => {
    if (next.length === "short" || next.length === "medium" || next.length === "detailed") {
      setLength(next.length);
    }
    if (next.style === "neutral" || next.style === "descriptive") {
      setStyle(next.style);
    }
  }, []);
  useToolPresetBridge("alt-text", presetSettings, applyPreset);

  const handleProcess = () => {
    const settings = presetSettings;
    if (hasMultiple) processAllFiles(files, settings);
    else processFiles(files, settings);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (hasFile && !processing) handleProcess();
  };

  const handleCopy = async () => {
    if (!caption) return;
    if (await copyToClipboard(caption)) setCopied(true);
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-3">
      <SectionLabel>{s.lengthLabel}</SectionLabel>
      <div className="grid grid-cols-3 gap-1">
        {LENGTHS.map((value) => (
          <button
            type="button"
            key={value}
            onClick={() => setLength(value)}
            className={`text-xs py-2 rounded transition-colors ${
              length === value
                ? "bg-primary text-primary-foreground"
                : "bg-muted text-muted-foreground hover:bg-primary/10"
            }`}
          >
            <span className="block font-medium">{lengthText[value]}</span>
          </button>
        ))}
      </div>
      <p className="text-[10px] text-muted-foreground mt-0.5">{s.lengthHint}</p>

      <SectionLabel>{s.styleLabel}</SectionLabel>
      <div className="grid grid-cols-2 gap-1">
        {STYLES.map((value) => (
          <button
            type="button"
            key={value}
            onClick={() => setStyle(value)}
            className={`text-xs py-2 rounded transition-colors ${
              style === value
                ? "bg-primary text-primary-foreground"
                : "bg-muted text-muted-foreground hover:bg-primary/10"
            }`}
          >
            <span className="block font-medium">{styleText[value]}</span>
          </button>
        ))}
      </div>
      <p className="text-[10px] text-muted-foreground mt-0.5">{s.styleHint}</p>

      <p className="text-[10px] text-muted-foreground">{s.reviewNote}</p>

      {error && <p className="text-xs text-destructive-ink">{error}</p>}

      {caption && (
        <div className="space-y-1" data-testid="alt-text-result">
          <div className="flex items-center justify-between">
            <SectionLabel>{s.captionLabel}</SectionLabel>
            <button
              type="button"
              onClick={handleCopy}
              className="text-[11px] text-primary-ink hover:underline"
              data-testid="alt-text-copy"
            >
              {copied ? s.copiedCaption : s.copyCaption}
            </button>
          </div>
          <p className="rounded-lg border border-border bg-muted/40 p-2 text-xs text-foreground whitespace-pre-wrap">
            {caption}
          </p>
          {truncated && <p className="text-[10px] text-muted-foreground">{s.truncatedNote}</p>}
        </div>
      )}

      {processing ? (
        <ProgressCard
          active={processing}
          phase={progress.phase === "idle" ? "uploading" : progress.phase}
          label={
            hasMultiple ? format(s.progressLabelBatch, { count: files.length }) : s.progressLabel
          }
          stage={progress.stage}
          percent={progress.percent}
          elapsed={progress.elapsed}
        />
      ) : (
        <button
          type="submit"
          data-testid="alt-text-submit"
          disabled={!hasFile || processing}
          className="w-full py-2.5 rounded-lg bg-primary text-primary-foreground font-medium disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {hasMultiple ? format(s.submitBatch, { count: files.length }) : s.submit}
        </button>
      )}

      {!hasMultiple && downloadUrl && (
        <ResultDownloadLink href={downloadUrl} testId="alt-text-download" />
      )}
    </form>
  );
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground pt-1">
      {children}
    </p>
  );
}
