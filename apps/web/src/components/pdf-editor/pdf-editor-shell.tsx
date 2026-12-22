import { type ReactNode, useEffect, useRef, useState } from "react";
import { useMobile } from "@/hooks/use-mobile";
import { shouldIgnoreShortcut } from "@/lib/pdf-editor/keyboard";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { CertSignDialog } from "./cert-sign-dialog";
import { CommentPopup } from "./comment-popup";
import { useCommentStore } from "./comment-store";
import { useCommentAuthorSync } from "./comment-thread";
import { CompareView } from "./compare-view";
import { CropPrompt } from "./crop-prompt";
import { DocumentDialogs } from "./document-dialogs";
import { useDocumentUi } from "./document-ui-store";
import { DocumentViewport, type ViewportHandle } from "./document-viewport";
import { FindReplaceDialog } from "./find-replace-dialog";
import { FormFieldDialog } from "./form-field-dialog";
import { FormsBanner } from "./forms-banner";
import { ImageInsertInput } from "./image-insert-input";
import { InitialsDialog } from "./initials-dialog";
import { useLayersStore } from "./layers-store";
import { LeftPanel } from "./left-panel";
import { LinkDialog } from "./link-dialog";
import { MeasureScaleDialog } from "./measure-scale-dialog";
import { type MobileSheet, MobileToolBar } from "./mobile-tool-bar";
import { MobileTopBar } from "./mobile-top-bar";
import { ObjectContextMenu } from "./object-context-menu";
import { PageMarkDialogs } from "./page-marks-menu";
import { useEditorPaste } from "./paste";
import { PdfEditorTopBar } from "./pdf-editor-top-bar";
import { PropertiesPanel } from "./properties-panel";
import { useRedactSelection } from "./redaction-actions";
import { RedactionSaveWarning } from "./redaction-save-warning";
import { useRedactionUi } from "./redaction-store";
import { SaveWarnings } from "./save-warnings";
import { useSearchStore } from "./search-store";
import { SelectionAnnouncer } from "./selection-announcer";
import { SelectionPopover, useMarkupToolSelection } from "./selection-popover";
import { useSignUi } from "./sign-store";
import { SignatureDialog } from "./signature-dialog";
import { SignedCopyOpenConfirm, SignedSaveWarning } from "./signed-save-warning";
import { StatusBar } from "./status-bar";
import { ToolRail } from "./tool-rail";
import { useDrawShortcuts } from "./use-draw-shortcuts";
import { useFormShortcuts } from "./use-form-shortcuts";
import { useSelectionShortcuts } from "./use-selection-shortcuts";
import { useTextSearch } from "./use-text-search";
import "./pdf-editor.css";

/** Undo and redo from the keyboard, outside text fields (which keep their own undo). */
function useHistoryShortcuts() {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || shouldIgnoreShortcut(event)) {
        return;
      }
      const key = event.key.toLowerCase();
      const { undo, redo } = usePdfEditorStore.getState();
      if (key === "z" && !event.shiftKey) undo();
      else if ((key === "z" && event.shiftKey) || key === "y") redo();
      else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}

/**
 * Ctrl/Cmd+F opens the Search tab with its field focused; Ctrl/Cmd+H (and
 * Cmd+Option+F, as macOS keeps Cmd+H for hiding the app) opens find and
 * replace. Both take over the browser's own find, which cannot see edits.
 */
function useSearchShortcuts(openSearchPanel: () => void) {
  const openRef = useRef(openSearchPanel);
  openRef.current = openSearchPanel;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.defaultPrevented) return;
      if (document.querySelector('[aria-modal="true"]:not([hidden])')) return;
      const key = event.key.toLowerCase();
      const replace = (key === "h" && !event.altKey) || (event.code === "KeyF" && event.altKey);
      const find = key === "f" && !event.altKey && !event.shiftKey;
      if (replace) {
        event.preventDefault();
        useSearchStore.getState().openDialog();
      } else if (find) {
        event.preventDefault();
        openRef.current();
        useSearchStore.getState().requestFocus("panel");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}

function MobilePageIndicator() {
  const current = usePdfEditorStore((s) => s.currentPage);
  const total = usePdfEditorStore((s) => s.doc.pages.length);
  return (
    <div
      data-testid="pe-mobile-page-indicator"
      aria-hidden="true"
      className="pointer-events-none absolute start-1/2 top-2 z-10 -translate-x-1/2 rounded-full bg-foreground/80 px-2.5 py-0.5 text-xs tabular-nums text-background shadow rtl:translate-x-1/2"
    >
      {current + 1} / {total}
    </div>
  );
}

