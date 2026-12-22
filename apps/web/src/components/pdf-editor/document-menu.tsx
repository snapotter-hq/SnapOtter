import {
  Bookmark,
  Droplets,
  FileCog,
  Hash,
  Layers,
  ListOrdered,
  type LucideIcon,
  PanelBottom,
  Paperclip,
  Settings2,
} from "lucide-react";
import { useTranslation } from "@/contexts/i18n-context";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { type DocumentDialog, useDocumentUi } from "./document-ui-store";
import { DropdownMenu } from "./dropdown-menu";
import { type PageMarkKind, usePageMarksStore } from "./page-marks-store";

interface DocumentMenuItem {
  id: string;
  icon: LucideIcon;
  label: (t: ReturnType<typeof useTranslation>["t"]) => string;
  run: (ctx: { openPanel: () => void }) => void;
  separatorBefore?: boolean;
}

function dialogItem(
  id: string,
  icon: LucideIcon,
  dialog: DocumentDialog,
  label: DocumentMenuItem["label"],
): DocumentMenuItem {
  return { id, icon, label, run: () => useDocumentUi.getState().openDialog(dialog) };
}

function panelItem(
  id: string,
  icon: LucideIcon,
  panel: "outline" | "attachments" | "layers",
  label: DocumentMenuItem["label"],
): DocumentMenuItem {
  return {
    id,
    icon,
    label,
    run: ({ openPanel }) => {
      usePdfEditorStore.getState().setPanels({ left: panel });
      openPanel();
    },
  };
}

function pageMarkItem(
  kind: PageMarkKind,
  icon: LucideIcon,
  label: DocumentMenuItem["label"],
  separatorBefore = false,
): DocumentMenuItem {
  return {
    id: kind,
    icon,
    label,
    separatorBefore,
    run: () => usePageMarksStore.getState().openDialog(kind),
  };
}

/** Document-level actions, in menu order. Later document tools append here. */
export const DOCUMENT_MENU_ITEMS: readonly DocumentMenuItem[] = [
  dialogItem("metadata", FileCog, "metadata", (t) => t.pdfEditor.documentTools.menu.metadata),
  dialogItem(
    "pageLabels",
    ListOrdered,
    "pageLabels",
    (t) => t.pdfEditor.documentTools.menu.pageLabels,
  ),
  panelItem("outline", Bookmark, "outline", (t) => t.pdfEditor.documentTools.menu.bookmarks),
  panelItem(
    "attachments",
    Paperclip,
    "attachments",
    (t) => t.pdfEditor.documentTools.menu.attachments,
  ),
  panelItem("layers", Layers, "layers", (t) => t.pdfEditor.documentTools.menu.layers),
  pageMarkItem("headerFooter", PanelBottom, (t) => t.pdfEditor.pageMarks.headerFooter, true),
  pageMarkItem("bates", Hash, (t) => t.pdfEditor.pageMarks.bates),
  pageMarkItem("watermark", Droplets, (t) => t.pdfEditor.pageMarks.watermark),
];

interface DocumentMenuProps {
  /** Phone layout: a touch-sized button, and panel items open the panels sheet. */
  compact?: boolean;
  /** Phone only: show the panels sheet. */
  onOpenPanels?: () => void;
}

export function DocumentMenu({ compact = false, onOpenPanels }: DocumentMenuProps) {
  const { t } = useTranslation();
  return (
    <DropdownMenu
      label={t.pdfEditor.documentTools.menu.label}
      toggleTestId="pe-document-menu-toggle"
      menuTestId="pe-document-menu"
      toggleIcon={<Settings2 size={compact ? 19 : 16} aria-hidden="true" />}
      toggleClassName={
        compact
          ? "flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-muted-foreground active:bg-muted"
          : "flex h-7 w-7 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground"
      }
      items={DOCUMENT_MENU_ITEMS.map((item) => ({
        id: item.id,
        testId: `pe-document-menu-${item.id}`,
        icon: item.icon,
        label: item.label(t),
        separatorBefore: item.separatorBefore,
        onSelect: () => item.run({ openPanel: () => onOpenPanels?.() }),
      }))}
    />
  );
}
