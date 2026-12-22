import { ANALYTICS_EVENTS, type PdfEditorSavedProperties } from "@snapotter/shared";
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
import { type Encryption, withEncryption } from "@/lib/pdf-editor/export-options";
import { withoutDeadPageRefs } from "@/lib/pdf-editor/outline";
import { extractDocument } from "@/lib/pdf-editor/page-ops";
import { isSessionGone, withSessionRecovery } from "@/lib/pdf-editor/session-recovery";
import { type DigitalSignature, withDigitalSignature } from "@/lib/pdf-editor/signing";
import { saveResultToFiles } from "@/lib/save-result-to-files";
import { saveNoteCount, usePdfEditorStore } from "@/stores/pdf-editor-store";
import { confirmSaveWithRedactions } from "./redaction-store";
import { confirmSaveOverSignatures } from "./sign-store";

export type SaveAction = "save" | "library" | "download" | "print";

export interface SaveProgress {
  action: SaveAction;
  /** 0..100 once a queued save reports progress, null before. */
  percent: number | null;
}

export interface SaveOptions {
  /**
   * Sign the saved file with a certificate. It goes out with this one save
   * only: the store's document, its history and drafts never hold it.
   */
  digitalSignature?: DigitalSignature;
  /**
   * Password-protect the saved file. Like the signature it goes out with this
   * one save only; a later save is not protected unless asked again.
   */
  encrypt?: Encryption;
  /**
   * Download only these pages (an extract): the edits on them go along, the
   * document itself stays as it is and still counts as unsaved.
   */
  pageIds?: readonly string[];
}

export type SaveOutcome =
  | { status: "saved"; result: ApplyResult; filename: string }
  | { status: "failed"; error: unknown }
  | { status: "cancelled" };

/** The name the server gives the output, so the saved file matches it. */
export function editedFilename(filename: string): string {
  return `${filename.replace(/\.[^.]+$/, "")}_edited.pdf`;
}

