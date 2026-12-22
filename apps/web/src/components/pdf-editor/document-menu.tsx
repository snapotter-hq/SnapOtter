import {
  Bookmark,
  FileCog,
  Hash,
  Layers,
  type LucideIcon,
  Paperclip,
  Settings2,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "@/contexts/i18n-context";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { type DocumentDialog, useDocumentUi } from "./document-ui-store";

interface DocumentMenuItem {
  id: string;
  icon: LucideIcon;
  label: (t: ReturnType<typeof useTranslation>["t"]) => string;
  run: (ctx: { openPanel: () => void }) => void;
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

/** Document-level actions, in menu order. Later document tools append here. */
export const DOCUMENT_MENU_ITEMS: readonly DocumentMenuItem[] = [
  dialogItem("metadata", FileCog, "metadata", (t) => t.pdfEditor.documentTools.menu.metadata),
  dialogItem("pageLabels", Hash, "pageLabels", (t) => t.pdfEditor.documentTools.menu.pageLabels),
  panelItem("outline", Bookmark, "outline", (t) => t.pdfEditor.documentTools.menu.bookmarks),
  panelItem(
    "attachments",
    Paperclip,
    "attachments",
    (t) => t.pdfEditor.documentTools.menu.attachments,
  ),
  panelItem("layers", Layers, "layers", (t) => t.pdfEditor.documentTools.menu.layers),
];

interface DocumentMenuProps {
  /** Phone layout: a touch-sized button, and panel items open the panels sheet. */
  compact?: boolean;
  /** Phone only: show the panels sheet. */
  onOpenPanels?: () => void;
}

export function DocumentMenu({ compact = false, onOpenPanels }: DocumentMenuProps) {
  const { t } = useTranslation();
  const label = t.pdfEditor.documentTools.menu.label;
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: PointerEvent) => {
      if (!wrapRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={wrapRef} className="relative">
      <button
        type="button"
        data-testid="pe-document-menu-toggle"
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={
          compact
            ? "flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-muted-foreground active:bg-muted"
            : "flex h-7 w-7 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground"
        }
      >
        <Settings2 size={compact ? 19 : 16} aria-hidden="true" />
      </button>
      {open && (
        <div
          role="menu"
          data-testid="pe-document-menu"
          className="absolute end-0 top-full z-50 mt-1 min-w-[13rem] rounded-md border border-border bg-card py-1 shadow-lg"
        >
          {DOCUMENT_MENU_ITEMS.map(({ id, icon: Icon, label: itemLabel, run }) => (
            <button
              key={id}
              type="button"
              role="menuitem"
              data-testid={`pe-document-menu-${id}`}
              onClick={() => {
                setOpen(false);
                run({ openPanel: () => onOpenPanels?.() });
              }}
              className="flex w-full items-center gap-2.5 px-3 py-2 text-start text-sm text-foreground hover:bg-muted"
            >
              <Icon size={15} className="text-muted-foreground" aria-hidden="true" />
              {itemLabel(t)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
