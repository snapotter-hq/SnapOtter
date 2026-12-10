import { Copy, FileText } from "lucide-react";
import { useEffect, useState } from "react";
import { CopyFeedback, useCopyNonce } from "@/components/common/copy-feedback";
import { useTranslation } from "@/contexts/i18n-context";
import { useTimeouts } from "@/hooks/use-timeouts";
import { copyToClipboard } from "@/lib/utils";
import { useFileStore } from "@/stores/file-store";
import { DocumentView } from "./document-view";

/**
 * Results panel for the OCR PDF tool: the original PDF on one side and the
 * extracted text on the other. A plain-text run outputs a .txt transcript, so
 * the PDF preview is forced to the input (inputOnly) and the text is fetched
 * from the processed download URL once OCR completes. A searchable-PDF run
 * outputs a PDF, and the panel previews that result instead (#1044).
 */
/**
 * Name of the result the store points at. Batch runs record `processedFilename`
 * (their bytes come from a ZIP and the URL is a blob), while a single run
 * records only the download URL, whose last path segment is the worker's
 * filename. Returns "" when neither identifies a file (#1044).
 */
export function ocrPdfResultName(
  processedFilename: string | null,
  processedUrl: string | null,
): string {
  if (processedFilename) return processedFilename;
  if (!processedUrl) return "";
  const last = processedUrl.split("?")[0]?.split("/").pop() ?? "";
  try {
    return decodeURIComponent(last);
  } catch {
    return last;
  }
}

export function OcrPdfView() {
  const { t } = useTranslation();
  const entry = useFileStore((s) => s.entries[s.selectedIndex]);
  const processedUrl = entry?.processedUrl ?? null;
  const status = entry?.status;

  // A searchable PDF result is the deliverable itself; fetching it as text
  // would render the PDF bytes. The viewer shows the processed document
  // instead, where the text layer can be selected (#1044).
  const isPdfResult = ocrPdfResultName(entry?.processedFilename ?? null, processedUrl)
    .toLowerCase()
    .endsWith(".pdf");

  const [text, setText] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [copyStatus, setCopyStatus] = useState<"copied" | "failed" | null>(null);
  const [copyNonce, bumpCopyNonce] = useCopyNonce();
  const later = useTimeouts();

  const ts = t.toolSettings["ocr-pdf"];

  useEffect(() => {
    if (!processedUrl || isPdfResult) {
      setText(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    fetch(processedUrl)
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error(String(r.status)))))
      .then((t) => {
        if (!cancelled) setText(t);
      })
      .catch(() => {
        if (!cancelled) setText(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [processedUrl, isPdfResult]);

  const copy = async () => {
    if (!text) return;
    // Falls back to execCommand on plain-http installs, where the async
    // Clipboard API does not exist (Sentry WEB-G).
    const ok = await copyToClipboard(text);
    setCopyStatus(ok ? "copied" : "failed");
    bumpCopyNonce();
    later(() => setCopyStatus(null), 1500, "copyStatus");
  };

  if (isPdfResult) {
    return (
      <div className="flex h-full w-full flex-col gap-2 overflow-hidden p-3">
        <span className="text-sm font-medium text-foreground">{ts.outputPdf}</span>
        <div className="min-h-0 flex-1 overflow-hidden rounded-lg border border-border">
          <DocumentView />
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full w-full flex-col gap-3 overflow-hidden p-3 lg:flex-row">
      {/* Original PDF */}
      <div className="min-h-0 flex-1 overflow-hidden rounded-lg border border-border">
        <DocumentView inputOnly />
      </div>

      {/* Extracted text */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-border">
        <div className="flex items-center justify-between border-b border-border px-3 py-2">
          <span className="text-sm font-medium text-foreground">
            {t.toolSettings["ocr-pdf-view"].extractedText}
          </span>
          {text != null && (
            <>
              <button
                type="button"
                onClick={copy}
                className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
              >
                <Copy className="h-3.5 w-3.5" />
                {copyStatus === "copied"
                  ? t.toolSettings["ocr-pdf-view"].copied
                  : copyStatus === "failed"
                    ? t.common.copyFailed
                    : t.common.copy}
              </button>
              <CopyFeedback status={copyStatus} nonce={copyNonce} />
            </>
          )}
        </div>
        <div className="min-h-0 flex-1 overflow-auto p-3">
          {loading ? (
            <p className="text-sm text-muted-foreground">
              {t.toolSettings["ocr-pdf-view"].loadingExtractedText}
            </p>
          ) : text != null ? (
            <pre className="whitespace-pre-wrap break-words font-mono text-xs text-foreground">
              {text || t.toolSettings["ocr-pdf-view"].noTextFound}
            </pre>
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
              <FileText className="h-8 w-8 text-muted-foreground" />
              <p className="max-w-xs text-sm text-muted-foreground">
                {status === "processing"
                  ? t.toolSettings["ocr-pdf-view"].extractingText
                  : t.toolSettings["ocr-pdf-view"].theExtractedTextWillAppear}
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
