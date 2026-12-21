import { ArrowLeft } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { PasswordDialog } from "@/components/pdf-editor/password-dialog";
import { PdfDocumentsProvider } from "@/components/pdf-editor/pdf-documents-context";
import { PdfEditorShell } from "@/components/pdf-editor/pdf-editor-shell";
import { PdfEditorWelcome } from "@/components/pdf-editor/pdf-editor-welcome";
import { usePdfOpen } from "@/components/pdf-editor/use-pdf-open";
import { useTranslation } from "@/contexts/i18n-context";
import { usePageTitle } from "@/hooks/use-page-title";
import { consumePdfEditorHandoff, type PdfEditorHandoff } from "@/lib/pdf-editor/handoff";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";

function WelcomeTopBar() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  return (
    <header className="flex h-11 shrink-0 items-center gap-2 border-b border-border bg-background px-1.5 pt-[env(safe-area-inset-top)]">
      <button
        type="button"
        data-testid="pe-topbar-back"
        aria-label={t.pdfEditor.toolbar.back}
        title={t.pdfEditor.toolbar.back}
        onClick={() => navigate("/")}
        className="flex h-8 w-8 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
      >
        <ArrowLeft size={16} />
      </button>
      <span className="text-sm font-medium text-foreground">{t.pdfEditor.title}</span>
    </header>
  );
}

export function PdfEditorPage() {
  const { t } = useTranslation();
  const session = usePdfEditorStore((s) => s.session);
  usePageTitle(session ? `${session.filename} - ${t.pdfEditor.title}` : t.pdfEditor.title);
  const { state, documents, open, submitPassword, retry, close } = usePdfOpen();
  const [confirmClose, setConfirmClose] = useState(false);

  // Kept in a ref so StrictMode's second mount reopens the same handoff.
  const handoffRef = useRef<PdfEditorHandoff | null>(null);
  useEffect(() => {
    const handoff = handoffRef.current ?? consumePdfEditorHandoff();
    if (!handoff) return;
    handoffRef.current = handoff;
    void open({ file: handoff.file, ...(handoff.fileId ? { fileId: handoff.fileId } : {}) });
  }, [open]);

  const requestClose = useCallback(() => {
    if (usePdfEditorStore.getState().dirty) setConfirmClose(true);
    else close();
  }, [close]);

  const ready = state.phase === "ready" && session !== null;

  return (
    <main
      id="main-content"
      tabIndex={-1}
      data-testid="pdf-editor-page"
      className="flex h-dvh flex-col overflow-hidden bg-background text-foreground outline-none"
    >
      {ready ? (
        <PdfDocumentsProvider value={documents}>
          <h1 className="sr-only">{t.pdfEditor.title}</h1>
          <PdfEditorShell onClose={requestClose} />
        </PdfDocumentsProvider>
      ) : (
        <>
          <WelcomeTopBar />
          <PdfEditorWelcome state={state} onOpen={open} onRetry={retry} onCancel={close} />
        </>
      )}
      {state.phase === "password" && (
        <PasswordDialog
          filename={state.filename}
          wrong={state.wrong}
          onSubmit={submitPassword}
          onCancel={close}
        />
      )}
      {confirmClose && (
        <ConfirmDialog
          title={t.pdfEditor.closeConfirm.title}
          body={t.pdfEditor.closeConfirm.body}
          confirmLabel={t.pdfEditor.closeConfirm.confirm}
          onConfirm={() => {
            setConfirmClose(false);
            close();
          }}
          onCancel={() => setConfirmClose(false)}
        />
      )}
    </main>
  );
}
