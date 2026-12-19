import { ProgressCard } from "@/components/common/progress-card";
import {
  FailedScannedPdfOcrHandoff,
  ScannedPdfOcrHandoff,
} from "@/components/common/scanned-pdf-ocr-handoff";
import { useTranslation } from "@/contexts/i18n-context";
import { useToolProcessor } from "@/hooks/use-tool-processor";
import { format } from "@/lib/format";
import { useFileStore } from "@/stores/file-store";

export function PdfToWordSettings() {
  const { t } = useTranslation();
  const s = t.toolSettings["pdf-to-word"];
  const { files } = useFileStore();
  const { processFiles, processAllFiles, processing, error, progress } =
    useToolProcessor("pdf-to-word");

  const hasFile = files.length > 0;
  const hasMultiple = files.length > 1;

  const handleProcess = () => {
    const settings = {};
    if (hasMultiple) {
      processAllFiles(files, settings);
    } else {
      processFiles(files, settings);
    }
  };

  return (
    <div className="space-y-4">
      <p className="text-[10px] text-muted-foreground">{s.hint}</p>

      {error && <p className="text-xs text-destructive-ink">{error}</p>}
      <ScannedPdfOcrHandoff hint={s.scannedHint} label={s.runOcr} testId="pdf-to-word-run-ocr" />
      {/* A mixed batch reports the scan per file (#4199). */}
      <FailedScannedPdfOcrHandoff
        hint={s.scannedHint}
        label={s.runOcr}
        testId="pdf-to-word-run-ocr-failed"
      />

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
          data-testid="pdf-to-word-submit"
          onClick={handleProcess}
          disabled={!hasFile || processing}
          className="w-full py-2.5 rounded-lg bg-primary text-primary-foreground font-medium disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {hasMultiple ? format(s.submitBatch, { count: files.length }) : s.submit}
        </button>
      )}
    </div>
  );
}
