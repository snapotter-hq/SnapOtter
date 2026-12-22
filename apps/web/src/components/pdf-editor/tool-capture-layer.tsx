import { applyMatrix } from "@snapotter/shared";
import type { PointerEvent as ReactPointerEvent } from "react";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { usePageGeometry } from "./page-geometry-context";
import {
  capturesPointer,
  TOOL_HANDLERS,
  type ToolHandler,
  type ToolPointerContext,
  toolCursor,
} from "./tools";
import { useViewportActions } from "./viewport-actions-context";

type HandlerKey = "onPointerDown" | "onPointerMove" | "onPointerUp" | "onPointerCancel";

/**
 * The top layer of a page. Off (pointer-events: none) for text-selection
 * tools; for every other tool it takes the page's pointer events and hands
 * them to the tool's handler in U-space. See tools/tool-handlers.ts.
 */
export function ToolCaptureLayer() {
  const tool = usePdfEditorStore((s) => s.tool);
  const captures = usePdfEditorStore((s) => capturesPointer(s.tool, s.toolOptions));
  const geometry = usePageGeometry();
  const viewport = useViewportActions();

  const dispatch = (key: HandlerKey, event: ReactPointerEvent<HTMLDivElement>) => {
    const handler: ToolHandler | undefined = TOOL_HANDLERS[tool];
    const fn = handler?.[key];
    if (!fn) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const viewportPoint = { x: event.clientX - rect.left, y: event.clientY - rect.top };
    const ctx: ToolPointerContext = {
      point: applyMatrix(geometry.viewportToU, viewportPoint),
      viewportPoint,
      geometry,
      event: event.nativeEvent,
      viewport,
    };
    fn(ctx);
  };

  return (
    <div
      data-testid="pe-tool-capture"
      data-captures={captures ? "true" : "false"}
      className="absolute inset-0 z-[3]"
      style={{
        pointerEvents: captures ? "auto" : "none",
        touchAction: captures ? "none" : undefined,
        cursor: captures ? toolCursor(tool) : undefined,
      }}
      onPointerDown={(event) => {
        if (!captures || event.button > 0) return;
        event.currentTarget.setPointerCapture?.(event.pointerId);
        dispatch("onPointerDown", event);
      }}
      onPointerMove={(event) => captures && dispatch("onPointerMove", event)}
      onPointerUp={(event) => {
        if (!captures) return;
        if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId);
        }
        dispatch("onPointerUp", event);
      }}
      onPointerCancel={(event) => captures && dispatch("onPointerCancel", event)}
    />
  );
}
