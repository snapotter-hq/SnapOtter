import { useCallback, useEffect, useMemo, useState } from "react";
import { ProgressCard } from "@/components/common/progress-card";
import { ResultDownloadLink, SOLID_CLASS_NAME } from "@/components/common/result-download-link";
import { useToolPresetBridge } from "@/components/tools/tool-presets";
import { useTranslation } from "@/contexts/i18n-context";
import { useToolProcessor } from "@/hooks/use-tool-processor";
import { format } from "@/lib/format";
import { useFileStore } from "@/stores/file-store";
import { OcrQualityControl, useOcrQuality } from "./ocr-quality-control";

const LANGUAGE_CODES = ["en", "de", "fr", "es", "zh", "ja", "ko", "ar"] as const;

export function OcrPdfSettings() {
  const { t } = useTranslation();
  const { files } = useFileStore();
  const { processFiles, processAllFiles, processing, error, downloadUrl, progress } =
    useToolProcessor("ocr-pdf");

  const [language, setLanguage] = useState("auto");
  const { quality, setQuality, canRun } = useOcrQuality(language);
  const [pages, setPages] = useState("all");
  const [enhance, setEnhance] = useState(quality === "best");
  const [enhanceManuallySet, setEnhanceManuallySet] = useState(false);
  // The packed OCR runtime draws an accurate text layer itself once the pack
  // declares the capability; older packs answer with an update prompt (#5891).
  const [outputFormat, setOutputFormat] = useState<"text" | "pdf">("text");

  useEffect(() => {
    if (!enhanceManuallySet) setEnhance(quality === "best");
  }, [enhanceManuallySet, quality]);

  const presetSettings = useMemo(
    () => ({ quality, language, pages, enhance, outputFormat }),
    [quality, language, pages, enhance, outputFormat],
  );
  const applyPreset = useCallback(
    (next: Record<string, unknown>) => {
      if (typeof next.quality === "string") setQuality(next.quality as typeof quality);
      if (typeof next.language === "string") setLanguage(next.language);
      if (typeof next.pages === "string") setPages(next.pages);
      if (next.enhance != null) {
        setEnhanceManuallySet(true);
        setEnhance(Boolean(next.enhance));
      }
      if (next.outputFormat === "text" || next.outputFormat === "pdf") {
        setOutputFormat(next.outputFormat);
      }
    },
    [setQuality],
  );
  useToolPresetBridge("ocr-pdf", presetSettings, applyPreset);

  const ts = t.toolSettings["ocr-pdf"];
  const hasFile = files.length > 0;
  const hasMultiple = files.length > 1;
  const wantsPdf = outputFormat === "pdf";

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
      {/* Quality */}
      <div>
        <label htmlFor="ocrpdf-quality" className="mb-1.5 block text-sm font-medium">
          {ts.quality}
        </label>
        <OcrQualityControl quality={quality} language={language} onChange={setQuality} />
      </div>

      <label className="flex cursor-pointer items-center gap-2">
        <input
          type="checkbox"
          checked={enhance}
          onChange={(event) => {
            setEnhance(event.target.checked);
            setEnhanceManuallySet(true);
          }}
          className="rounded border-border accent-primary"
        />
        <span className="text-sm text-muted-foreground">
          {t.toolSettings.ocr.enhanceBeforeScanning}
        </span>
        <span className="sr-only">{t.toolSettings.ocr.enhanceHint}</span>
      </label>

      {/* Language */}
      <div>
        <label htmlFor="ocrpdf-language" className="mb-1.5 block text-sm font-medium">
          {ts.language}
        </label>
        <select
          id="ocrpdf-language"
          value={language}
          onChange={(e) => setLanguage(e.target.value)}
          className="border-border bg-background w-full rounded-md border px-3 py-2 text-sm"
        >
          <option value="auto">{ts.autoDetect}</option>
          {LANGUAGE_CODES.map((code) => (
            <option key={code} value={code}>
              {t.commonUi.languageNames[code]}
            </option>
          ))}
        </select>
      </div>

      {/* Pages */}
      <div>
        <label htmlFor="ocrpdf-pages" className="mb-1.5 block text-sm font-medium">
          {ts.pages}
        </label>
        <input
          id="ocrpdf-pages"
          type="text"
          value={pages}
          onChange={(e) => setPages(e.target.value)}
          placeholder={ts.pagesPlaceholder}
          className="border-border bg-background w-full rounded-md border px-3 py-2 text-sm"
        />
        <p className="mt-1 text-xs text-muted-foreground">{ts.pagesHint}</p>
      </div>

      {/* Output format */}
      <div>
        <label htmlFor="ocrpdf-output" className="mb-1.5 block text-sm font-medium">
          {ts.outputFormat}
        </label>
        <select
          id="ocrpdf-output"
          value={outputFormat}
          onChange={(e) => setOutputFormat(e.target.value as "text" | "pdf")}
          className="border-border bg-background w-full rounded-md border px-3 py-2 text-sm"
        >
          <option value="text">{ts.outputText}</option>
          <option value="pdf">{ts.outputPdf}</option>
        </select>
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
          disabled={!hasFile || processing || !canRun}
          className="bg-primary text-primary-foreground hover:bg-primary/90 disabled:bg-muted w-full rounded-md px-4 py-2 text-sm font-medium disabled:cursor-not-allowed"
        >
          {hasMultiple
            ? format(wantsPdf ? ts.submitBatchPdf : ts.submitBatch, { count: files.length })
            : wantsPdf
              ? ts.submitPdf
              : ts.submit}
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
        <ResultDownloadLink href={downloadUrl} toolId="ocr-pdf" className={SOLID_CLASS_NAME} />
      )}
    </form>
  );
}
