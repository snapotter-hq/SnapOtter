import type { InspectResult } from "@snapotter/shared";
import { LoaderCircle, ScanText, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { useTranslation } from "@/contexts/i18n-context";
import { getSource, isAbortError, runOcr } from "@/lib/pdf-editor/api";
import { pdfEditorErrorMessage } from "@/lib/pdf-editor/error-messages";
import {
  defaultOcrLanguage,
  OCR_LANGUAGES,
  type OcrLanguage,
  type OcrRun,
  showOcrBanner,
} from "@/lib/pdf-editor/ocr";
import { withSessionRecovery } from "@/lib/pdf-editor/session-recovery";
import { cn } from "@/lib/utils";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";

/** Swap the base PDF for the session's OCR'd copy (usePdfOpen.replaceBaseSource). */
export type ReplaceBaseSource = (bytes: Uint8Array, inspect: InspectResult) => Promise<void>;

/**
 * Shown above a scanned PDF: pick the text language and "Make editable" runs
 * OCR on the server, which rewrites the session's source with an invisible
 * text layer. The editor then reloads that source, so Edit text, search and
 * selection work on the scanned pages.
 */
export function OcrBanner({ replaceSource }: { replaceSource: ReplaceBaseSource }) {
  const { t, locale } = useTranslation();
  const labels = t.pdfEditor.ocr;
  const document = usePdfEditorStore((s) => s.inspect.document);
  const [dismissed, setDismissed] = useState(false);
  const [language, setLanguage] = useState<OcrLanguage>(() => defaultOcrLanguage(locale));
  const [run, setRun] = useState<OcrRun>({ phase: "idle" });
  const abortRef = useRef<AbortController | null>(null);
  const tRef = useRef(t);
  tRef.current = t;

  useEffect(() => () => abortRef.current?.abort(), []);

  const running = run.phase === "running";
  if (!running && !showOcrBanner(document, dismissed)) return null;

  const start = async () => {
    const controller = new AbortController();
    abortRef.current = controller;
    setRun({ phase: "running", percent: null });
    try {
      const { bytes, inspect } = await withSessionRecovery(async (sessionId) => {
        const result = await runOcr(sessionId, language, {
          signal: controller.signal,
          onProgress: (percent) => {
            if (!controller.signal.aborted) setRun({ phase: "running", percent });
          },
        });
        return { bytes: await getSource(sessionId, controller.signal), inspect: result.inspect };
      });
      if (controller.signal.aborted) return;
      await replaceSource(bytes, inspect);
      setRun({ phase: "idle" });
      toast.success(tRef.current.pdfEditor.ocr.done, { id: "pdf-editor-ocr-done" });
    } catch (err) {
      if (controller.signal.aborted || isAbortError(err)) {
        setRun({ phase: "idle" });
        return;
      }
      setRun({ phase: "error", message: pdfEditorErrorMessage(tRef.current, err) });
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
    }
  };

  const percent = run.phase === "running" ? run.percent : null;

  return (
    <div
      role="status"
      data-testid="pe-ocr-banner"
      data-phase={run.phase}
      className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-border bg-primary/5 px-3 py-2 text-xs"
    >
      {running ? (
        <LoaderCircle size={14} className="shrink-0 animate-spin text-primary" aria-hidden="true" />
      ) : (
        <ScanText size={14} className="shrink-0 text-primary" aria-hidden="true" />
      )}
      {running ? (
        <>
          <span className="text-foreground">{labels.running}</span>
          <div
            role="progressbar"
            data-testid="pe-ocr-progress"
            aria-label={labels.running}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent ?? undefined}
            className="h-1.5 min-w-16 flex-1 overflow-hidden rounded-full bg-muted"
          >
            <div
              className={cn(
                "h-full rounded-full bg-primary transition-[width] duration-200",
                percent === null && "w-1/3 animate-pulse",
              )}
              style={percent === null ? undefined : { width: `${Math.max(4, percent)}%` }}
            />
          </div>
          <button
            type="button"
            data-testid="pe-ocr-cancel"
            onClick={() => abortRef.current?.abort()}
            className="rounded border border-border px-2 py-0.5 text-foreground hover:bg-muted"
          >
            {t.common.cancel}
          </button>
        </>
      ) : (
        <>
          <span className="min-w-0 flex-1 text-foreground">
            {run.phase === "error" ? (
              <span data-testid="pe-ocr-error" className="text-destructive-ink">
                {run.message}
              </span>
            ) : (
              labels.banner
            )}
          </span>
          <select
            data-testid="pe-ocr-language"
            aria-label={labels.language}
            title={labels.language}
            value={language}
            onChange={(event) => setLanguage(event.target.value as OcrLanguage)}
            className="h-6 rounded border border-border bg-background px-1 text-xs text-foreground"
          >
            {OCR_LANGUAGES.map((code) => (
              <option key={code} value={code}>
                {labels.languages[code]}
              </option>
            ))}
          </select>
          <button
            type="button"
            data-testid="pe-ocr-start"
            onClick={() => setRun({ phase: "confirm" })}
            className="rounded bg-primary px-2 py-0.5 font-medium text-primary-foreground hover:bg-primary/90"
          >
            {run.phase === "error" ? labels.retry : labels.makeEditable}
          </button>
          <button
            type="button"
            data-testid="pe-ocr-banner-close"
            aria-label={labels.dismiss}
            title={labels.dismiss}
            onClick={() => setDismissed(true)}
            className="flex h-6 w-6 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <X size={14} />
          </button>
        </>
      )}
      {run.phase === "confirm" && (
        <ConfirmDialog
          title={labels.confirmTitle}
          body={labels.confirmBody}
          confirmLabel={labels.confirm}
          confirmTone="primary"
          onConfirm={() => void start()}
          onCancel={() => setRun({ phase: "idle" })}
        />
      )}
    </div>
  );
}
