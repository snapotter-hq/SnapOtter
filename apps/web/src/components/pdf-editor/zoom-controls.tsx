import { ChevronDown, ZoomIn, ZoomOut } from "lucide-react";
import { type RefObject, useEffect, useRef, useState } from "react";
import { useTranslation } from "@/contexts/i18n-context";
import { formatShortcut } from "@/hooks/use-keyboard-shortcuts";
import { MAX_VIEW_ZOOM, MIN_VIEW_ZOOM } from "@/lib/pdf-editor/viewport-math";
import { cn } from "@/lib/utils";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import type { ViewportHandle } from "./document-viewport";

const MENU_PRESETS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4] as const;

interface ZoomControlsProps {
  viewport: RefObject<ViewportHandle | null>;
}

export function ZoomControls({ viewport }: ZoomControlsProps) {
  const { t } = useTranslation();
  const zoom = usePdfEditorStore((s) => s.zoom);
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const percent = Math.round(zoom * 100);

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

  const choose = (action: () => void) => {
    action();
    setOpen(false);
  };

  const itemClass =
    "flex w-full items-center justify-between gap-4 px-3 py-1.5 text-start text-xs text-foreground hover:bg-muted";

  return (
    <div ref={wrapRef} className="relative flex items-center gap-0.5">
      <button
        type="button"
        data-testid="pe-zoom-out"
        title={t.pdfEditor.toolbar.zoomOut}
        aria-label={t.pdfEditor.toolbar.zoomOut}
        disabled={zoom <= MIN_VIEW_ZOOM + 1e-3}
        onClick={() => viewport.current?.zoomStep(-1)}
        className="flex h-7 w-7 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
      >
        <ZoomOut size={16} />
      </button>
      <button
        type="button"
        data-testid="pe-zoom-value"
        aria-label={t.pdfEditor.toolbar.zoomMenu}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex h-7 min-w-[4.25rem] items-center justify-center gap-1 rounded px-1.5 text-xs tabular-nums text-foreground hover:bg-muted"
      >
        {percent}%
        <ChevronDown size={12} className="text-muted-foreground" />
      </button>
      <button
        type="button"
        data-testid="pe-zoom-in"
        title={t.pdfEditor.toolbar.zoomIn}
        aria-label={t.pdfEditor.toolbar.zoomIn}
        disabled={zoom >= MAX_VIEW_ZOOM - 1e-3}
        onClick={() => viewport.current?.zoomStep(1)}
        className="flex h-7 w-7 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
      >
        <ZoomIn size={16} />
      </button>
      {open && (
        <div
          role="menu"
          data-testid="pe-zoom-menu"
          className="absolute start-0 top-full z-50 mt-1 min-w-[10rem] rounded-md border border-border bg-card py-1 shadow-lg"
        >
          <button
            type="button"
            role="menuitem"
            data-testid="pe-zoom-fit-width"
            className={itemClass}
            onClick={() => choose(() => viewport.current?.fit("width"))}
          >
            {t.pdfEditor.toolbar.fitWidth}
            <kbd className="text-[10px] text-muted-foreground">{formatShortcut("mod+alt+2")}</kbd>
          </button>
          <button
            type="button"
            role="menuitem"
            data-testid="pe-zoom-fit-page"
            className={itemClass}
            onClick={() => choose(() => viewport.current?.fit("page"))}
          >
            {t.pdfEditor.toolbar.fitPage}
            <kbd className="text-[10px] text-muted-foreground">{formatShortcut("mod+0")}</kbd>
          </button>
          <button
            type="button"
            role="menuitem"
            data-testid="pe-zoom-actual"
            className={itemClass}
            onClick={() => choose(() => viewport.current?.zoomTo(1))}
          >
            {t.pdfEditor.toolbar.actualSize}
            <kbd className="text-[10px] text-muted-foreground">{formatShortcut("mod+alt+1")}</kbd>
          </button>
          <div className="my-1 border-t border-border" />
          {MENU_PRESETS.map((preset) => (
            <button
              key={preset}
              type="button"
              role="menuitemradio"
              aria-checked={Math.abs(zoom - preset) < 1e-3}
              data-testid={`pe-zoom-preset-${Math.round(preset * 100)}`}
              className={cn(itemClass, "tabular-nums")}
              onClick={() => choose(() => viewport.current?.zoomTo(preset))}
            >
              {Math.round(preset * 100)}%
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
