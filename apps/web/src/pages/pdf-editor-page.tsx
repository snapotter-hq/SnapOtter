import { ANALYTICS_EVENTS, type PdfEditorOpenedProperties } from "@snapotter/shared";
import { ArrowLeft } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate, useNavigationType } from "react-router";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { DraftBanner, DraftList } from "@/components/pdf-editor/draft-banner";
import { OcrBanner, type ReplaceBaseSource } from "@/components/pdf-editor/ocr-banner";
import { PasswordDialog } from "@/components/pdf-editor/password-dialog";
import {
  LoadInsertedPdfProvider,
  PdfDocumentsProvider,
} from "@/components/pdf-editor/pdf-documents-context";
import { PdfEditorShell } from "@/components/pdf-editor/pdf-editor-shell";
import { PdfEditorWelcome } from "@/components/pdf-editor/pdf-editor-welcome";
import { SaveMenu } from "@/components/pdf-editor/save-menu";
import { useDraftAutosave } from "@/components/pdf-editor/use-draft-autosave";
import { usePdfOpen } from "@/components/pdf-editor/use-pdf-open";
import { useTranslation } from "@/contexts/i18n-context";
import { useAuth } from "@/hooks/use-auth";
import { useMobile } from "@/hooks/use-mobile";
import { usePageTitle } from "@/hooks/use-page-title";
import { withAnalytics } from "@/lib/lazy-analytics";
import { registerDocumentOpener } from "@/lib/pdf-editor/document-opener";
import { type DraftRecord, deleteDraft, draftOwner, listDrafts } from "@/lib/pdf-editor/draft";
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
  const {
    state,
    documents,
    openedFile,
    open,
    submitPassword,
    retry,
    close,
    loadInsertedPdf,
    replaceBaseSource,
  } = usePdfOpen();
  const isMobile = useMobile();
  const [confirmClose, setConfirmClose] = useState(false);
  const [restoredKey, setRestoredKey] = useState<string | null>(null);
  const { userId } = useAuth();
  const owner = draftOwner(userId);
  const draft = useDraftAutosave({ file: openedFile, owner, restoredKey });
  const [drafts, setDrafts] = useState<DraftRecord[]>([]);

  const idle = state.phase === "idle";
  useEffect(() => {
    if (!idle) return;
    let cancelled = false;
    void listDrafts(owner).then((found) => {
      if (!cancelled) setDrafts(found);
    });
    return () => {
      cancelled = true;
    };
  }, [idle, owner]);

  // In-app navigation without a handoff is the nav link; a fresh load or reload is direct.
  const location = useLocation();
  const navigationType = useNavigationType();
  const mountSource: PdfEditorOpenedProperties["source"] =
    (location.state as { pdfEditorSource?: "tool" } | null)?.pdfEditorSource ??
    (navigationType === "PUSH" ? "nav" : "direct");
  const draftRestoredRef = useRef(false);
  const openedTrackedRef = useRef(false);

  const restoreDraft = useCallback(
    (record: DraftRecord) => {
      draftRestoredRef.current = true;
      setRestoredKey(record.key);
      const file = new File([record.file], record.filename, { type: "application/pdf" });
      void open({ file, ...(record.fileId ? { fileId: record.fileId } : {}), draft: record });
    },
    [open],
  );

  const discardListedDraft = useCallback((record: DraftRecord) => {
    setDrafts((list) => list.filter((d) => d.key !== record.key));
    void deleteDraft(record.key);
  }, []);

  // Kept in a ref so StrictMode's second mount reopens the same handoff.
  const handoffRef = useRef<PdfEditorHandoff | null>(null);
  const [pendingReplace, setPendingReplace] = useState<PdfEditorHandoff | null>(null);
  const openHandoff = useCallback(
    (handoff: PdfEditorHandoff) => {
      void open({ file: handoff.file, ...(handoff.fileId ? { fileId: handoff.fileId } : {}) });
    },
    [open],
  );
  useEffect(() => {
    const handoff = handoffRef.current ?? consumePdfEditorHandoff();
    if (!handoff) return;
    handoffRef.current = handoff;
    if (!handoff.replaceConfirmed && usePdfEditorStore.getState().dirty) {
      setPendingReplace(handoff);
      return;
    }
    openHandoff(handoff);
  }, [openHandoff]);

  // A signed copy opened from inside the editor replaces the document like a new pick.
  useEffect(
    () =>
      registerDocumentOpener((file) => {
        setRestoredKey(null);
        void open({ file });
      }),
    [open],
  );

  const { discard: discardDraft } = draft;
  /** Closing on purpose, clean or with changes thrown away, ends the draft too. */
  const closeDocument = useCallback(() => {
    discardDraft();
    setRestoredKey(null);
    close();
  }, [close, discardDraft]);

  // The OCR'd copy is a new file to the draft store: the open work's draft
  // of the original goes, and the work is drafted again against the new copy.
  // An older draft still on offer is left alone; it stays in the drafts list.
  const offeredDraft = draft.found;
  const replaceSource = useCallback<ReplaceBaseSource>(
    (bytes, inspect) =>
      replaceBaseSource(bytes, inspect, () => {
        if (!offeredDraft) discardDraft();
      }),
    [replaceBaseSource, discardDraft, offeredDraft],
  );

  const requestClose = useCallback(() => {
    if (usePdfEditorStore.getState().dirty) setConfirmClose(true);
    else closeDocument();
  }, [closeDocument]);

  const ready = state.phase === "ready" && session !== null;

  // Once per page visit, when a document first opens, so the source says how
  // the visit began and an abandoned welcome screen counts as nothing.
  useEffect(() => {
    if (!ready || openedTrackedRef.current) return;
    openedTrackedRef.current = true;
    const source: PdfEditorOpenedProperties["source"] = draftRestoredRef.current
      ? "draft"
      : handoffRef.current
        ? (handoffRef.current.source ?? "direct")
        : mountSource;
    withAnalytics(({ track }) => track(ANALYTICS_EVENTS.PDF_EDITOR_OPENED, { source }));
  }, [ready, mountSource]);

  return (
    <main
      id="main-content"
      tabIndex={-1}
      data-testid="pdf-editor-page"
      className="flex h-dvh flex-col overflow-hidden bg-background text-foreground outline-none"
    >
      {ready ? (
        <PdfDocumentsProvider value={documents}>
          <LoadInsertedPdfProvider value={loadInsertedPdf}>
            <h1 className="sr-only">{t.pdfEditor.title}</h1>
            <PdfEditorShell
              onClose={requestClose}
              actions={<SaveMenu compact={isMobile} />}
              banner={
                <>
                  {draft.found && (
                    <DraftBanner
                      draft={draft.found}
                      onRestore={() => {
                        if (!draft.found) return;
                        // A draft made from a local copy still versions the library
                        // file this document was opened from.
                        const fileId = draft.found.fileId ?? session?.fileId ?? null;
                        restoreDraft({ ...draft.found, fileId });
                      }}
                      onDiscard={draft.discardFound}
                    />
                  )}
                  <OcrBanner replaceSource={replaceSource} />
                </>
              }
            />
          </LoadInsertedPdfProvider>
        </PdfDocumentsProvider>
      ) : (
        <>
          <WelcomeTopBar />
          <PdfEditorWelcome
            state={state}
            onOpen={(request) => {
              setRestoredKey(null);
              void open(request);
            }}
            onRetry={retry}
            onCancel={close}
            footer={
              idle && (
                <DraftList
                  drafts={drafts}
                  onRestore={restoreDraft}
                  onDiscard={discardListedDraft}
                />
              )
            }
          />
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
      {pendingReplace && (
        <ConfirmDialog
          title={t.reviewPanel.replacePdfUnsaved.title}
          body={t.reviewPanel.replacePdfUnsaved.body}
          confirmLabel={t.reviewPanel.replacePdfUnsaved.confirm}
          onConfirm={() => {
            const handoff = pendingReplace;
            setPendingReplace(null);
            openHandoff(handoff);
          }}
          onCancel={() => {
            handoffRef.current = null;
            setPendingReplace(null);
          }}
        />
      )}
      {confirmClose && (
        <ConfirmDialog
          title={t.pdfEditor.closeConfirm.title}
          body={t.pdfEditor.closeConfirm.body}
          confirmLabel={t.pdfEditor.closeConfirm.confirm}
          onConfirm={() => {
            setConfirmClose(false);
            closeDocument();
          }}
          onCancel={() => setConfirmClose(false)}
        />
      )}
    </main>
  );
}
