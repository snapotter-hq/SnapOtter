import { ANALYTICS_EVENTS } from "@snapotter/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useTranslation } from "@/contexts/i18n-context";
import { triggerDownload } from "@/lib/download";
import { format } from "@/lib/format";
import { withAnalytics } from "@/lib/lazy-analytics";
import { type ApplyResult, applyEdits, isAbortError } from "@/lib/pdf-editor/api";
import {
  ensureAssetsUploaded,
  forgetConsumedCertificates,
  remapAssetIds,
} from "@/lib/pdf-editor/assets";
import { pdfEditorErrorMessage } from "@/lib/pdf-editor/error-messages";
import { isSessionGone, withSessionRecovery } from "@/lib/pdf-editor/session-recovery";
import { saveResultToFiles } from "@/lib/save-result-to-files";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";

export type SaveAction = "save" | "library" | "download" | "print";

export interface SaveProgress {
  action: SaveAction;
  /** 0..100 once a queued save reports progress, null before. */
  percent: number | null;
}

/** The name the server gives the output, so the saved file matches it. */
export function editedFilename(filename: string): string {
  return `${filename.replace(/\.[^.]+$/, "")}_edited.pdf`;
}

/** How long the print copy's object URL outlives the print dialog opening. */
const PRINT_URL_TTL_MS = 60_000;

/**
 * Print a PDF from a hidden iframe. The browser's own PDF viewer renders it,
 * so print layout matches the saved file. The iframe and its URL go once the
 * dialog closes, or after a minute where afterprint never fires.
 */
export function printPdfBlob(blob: Blob): HTMLIFrameElement {
  const url = URL.createObjectURL(new Blob([blob], { type: "application/pdf" }));
  const frame = document.createElement("iframe");
  frame.dataset.testid = "pe-print-frame";
  frame.setAttribute("aria-hidden", "true");
  frame.tabIndex = -1;
  frame.style.cssText = "position:fixed;inset-inline-end:0;bottom:0;width:0;height:0;border:0;";
  let done = false;
  const cleanup = () => {
    if (done) return;
    done = true;
    URL.revokeObjectURL(url);
    frame.remove();
  };
  const timer = window.setTimeout(cleanup, PRINT_URL_TTL_MS);
  frame.onload = () => {
    const win = frame.contentWindow;
    if (!win) return;
    win.addEventListener("afterprint", () => {
      window.clearTimeout(timer);
      // Some viewers fire afterprint before they have spooled the job.
      window.setTimeout(cleanup, 1000);
    });
    try {
      win.focus();
      win.print();
    } catch {
      // A viewer that refuses scripted print leaves the frame to the timer.
    }
  };
  frame.src = url;
  document.body.appendChild(frame);
  return frame;
}

/**
 * Save, download, save to library and print. Each applies the current edit
 * document on the server, recreating the session once if it expired.
 */
export function usePdfSave() {
  const { t } = useTranslation();
  const tRef = useRef(t);
  tRef.current = t;
  const [progress, setProgress] = useState<SaveProgress | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => () => abortRef.current?.abort(), []);

  const run = useCallback(async (action: SaveAction): Promise<void> => {
    const store = usePdfEditorStore.getState();
    const session = store.session;
    if (!session || store.saving) return;
    const labels = tRef.current.pdfEditor.save;
    const controller = new AbortController();
    abortRef.current = controller;
    const doc = store.doc;
    const filename = editedFilename(session.filename);
    // Only a PDF opened from the library has a file to save next to.
    const toLibraryFile = action === "save" || action === "library" ? session.fileId : null;
    store.setSaving(true);
    setProgress({ action, percent: null });

    let result: ApplyResult;
    try {
      result = await withSessionRecovery(async (sessionId) => {
        const assetMap = await ensureAssetsUploaded(sessionId, doc, controller.signal);
        return applyEdits(sessionId, remapAssetIds(doc, assetMap), {
          ...(toLibraryFile ? { fileId: toLibraryFile, saveMode: "new" as const } : {}),
          signal: controller.signal,
          onProgress: (percent) => setProgress({ action, percent }),
        });
      });
    } catch (err) {
      usePdfEditorStore.getState().setSaving(false);
      setProgress(null);
      if (isAbortError(err)) return;
      const message = isSessionGone(err)
        ? labels.sessionLost
        : `${labels.failed} ${pdfEditorErrorMessage(tRef.current, err)}`;
      toast.error(message, {
        id: "pdf-editor-save",
        action: { label: labels.retry, onClick: () => void run(action) },
      });
      return;
    }
    forgetConsumedCertificates();
    const lastSave = {
      downloadUrl: result.downloadUrl,
      savedFileId: result.savedFileId,
      warnings: result.warnings,
    };
    const latest = usePdfEditorStore.getState();
    // The document may have changed while the save ran; only what was sent is saved.
    if (action === "print" || latest.doc !== doc) latest.setLastSave(lastSave);
    else latest.markSaved(lastSave);
    latest.setSaving(false);
    if (result.warnings.length > 0) latest.setWarningsOpen(true);

    try {
      if (action === "print") {
        const res = await fetch(result.downloadUrl, { signal: controller.signal });
        if (!res.ok) throw new Error(`print fetch ${res.status}`);
        printPdfBlob(await res.blob());
      } else if (action === "library" && !toLibraryFile) {
        const saved = await saveResultToFiles({
          url: result.downloadUrl,
          filename,
          fileType: "application/pdf",
          toolId: "edit-pdf",
        });
        if (saved.ok) toast.success(labels.savedToLibrary, { id: "pdf-editor-save" });
        else
          toast.error(saved.failure === "quota" ? labels.libraryQuota : labels.libraryFailed, {
            id: "pdf-editor-save",
          });
      } else {
        if (action !== "library") {
          triggerDownload(result.downloadUrl, filename);
          withAnalytics((analytics) =>
            analytics.track(ANALYTICS_EVENTS.RESULT_DOWNLOADED, { tool_id: "edit-pdf" }),
          );
        }
        if (toLibraryFile && result.autoSaveError) {
          toast.error(labels.libraryFailed, { id: "pdf-editor-save" });
        } else if (toLibraryFile && action === "library") {
          toast.success(labels.savedToLibrary, { id: "pdf-editor-save" });
        } else {
          toast.success(format(labels.saved, { filename }), { id: "pdf-editor-save" });
        }
      }
    } catch (err) {
      if (!isAbortError(err)) toast.error(labels.printFailed, { id: "pdf-editor-save" });
    } finally {
      setProgress(null);
    }
  }, []);

  return { run, progress };
}