interface PdfEditorShellProps {
  onClose: () => void;
  /** Save and export controls for the top bar. */
  actions?: ReactNode;
  /** A notice above the document (draft recovery). */
  banner?: ReactNode;
}

/**
 * The open-document layout. Desktop: top bar, tool rail, side panel, viewport,
 * properties, status bar. Phone: compact top bar, full-width viewport, a
 * bottom bar opening sheets with the same tools and panels.
 */
export function PdfEditorShell({ onClose, actions, banner }: PdfEditorShellProps) {
  const isMobile = useMobile();
  const viewportRef = useRef<ViewportHandle | null>(null);
  const panels = usePdfEditorStore((s) => s.panels);
  const setPanels = usePdfEditorStore((s) => s.setPanels);
  const [sheet, setSheet] = useState<MobileSheet>(null);
  useHistoryShortcuts();
  useDrawShortcuts();
  useFormShortcuts();
  useSelectionShortcuts();
  useEditorPaste();
  useTextSearch();
  useMarkupToolSelection();
  useRedactSelection();
  useCommentAuthorSync();
  useEffect(() => () => useCommentStore.getState().reset(), []);
  useEffect(() => () => useSignUi.getState().reset(), []);
  useEffect(
    () => () => {
      useDocumentUi.getState().reset();
      useLayersStore.getState().reset();
    },
    [],
  );
  useEffect(() => () => useRedactionUi.getState().reset(), []);
  useSearchShortcuts(() => {
    setPanels({ left: "search" });
    if (isMobile) setSheet("panels");
  });
  const findReplaceOpen = useSearchStore((s) => s.dialogOpen);
  // The phone's sheets cover the page; the dialog needs the page in view.
  useEffect(() => {
    if (findReplaceOpen && isMobile) setSheet(null);
  }, [findReplaceOpen, isMobile]);

  if (isMobile) {
    return (
      <div data-testid="pe-shell" data-layout="mobile" className="flex min-h-0 flex-1 flex-col">
        <MobileTopBar onClose={onClose} actions={actions} onOpenPanels={() => setSheet("panels")} />
        {banner}
        <FormsBanner />
        <div className="relative min-h-0 flex-1 bg-muted/40">
          <DocumentViewport handleRef={viewportRef} compact />
          <MobilePageIndicator />
          <SaveWarnings viewport={viewportRef} />
          <CropPrompt />
          <FindReplaceDialog viewport={viewportRef} />
        </div>
        <MobileToolBar viewport={viewportRef} sheet={sheet} onSheetChange={setSheet} />
        <ObjectContextMenu />
        <SelectionPopover />
        <CommentPopup />
        <SelectionAnnouncer />
        <ImageInsertInput />
        <LinkDialog />
        <DocumentDialogs />
        <MeasureScaleDialog />
        <InitialsDialog />
        <FormFieldDialog />
        <SignatureDialog />
        <CertSignDialog />
        <SignedSaveWarning />
        <SignedCopyOpenConfirm />
        <RedactionSaveWarning />
        <CompareView />
        <PageMarkDialogs />
      </div>
    );
  }

  return (
    <div data-testid="pe-shell" data-layout="desktop" className="flex min-h-0 flex-1 flex-col">
      <PdfEditorTopBar viewport={viewportRef} onClose={onClose} actions={actions} />
      {banner}
      <FormsBanner />
      <div className="flex min-h-0 flex-1">
        <ToolRail />
        {panels.left && (
          <LeftPanel
            active={panels.left}
            onTabChange={(id) => setPanels({ left: id })}
            onClose={() => setPanels({ left: null })}
            onSelectPage={(index, y) => viewportRef.current?.goToPage(index, y)}
            className="w-60 shrink-0 border-e border-border"
          />
        )}
        <div className="relative min-w-0 flex-1 bg-muted/40">
          <DocumentViewport handleRef={viewportRef} />
          <SaveWarnings viewport={viewportRef} />
          <CropPrompt />
          <FindReplaceDialog viewport={viewportRef} />
        </div>
        {panels.properties && <PropertiesPanel className="w-64 shrink-0 border-s border-border" />}
      </div>
      <StatusBar viewport={viewportRef} />
      <ObjectContextMenu />
      <SelectionPopover />
      <CommentPopup />
      <SelectionAnnouncer />
      <ImageInsertInput />
      <LinkDialog />
      <DocumentDialogs />
      <MeasureScaleDialog />
      <InitialsDialog />
      <FormFieldDialog />
      <SignatureDialog />
      <CertSignDialog />
      <SignedSaveWarning />
      <SignedCopyOpenConfirm />
      <RedactionSaveWarning />
      <CompareView />
      <PageMarkDialogs />
    </div>
  );
}
