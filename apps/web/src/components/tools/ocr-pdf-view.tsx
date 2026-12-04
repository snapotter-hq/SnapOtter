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
 * extracted text on the other. The tool's output is a .txt transcript, so the
 * PDF preview is forced to the input (inputOnly) and the text is fetched from
 * the processed download URL once OCR completes.
 */
export function OcrPdfView() {
  const { t } = useTranslation();
  const entry = useFileStore((s) => s.entries[s.selectedIndex]);
  const processedUrl = entry?.processedUrl ?? null;
  const status = entry?.status;

  const [text, setText] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [copyStatus, setCopyStatus] = useState<"copied" | "failed" | null>(null);
  const [copyNonce, bumpCopyNonce] = useCopyNonce();
  const later = useTimeouts();

  useEffect(() => {
    if (!processedUrl) {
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
  }, [processedUrl]);

  const copy = async () => {
    if (!text) return;
    // Falls back to execCommand on plain-http installs, where the async
    // Clipboard API does not exist (Sentry WEB-G).
    const ok = await copyToClipboard(text);
    setCopyStatus(ok ? "copied" : "failed");
    bumpCopyNonce();
    later(() => setCopyStatus(null), 1500, "copyStatus");
  };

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