/** One outcome per save attempt; a cancelled attempt reports nothing. */
function trackSaved(
  outcome: "ok" | "failed",
  destination: PdfEditorSavedProperties["destination"],
) {
  withAnalytics(({ track }) => track(ANALYTICS_EVENTS.PDF_EDITOR_SAVED, { outcome, destination }));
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
  let timer = window.setTimeout(cleanup, PRINT_URL_TTL_MS);
  frame.onload = () => {
    const win = frame.contentWindow;
    if (!win) return;
    win.addEventListener("afterprint", () => {
      window.clearTimeout(timer);
      // Some viewers fire afterprint before they have spooled the job.
      timer = window.setTimeout(cleanup, 1000);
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

  const run = useCallback(
    async (action: SaveAction, options: SaveOptions = {}): Promise<SaveOutcome> => {
      const cancelled = { status: "cancelled" } as const;
      if (!usePdfEditorStore.getState().session || usePdfEditorStore.getState().saving) {
        return cancelled;
      }
      if (!(await confirmSaveOverSignatures())) return cancelled;
      if (!(await confirmSaveWithRedactions())) return cancelled;
      const store = usePdfEditorStore.getState();
      const session = store.session;
      if (!session || store.saving) return cancelled;
      const signing = options.digitalSignature !== undefined;
      const destination: PdfEditorSavedProperties["destination"] = signing
        ? "signed"
        : action === "library" || action === "print"
          ? action
          : "download";
      // Both carry secrets typed into a dialog that reports the failure itself.
      const quietFailure = signing || options.encrypt !== undefined;
      const labels = tRef.current.pdfEditor.save;
      const controller = new AbortController();
      abortRef.current = controller;
      const doc = store.doc;
      const extract = options.pageIds ? extractDocument(doc, options.pageIds) : null;
      if (options.pageIds && !extract) return cancelled;
      const picked = withoutDeadPageRefs(extract ?? doc);
      const encrypted = options.encrypt ? withEncryption(picked, options.encrypt) : picked;
      const sent = options.digitalSignature
        ? withDigitalSignature(encrypted, options.digitalSignature)
        : encrypted;
      const filename = editedFilename(session.filename);
      // Saving to the library versions the file the PDF was opened from: the
      // server's "overwrite" mode adds a linked new version (the old one stays
      // in its history). Save and Download never touch the library.
      const libraryFileId = action === "library" ? session.fileId : null;
      store.setSaving(true);
      setProgress({ action, percent: null });
      const retry = { label: labels.retry, onClick: () => void run(action, options) };

      let result: ApplyResult;
      try {
        result = await withSessionRecovery(async (sessionId) => {
          const assetMap = await ensureAssetsUploaded(sessionId, sent, controller.signal);
          return applyEdits(sessionId, remapAssetIds(sent, assetMap), {
            ...(libraryFileId ? { fileId: libraryFileId, saveMode: "overwrite" as const } : {}),
            signal: controller.signal,
            onProgress: (percent) => setProgress({ action, percent }),
          });
        });
      } catch (err) {
        usePdfEditorStore.getState().setSaving(false);
        setProgress(null);
        // The server drops an uploaded certificate after any signing attempt.
        if (signing) forgetConsumedCertificates();
        if (isAbortError(err)) return cancelled;
        trackSaved("failed", destination);
        // A signing or protecting save reports in its own dialog, which keeps it open to retry.
        if (quietFailure) return { status: "failed", error: err };
        const message = isSessionGone(err)
          ? labels.sessionLost
          : `${labels.failed} ${pdfEditorErrorMessage(tRef.current, err)}`;
        toast.error(message, { id: "pdf-editor-save", action: retry });
        return { status: "failed", error: err };
      }
      forgetConsumedCertificates();
      const lastSave = {
        downloadUrl: result.downloadUrl,
        savedFileId: result.savedFileId,
        warnings: result.warnings,
        replaceSkipped: result.replaceSkipped,
        readOnlyFilled: result.readOnlyFilled,
      };
      {
        const latest = usePdfEditorStore.getState();
        latest.setLastSave(lastSave);
        latest.setSaving(false);
        if (saveNoteCount(lastSave) > 0) latest.setWarningsOpen(true);
      }

      // Only a save that reached its destination counts: a failed library
      // write leaves the work unsaved, with a retry.
      let delivered = false;
      let aborted = false;
      try {
        if (action === "print") {
          const res = await fetch(result.downloadUrl, { signal: controller.signal });
          if (!res.ok) throw new Error(`print fetch ${res.status}`);
          printPdfBlob(await res.blob());
        } else if (action === "library") {
          let failure: string | null = null;
          if (libraryFileId) {
            if (result.savedFileId && !result.autoSaveError) {
              // The next version chains on this one, the library's latest.
              usePdfEditorStore.getState().setSessionFileId(result.savedFileId);
            } else {
              failure = labels.libraryFailed;
            }
          } else {
            const saved = await saveResultToFiles({
              url: result.downloadUrl,
              filename,
              fileType: "application/pdf",
              toolId: "edit-pdf",
            });
            if (!saved.ok)
              failure = saved.failure === "quota" ? labels.libraryQuota : labels.libraryFailed;
          }
          if (failure) {
            toast.error(failure, { id: "pdf-editor-save", action: retry });
          } else {
            delivered = true;
            toast.success(labels.savedToLibrary, { id: "pdf-editor-save" });
          }
        } else {
          triggerDownload(result.downloadUrl, filename);
          withAnalytics((analytics) =>
            analytics.track(ANALYTICS_EVENTS.RESULT_DOWNLOADED, { tool_id: "edit-pdf" }),
          );
          delivered = true;
          toast.success(format(labels.saved, { filename }), { id: "pdf-editor-save" });
        }
      } catch (err) {
        aborted = isAbortError(err);
        if (!aborted) toast.error(labels.printFailed, { id: "pdf-editor-save" });
      } finally {
        setProgress(null);
      }
      if (!aborted) trackSaved(delivered ? "ok" : "failed", destination);
      const now = usePdfEditorStore.getState();
      // The document may have changed while the save ran; only what was sent is saved.
      if (delivered && !extract && now.doc === doc) now.markSaved(lastSave);
      return { status: "saved", result, filename };
    },
    [],
  );

  return { run, progress };
}
