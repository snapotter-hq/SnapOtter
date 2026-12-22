import { LayoutGrid, MoveHorizontal, PanelBottom, SlidersHorizontal } from "lucide-react";
import type { ReactNode, RefObject } from "react";
import { BottomSheet } from "@/components/common/bottom-sheet";
import { useTranslation } from "@/contexts/i18n-context";
import { cn } from "@/lib/utils";
import { type PdfEditorLeftPanel, usePdfEditorStore } from "@/stores/pdf-editor-store";
import type { ViewportHandle } from "./document-viewport";
import { LeftPanel } from "./left-panel";
import { PropertiesPanel } from "./properties-panel";
import { TOOL_GROUPS } from "./tool-groups";
import { useToolLabel } from "./tool-rail";

export type MobileSheet = "tools" | "panels" | "properties" | null;

function BarItem({
  testId,
  label,
  onClick,
  active,
  children,
}: {
  testId: string;
  label: string;
  onClick: () => void;
  active?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      data-testid={testId}
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "flex min-h-12 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-lg px-1 py-1 text-[11px] active:bg-muted",
        active ? "text-primary-ink" : "text-muted-foreground",
      )}
    >
      {children}
      <span className="max-w-full truncate">{label}</span>
    </button>
  );
}

interface MobileToolBarProps {
  viewport: RefObject<ViewportHandle | null>;
  sheet: MobileSheet;
  onSheetChange: (sheet: MobileSheet) => void;
}

/**
 * Phone chrome under the viewport: a bottom bar opening sheets for the tools
 * (the same groups as the desktop rail), the side panels and properties.
 */
export function MobileToolBar({ viewport, sheet, onSheetChange }: MobileToolBarProps) {
  const { t } = useTranslation();
  const toolLabel = useToolLabel();
  const tool = usePdfEditorStore((s) => s.tool);
  const setTool = usePdfEditorStore((s) => s.setTool);
  const leftPanel = usePdfEditorStore((s) => s.panels.left);
  const setPanels = usePdfEditorStore((s) => s.setPanels);
  const activeTab: PdfEditorLeftPanel = leftPanel ?? "pages";
  const ActiveIcon =
    TOOL_GROUPS.flatMap((g) => g.tools).find((entry) => entry.id === tool)?.icon ?? LayoutGrid;

  const openPanel = (id: PdfEditorLeftPanel) => {
    setPanels({ left: id });
    onSheetChange("panels");
  };

  return (
    <>
      <nav
        aria-label={t.pdfEditor.tools.railLabel}
        data-testid="pe-mobile-bar"
        className="flex shrink-0 items-stretch gap-1 border-t border-border bg-background px-2 pt-1 pb-[max(0.25rem,env(safe-area-inset-bottom))]"
      >
        <BarItem
          testId="pe-mobile-tools"
          label={toolLabel(tool)}
          active={sheet === "tools"}
          onClick={() => onSheetChange(sheet === "tools" ? null : "tools")}
        >
          <ActiveIcon size={20} />
        </BarItem>
        <BarItem
          testId="pe-mobile-pages"
          label={t.pdfEditor.mobile.pages}
          active={sheet === "panels" && activeTab === "pages"}
          onClick={() => openPanel("pages")}
        >
          <LayoutGrid size={20} />
        </BarItem>
        <BarItem
          testId="pe-mobile-panels"
          label={t.pdfEditor.mobile.panels}
          active={sheet === "panels" && activeTab !== "pages"}
          onClick={() => openPanel(activeTab === "pages" ? "outline" : activeTab)}
        >
          <PanelBottom size={20} />
        </BarItem>
        <BarItem
          testId="pe-mobile-properties"
          label={t.pdfEditor.mobile.properties}
          active={sheet === "properties"}
          onClick={() => onSheetChange(sheet === "properties" ? null : "properties")}
        >
          <SlidersHorizontal size={20} />
        </BarItem>
        <BarItem
          testId="pe-mobile-fit"
          label={t.pdfEditor.mobile.fitWidth}
          onClick={() => viewport.current?.fit("width")}
        >
          <MoveHorizontal size={20} />
        </BarItem>
      </nav>

      <BottomSheet
        open={sheet === "tools"}
        onClose={() => onSheetChange(null)}
        title={t.pdfEditor.mobile.tools}
      >
        <div
          data-testid="pe-tool-sheet"
          className="flex flex-col gap-4 pb-[env(safe-area-inset-bottom)]"
        >
          {TOOL_GROUPS.map((group) => (
            <section key={group.id} aria-label={t.pdfEditor.tools.groups[group.id]}>
              <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                {t.pdfEditor.tools.groups[group.id]}
              </h3>
              <div className="grid grid-cols-4 gap-1.5">
                {group.tools.map(({ id, icon: Icon }) => {
                  const active = id === tool;
                  return (
                    <button
                      key={id}
                      type="button"
                      data-testid={`pe-tool-${id}`}
                      data-tool={id}
                      data-active={active ? "true" : "false"}
                      aria-pressed={active}
                      onClick={() => {
                        setTool(id, { userInitiated: true });
                        onSheetChange(null);
                      }}
                      className={cn(
                        "flex min-h-16 flex-col items-center justify-center gap-1 rounded-xl border px-1 py-2 text-[11px] leading-tight",
                        active
                          ? "border-primary bg-primary/10 text-foreground"
                          : "border-border text-muted-foreground active:bg-muted",
                      )}
                    >
                      <Icon size={20} className={active ? "text-primary" : undefined} />
                      <span className="line-clamp-2 text-center">{toolLabel(id)}</span>
                    </button>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      </BottomSheet>

      <BottomSheet open={sheet === "panels"} onClose={() => onSheetChange(null)} maxHeight="92dvh">
        <LeftPanel
          active={activeTab}
          onTabChange={(id) => setPanels({ left: id })}
          onClose={() => onSheetChange(null)}
          onSelectPage={(index, y) => {
            viewport.current?.goToPage(index, y);
            onSheetChange(null);
          }}
          className="-mx-4 h-[80dvh] bg-background"
        />
      </BottomSheet>

      <BottomSheet
        open={sheet === "properties"}
        onClose={() => onSheetChange(null)}
        maxHeight="70dvh"
      >
        <PropertiesPanel className="-mx-4 bg-background pb-[env(safe-area-inset-bottom)]" />
      </BottomSheet>
    </>
  );
}
