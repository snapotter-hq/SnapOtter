import { NO_TEXT_LAYER_CODE, TOOLS } from "@snapotter/shared";
import { useNavigate } from "react-router";
import { type FileEntry, useFileStore } from "@/stores/file-store";

const OCR_TOOL = TOOLS.find((tool) => tool.id === "ocr-pdf");

interface ScannedPdfOcrHandoffProps {
  hint: string;
  label: string;
  testId: string;
}

function hasUnreadablePages(entry: FileEntry): boolean {
  const notes = entry.status === "completed" ? entry.resultNotes : null;
  return notes?.unreadablePages != null || notes?.partlyUnreadablePages != null;
}

/** This file failed inside a batch because the PDF has no text layer (#4199). */
function failedWithoutTextLayer(entry: FileEntry | undefined): boolean {
  return entry?.status === "failed" && entry.errorCode === NO_TEXT_LAYER_CODE;
}

/**
 * Moves the files that `keep` accepts into the OCR tool and drops the rest
 * from the store. The kept files stay loaded across the navigation
 * (`fromLibrary`), so OCR starts with them and nothing is uploaded until it runs.
 */
function useOcrHandoff() {
  const navigate = useNavigate();
  return (keep: (entry: FileEntry) => boolean) => {
    if (!OCR_TOOL) return;
    const { entries, removeFile, setError, undoProcessing } = useFileStore.getState();
    setError(null);
    for (let i = entries.length - 1; i >= 0; i--) {
      if (!keep(entries[i])) removeFile(i);
    }
    // A successful run leaves its result and batch zip on the kept files,
    // which the OCR page would otherwise show as its own finished result.
    undoProcessing();
    navigate(OCR_TOOL.route, { state: { fromLibrary: true } });
  };
}

function OcrHandoffButton({
  label,
  testId,
  onClick,
}: {
  label: string;
  testId: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      data-testid={testId}
      onClick={onClick}
      className="w-full py-2.5 rounded-lg border border-border font-medium hover:bg-muted"
    >
      {label}
    </button>
  );
}

/**
 * Offers OCR when the server refused a PDF for having no text layer. Renders
 * nothing for any other failure.
 */
export function ScannedPdfOcrHandoff({ hint, label, testId }: ScannedPdfOcrHandoffProps) {
  const { error, errorCode } = useFileStore();
  const handoffToOcr = useOcrHandoff();

  // A batch only carries the code when every file failed on it (the server
  // withholds it from a mixed batch), so the handoff never drags readable PDFs
  // into OCR (#4143).
  if (!OCR_TOOL || !error || errorCode !== NO_TEXT_LAYER_CODE) return null;

  return (
    <div className="space-y-2">
      <p className="text-xs text-muted-foreground">{hint}</p>
      <OcrHandoffButton label={label} testId={testId} onClick={() => handoffToOcr(() => true)} />
    </div>
  );
}

/**
 * Offers OCR for the scanned file a mixed batch failed and reported per file.
 * The run itself completed, so the server's code is on the entry rather than
 * the store error, which the all-scanned case uses (#4143, #4199). Only the
 * entries that failed for that reason go to OCR, so a batch's readable PDFs
 * stay out of it.
 */
export function FailedScannedPdfOcrHandoff({ hint, label, testId }: ScannedPdfOcrHandoffProps) {
  const { currentEntry, error, processing } = useFileStore();
  const handoffToOcr = useOcrHandoff();

  if (!OCR_TOOL || error || processing || !failedWithoutTextLayer(currentEntry)) {
    return null;
  }

  return (
    <div className="space-y-2">
      <p className="text-xs text-muted-foreground">{hint}</p>
      <OcrHandoffButton
        label={label}
        testId={testId}
        onClick={() => handoffToOcr(failedWithoutTextLayer)}
      />
    </div>
  );
}

/**
 * Offers OCR after a successful run whose current file had pages with no
 * readable text, or lines in an unmappable font (#5150). Only the files
 * flagged that way go to OCR, so the readable ones in a batch stay out of it,
 * the same rule as #4143. Hidden while a batch is still running, since the
 * handoff resets the store without cancelling that job.
 */
export function UnreadablePagesOcrHandoff({ label, testId }: { label: string; testId: string }) {
  const { currentEntry, processing } = useFileStore();
  const handoffToOcr = useOcrHandoff();

  if (!OCR_TOOL || processing || !currentEntry || !hasUnreadablePages(currentEntry)) return null;

  return (
    <OcrHandoffButton
      label={label}
      testId={testId}
      onClick={() => handoffToOcr(hasUnreadablePages)}
    />
  );
}
