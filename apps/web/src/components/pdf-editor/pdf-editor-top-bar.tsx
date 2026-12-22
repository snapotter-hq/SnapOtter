import {
  ArrowLeft,
  FilePen,
  GitCompare,
  PanelLeft,
  PanelRight,
  Redo2,
  RotateCw,
  Undo2,
  X,
} from "lucide-react";
import type { ReactNode, RefObject } from "react";
import { useNavigate } from "react-router";
import { useTranslation } from "@/contexts/i18n-context";
import { formatShortcut } from "@/hooks/use-keyboard-shortcuts";
import { normalizeRotation } from "@/lib/pdf-editor/viewport-math";
import { cn } from "@/lib/utils";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { useCompareUi } from "./compare-store";
import { DocumentMenu } from "./document-menu";
import type { ViewportHandle } from "./document-viewport";
import { PageMarksMenu } from "./page-marks-menu";
import { ZoomControls } from "./zoom-controls";

interface BarButtonProps {
  testId: string;
  label: string;
  shortcut?: string;
  onClick: () => void;
  disabled?: boolean;
  pressed?: boolean;
  children: ReactNode;
}

export function BarButton({
  testId,
  label,
  shortcut,
  onClick,
  disabled,
  pressed,
  children,
}: BarButtonProps) {
  return (
    <button
      type="button"
      data-testid={testId}
      title={shortcut ? `${label} (${shortcut})` : label}
      aria-label={label}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "flex h-7 w-7 shrink-0 items-center justify-center rounded transition-colors",
        "text-muted-foreground hover:bg-muted hover:text-foreground",
        "disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent",
        pressed && "bg-muted text-foreground",
      )}
    >
      {children}
    </button>
  );
}

function Divider() {
  return <div aria-hidden="true" className="mx-1 h-4 w-px bg-border" />;
}

interface PdfEditorTopBarProps {
  viewport: RefObject<ViewportHandle | null>;
  onClose: () => void;
  /** Save and export controls (the save menu). */
  actions?: ReactNode;
}

export function PdfEditorTopBar({ viewport, onClose, actions }: PdfEditorTopBarProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const filename = usePdfEditorStore((s) => s.session?.filename ?? "");
  const dirty = usePdfEditorStore((s) => s.dirty);
  const canUndo = usePdfEditorStore((s) => s.canUndo);
  const canRedo = usePdfEditorStore((s) => s.canRedo);
  const undo = usePdfEditorStore((s) => s.undo);
  const redo = usePdfEditorStore((s) => s.redo);
  const viewRotation = usePdfEditorStore((s) => s.viewRotation);
  const setViewRotation = usePdfEditorStore((s) => s.setViewRotation);
  const panels = usePdfEditorStore((s) => s.panels);
  const setPanels = usePdfEditorStore((s) => s.setPanels);
  const openCompare = useCompareUi((s) => s.openCompare);

  return (
    <header
      data-testid="pe-topbar"
      className="flex h-11 shrink-0 select-none items-center gap-1 border-b border-border bg-background px-1.5"
    >
      <BarButton
        testId="pe-topbar-back"
        label={t.pdfEditor.toolbar.back}
        onClick={() => navigate("/")}
      >
        <ArrowLeft size={16} />
      </BarButton>
      <Divider />
      <BarButton
        testId="pe-topbar-panel-toggle"
        label={panels.left ? t.pdfEditor.toolbar.hidePanel : t.pdfEditor.toolbar.showPanel}
        pressed={panels.left !== null}
        onClick={() => setPanels({ left: panels.left ? null : "pages" })}
      >
        <PanelLeft size={16} />
      </BarButton>
      <div className="flex min-w-0 items-center gap-2 px-1.5">
        <FilePen size={15} className="shrink-0 text-primary" aria-hidden="true" />
        <span
          data-testid="pe-topbar-filename"
          className="truncate text-sm font-medium text-foreground"
          title={filename}
        >
          {filename}
        </span>
        {dirty && (
          <span
            data-testid="pe-topbar-dirty"
            aria-hidden="true"
            className="h-1.5 w-1.5 shrink-0 rounded-full bg-primary"
          />
        )}
      </div>
      <Divider />
      <BarButton
        testId="pe-topbar-undo"
        label={t.pdfEditor.toolbar.undo}
        shortcut={formatShortcut("mod+z")}
        disabled={!canUndo}
        onClick={undo}
      >
        <Undo2 size={16} />
      </BarButton>
      <BarButton
        testId="pe-topbar-redo"
        label={t.pdfEditor.toolbar.redo}
        shortcut={formatShortcut("mod+shift+z")}
        disabled={!canRedo}
        onClick={redo}
      >
        <Redo2 size={16} />
      </BarButton>
      <div className="flex-1" />
      <ZoomControls viewport={viewport} />
      <BarButton
        testId="pe-view-rotate"
        label={t.pdfEditor.toolbar.rotateView}
        onClick={() => setViewRotation(normalizeRotation(viewRotation + 90))}
      >
        <RotateCw size={16} />
      </BarButton>
      <BarButton testId="pe-compare-open" label={t.pdfEditor.compare.open} onClick={openCompare}>
        <GitCompare size={16} />
      </BarButton>
      <div className="flex-1" />
      <PageMarksMenu />
      <DocumentMenu />
      {actions}
      <BarButton
        testId="pe-topbar-properties-toggle"
        label={
          panels.properties
            ? t.pdfEditor.toolbar.hideProperties
            : t.pdfEditor.toolbar.showProperties
        }
        pressed={panels.properties}
        onClick={() => setPanels({ properties: !panels.properties })}
      >
        <PanelRight size={16} />
      </BarButton>
      <Divider />
      <BarButton testId="pe-topbar-close" label={t.pdfEditor.toolbar.close} onClick={onClose}>
        <X size={16} />
      </BarButton>
    </header>
  );
}
