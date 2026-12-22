// apps/web/src/components/editor/editor-right-panel.tsx
import { ChevronRight } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "@/contexts/i18n-context";
import { cn } from "@/lib/utils";
import { useEditorStore } from "@/stores/editor-store";
import { AdjustmentsPanel } from "./panels/adjustments-panel";
import { ColorPanel } from "./panels/color-panel";
import { HistoryPanel } from "./panels/history-panel";
import { LayersPanel } from "./panels/layers-panel";
import { NavigatorPanel } from "./panels/navigator-panel";

const TABS = [
  { id: "layers" as const },
  { id: "adjustments" as const },
  { id: "history" as const },
];

// The panel is user-resizable so it never has to consume a fixed, excessive
// share of the viewport (issue #258). Width persists across reloads.
const MIN_PANEL_WIDTH = 240;
const MAX_PANEL_WIDTH = 480;
const DEFAULT_PANEL_WIDTH = 280;
const PANEL_WIDTH_STORAGE_KEY = "snapotter-editor-right-panel-width";

function clampPanelWidth(w: number): number {
  return Math.max(MIN_PANEL_WIDTH, Math.min(MAX_PANEL_WIDTH, w));
}

export function EditorRightPanel() {
  const { t } = useTranslation();
  const visible = useEditorStore((s) => s.rightPanelVisible);
  const activeTab = useEditorStore((s) => s.rightPanelTab);
  const setTab = useEditorStore((s) => s.setRightPanelTab);
  const togglePanel = useEditorStore((s) => s.toggleRightPanel);
  const sourceImageUrl = useEditorStore((s) => s.sourceImageUrl);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const tabLabels: Record<(typeof TABS)[number]["id"], string> = {
    layers: t.editor.panels.tabs.layers,
    adjustments: t.editor.panels.tabs.adjustments,
    history: t.editor.panels.tabs.history,
  };

  const [width, setWidth] = useState<number>(() => {
    if (typeof window === "undefined") return DEFAULT_PANEL_WIDTH;
    try {
      const stored = Number(window.localStorage.getItem(PANEL_WIDTH_STORAGE_KEY));
      return stored > 0 ? clampPanelWidth(stored) : DEFAULT_PANEL_WIDTH;
    } catch {
      return DEFAULT_PANEL_WIDTH;
    }
  });

  useEffect(() => {
    try {
      window.localStorage.setItem(PANEL_WIDTH_STORAGE_KEY, String(width));
    } catch {
      // Storage blocked or full
    }
  }, [width]);

  const handleResizeStart = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      const startX = e.clientX;
      const startWidth = width;
      // Panel is anchored to the inline end, so dragging toward the canvas
      // widens it: left normally, right in a right-to-left language.
      const direction = document.documentElement.dir === "rtl" ? -1 : 1;
      const onMove = (me: MouseEvent) =>
        setWidth(clampPanelWidth(startWidth + direction * (startX - me.clientX)));
      const onUp = () => {
        document.removeEventListener("mousemove", onMove);
        document.removeEventListener("mouseup", onUp);
        document.body.style.cursor = "";
        document.body.style.userSelect = "";
      };
      document.addEventListener("mousemove", onMove);
      document.addEventListener("mouseup", onUp);
      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";
    },
    [width],
  );

  const focusTab = useCallback(
    (index: number) => {
      const wrappedIndex = (index + TABS.length) % TABS.length;
      setTab(TABS[wrappedIndex].id);
      tabRefs.current[wrappedIndex]?.focus();
    },
    [setTab],
  );

  const handleTabKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
      let targetIndex: number | undefined;
      if (event.key === "ArrowRight") targetIndex = index + 1;
      else if (event.key === "ArrowLeft") targetIndex = index - 1;
      else if (event.key === "Home") targetIndex = 0;
      else if (event.key === "End") targetIndex = TABS.length - 1;
      if (targetIndex === undefined) return;

      event.preventDefault();
      event.stopPropagation();
      focusTab(targetIndex);
    },
    [focusTab],
  );

  if (!visible) {
    return (
      <button
        type="button"
        onClick={togglePanel}
        className="flex items-center justify-center w-6 bg-card border-s border-border"
        aria-label={t.a11y.expandPanel}
      >
        <ChevronRight size={14} className="text-muted-foreground rotate-180 rtl:rotate-0" />
      </button>
    );
  }

  return (
    <div
      className="relative flex flex-col bg-card border-s border-border shrink-0"
      style={{ width }}
    >
      {/* Drag handle on the inner edge to resize the panel. Mouse-only, matching
          the editor's other drag handles (rulers, navigator viewport). */}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: mouse-only resize handle */}
      <div
        onMouseDown={handleResizeStart}
        className="absolute -start-0.5 top-0 bottom-0 z-20 w-1 cursor-col-resize hover:bg-primary/40 transition-colors"
        data-testid="right-panel-resize-handle"
      />

      {/* Navigator always visible when image loaded */}
      {sourceImageUrl && <NavigatorPanel />}

      {/* Tabs */}
      <div className="flex items-center border-b border-border">
        <div className="flex flex-1" role="tablist" aria-label={t.editor.menu.view.panels}>
          {TABS.map((tab, index) => (
            <button
              key={tab.id}
              ref={(element) => {
                tabRefs.current[index] = element;
              }}
              type="button"
              role="tab"
              id={`editor-tab-${tab.id}`}
              aria-controls="editor-panel"
              aria-selected={activeTab === tab.id}
              tabIndex={activeTab === tab.id ? 0 : -1}
              onClick={() => setTab(tab.id)}
              onKeyDown={(event) => handleTabKeyDown(event, index)}
              className={cn(
                "flex-1 py-2 text-xs font-medium text-center transition-colors",
                activeTab === tab.id
                  ? "text-foreground border-b-2 border-primary"
                  : "text-muted-foreground hover:text-foreground",
              )}
              data-testid={`tab-${tab.id}`}
            >
              {tabLabels[tab.id]}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={togglePanel}
          className="px-1.5 py-2 text-muted-foreground hover:text-foreground"
          aria-label={t.a11y.collapsePanel}
        >
          <ChevronRight size={14} className="rtl:rotate-180" />
        </button>
      </div>

      {/* Tab content. `min-h-0` lets this flex child shrink so it scrolls
          internally instead of pushing the color panel below the viewport. */}
      <div
        id="editor-panel"
        role="tabpanel"
        aria-labelledby={`editor-tab-${activeTab}`}
        className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden p-2"
      >
        {activeTab === "layers" && <LayersPanel />}
        {activeTab === "adjustments" && <AdjustmentsPanel />}
        {activeTab === "history" && <HistoryPanel />}
      </div>

      {/* Color panel always visible at bottom */}
      <div className="border-t border-border">
        <ColorPanel />
      </div>
    </div>
  );
}
