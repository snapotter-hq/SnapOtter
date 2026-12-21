import {
  Bookmark,
  Layers,
  LayoutGrid,
  type LucideIcon,
  MessageSquare,
  Paperclip,
  Search,
  Signature,
  SquareX,
  X,
} from "lucide-react";
import { type KeyboardEvent, useRef } from "react";
import { useTranslation } from "@/contexts/i18n-context";
import { cn } from "@/lib/utils";
import { type PdfEditorLeftPanel, usePdfEditorStore } from "@/stores/pdf-editor-store";
import { AttachmentsPanel } from "./panels/attachments-panel";
import { LayersPanel } from "./panels/layers-panel";
import { OutlinePanel } from "./panels/outline-panel";
import { PagesPanel } from "./panels/pages-panel";
import { PanelEmpty } from "./panels/panel-empty";

export const LEFT_PANEL_TABS: readonly { id: PdfEditorLeftPanel; icon: LucideIcon }[] = [
  { id: "pages", icon: LayoutGrid },
  { id: "outline", icon: Bookmark },
  { id: "search", icon: Search },
  { id: "comments", icon: MessageSquare },
  { id: "attachments", icon: Paperclip },
  { id: "layers", icon: Layers },
  { id: "signatures", icon: Signature },
  { id: "redactions", icon: SquareX },
];

interface LeftPanelProps {
  active: PdfEditorLeftPanel;
  onTabChange: (id: PdfEditorLeftPanel) => void;
  onClose: () => void;
  /** Jump to a page by its position in doc.pages. */
  onSelectPage: (index: number) => void;
  className?: string;
}

/** Tabbed side panel: a desktop column, or the body of the mobile panels sheet. */
export function LeftPanel({
  active,
  onTabChange,
  onClose,
  onSelectPage,
  className,
}: LeftPanelProps) {
  const { t } = useTranslation();
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const labels = t.pdfEditor.panels;

  const selectBasePage = (baseIndex: number) => {
    const pages = usePdfEditorStore.getState().doc.pages;
    const index = pages.findIndex(
      (ref) => ref.kind === "source" && ref.source === "base" && ref.index === baseIndex,
    );
    if (index >= 0) onSelectPage(index);
  };

  const onTabKey = (event: KeyboardEvent, index: number) => {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    // Arrow keys follow reading direction.
    const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
    const next = (index + (rtl ? -step : step) + LEFT_PANEL_TABS.length) % LEFT_PANEL_TABS.length;
    onTabChange(LEFT_PANEL_TABS[next].id);
    tabRefs.current[next]?.focus();
  };

  return (
    <section
      aria-label={labels.label}
      data-testid="pe-left-panel"
      className={cn("flex min-h-0 flex-col bg-card", className)}
    >
      <div className="flex shrink-0 items-center border-b border-border px-1">
        <div role="tablist" aria-label={labels.label} className="flex flex-1 items-center">
          {LEFT_PANEL_TABS.map(({ id, icon: Icon }, index) => {
            const selected = id === active;
            return (
              <button
                key={id}
                ref={(el) => {
                  tabRefs.current[index] = el;
                }}
                type="button"
                role="tab"
                id={`pe-panel-tab-${id}`}
                aria-controls="pe-panel-body"
                aria-selected={selected}
                aria-label={labels[id]}
                title={labels[id]}
                tabIndex={selected ? 0 : -1}
                data-testid={`pe-panel-tab-${id}`}
                onClick={() => onTabChange(id)}
                onKeyDown={(event) => onTabKey(event, index)}
                className={cn(
                  "relative flex h-9 flex-1 items-center justify-center transition-colors",
                  selected ? "text-foreground" : "text-muted-foreground hover:text-foreground",
                )}
              >
                <Icon size={15} />
                {selected && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-1.5 bottom-0 h-0.5 rounded-full bg-primary"
                  />
                )}
              </button>
            );
          })}
        </div>
        <button
          type="button"
          data-testid="pe-panel-close"
          aria-label={labels.close}
          title={labels.close}
          onClick={onClose}
          className="ms-0.5 flex h-7 w-7 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <X size={14} />
        </button>
      </div>
      <h2 className="shrink-0 px-3 pt-2.5 pb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        {labels[active]}
      </h2>
      <div
        id="pe-panel-body"
        role="tabpanel"
        aria-labelledby={`pe-panel-tab-${active}`}
        className="min-h-0 flex-1"
      >
        {active === "pages" && <PagesPanel onSelectPage={onSelectPage} />}
        {active === "outline" && <OutlinePanel onSelectBasePage={selectBasePage} />}
        {active === "attachments" && <AttachmentsPanel />}
        {active === "layers" && <LayersPanel />}
        {(active === "search" ||
          active === "comments" ||
          active === "signatures" ||
          active === "redactions") && (
          <PanelEmpty testId={`pe-panel-${active}`}>{labels.notReady}</PanelEmpty>
        )}
      </div>
    </section>
  );
}
