import { ArrowLeft, GitCompare, Redo2, RotateCw, Undo2, X } from "lucide-react";
import type { ReactNode } from "react";
import { useNavigate } from "react-router";
import { useTranslation } from "@/contexts/i18n-context";
import { normalizeRotation } from "@/lib/pdf-editor/viewport-math";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { useCompareUi } from "./compare-store";
import { DocumentMenu } from "./document-menu";
import { PageMarksMenu } from "./page-marks-menu";

function TouchButton({
  testId,
  label,
  onClick,
  disabled,
  children,
}: {
  testId: string;
  label: string;
  onClick: () => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      data-testid={testId}
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-muted-foreground active:bg-muted disabled:opacity-40"
    >
      {children}
    </button>
  );
}

interface MobileTopBarProps {
  onClose: () => void;
  actions?: ReactNode;
  /** Show the panels sheet, for the document menu's panel entries. */
  onOpenPanels?: () => void;
}

export function MobileTopBar({ onClose, actions, onOpenPanels }: MobileTopBarProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const filename = usePdfEditorStore((s) => s.session?.filename ?? "");
  const canUndo = usePdfEditorStore((s) => s.canUndo);
  const canRedo = usePdfEditorStore((s) => s.canRedo);
  const undo = usePdfEditorStore((s) => s.undo);
  const redo = usePdfEditorStore((s) => s.redo);
  const viewRotation = usePdfEditorStore((s) => s.viewRotation);
  const setViewRotation = usePdfEditorStore((s) => s.setViewRotation);
  const openCompare = useCompareUi((s) => s.openCompare);

  return (
    <header
      data-testid="pe-topbar"
      className="flex shrink-0 items-center gap-0.5 border-b border-border bg-background px-1 pt-[env(safe-area-inset-top)]"
    >
      <TouchButton
        testId="pe-topbar-back"
        label={t.pdfEditor.toolbar.back}
        onClick={() => navigate("/")}
      >
        <ArrowLeft size={20} />
      </TouchButton>
      <span
        data-testid="pe-topbar-filename"
        className="min-w-0 flex-1 truncate px-1 text-sm font-medium text-foreground"
      >
        {filename}
      </span>
      <TouchButton
        testId="pe-topbar-undo"
        label={t.pdfEditor.toolbar.undo}
        onClick={undo}
        disabled={!canUndo}
      >
        <Undo2 size={19} />
      </TouchButton>
      <TouchButton
        testId="pe-topbar-redo"
        label={t.pdfEditor.toolbar.redo}
        onClick={redo}
        disabled={!canRedo}
      >
        <Redo2 size={19} />
      </TouchButton>
      <TouchButton
        testId="pe-view-rotate"
        label={t.pdfEditor.toolbar.rotateView}
        onClick={() => setViewRotation(normalizeRotation(viewRotation + 90))}
      >
        <RotateCw size={19} />
      </TouchButton>
      <TouchButton testId="pe-compare-open" label={t.pdfEditor.compare.open} onClick={openCompare}>
        <GitCompare size={19} />
      </TouchButton>
      <PageMarksMenu compact />
      <DocumentMenu compact onOpenPanels={onOpenPanels} />
      {actions}
      <TouchButton testId="pe-topbar-close" label={t.pdfEditor.toolbar.close} onClick={onClose}>
        <X size={20} />
      </TouchButton>
    </header>
  );
}
