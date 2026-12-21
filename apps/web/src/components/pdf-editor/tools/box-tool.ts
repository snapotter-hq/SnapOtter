import { normalizeRect, type Point } from "@snapotter/shared";
import { isSizingDrag } from "@/lib/pdf-editor/placement";
import type { PageGeometry } from "../page-geometry-context";
import { useSelectionOverlay } from "../selection-overlay-store";
import type { ToolHandler, ToolPointerContext } from "./tool-handlers";

export interface BoxGesture {
  geometry: PageGeometry;
  start: Point;
  end: Point;
  /** False for a click (or a drag too short to size anything). */
  sized: boolean;
}

/**
 * A placing tool's pointer handler: a click or a dragged box on one page,
 * previewed with the selection marquee while it is drawn.
 */
export function boxTool(cursor: string, onBox: (gesture: BoxGesture) => void): ToolHandler {
  let drag: { pointerId: number; start: Point; geometry: PageGeometry } | null = null;
  const clear = () => {
    drag = null;
    if (useSelectionOverlay.getState().marquee) useSelectionOverlay.getState().setMarquee(null);
  };
  return {
    cursor,
    onPointerDown: ({ point, geometry, event }: ToolPointerContext) => {
      drag = { pointerId: event.pointerId, start: point, geometry };
    },
    onPointerMove: ({ point, event }: ToolPointerContext) => {
      if (!drag || drag.pointerId !== event.pointerId || event.buttons === 0) return;
      useSelectionOverlay.getState().setMarquee({
        pageId: drag.geometry.pageId,
        rect: normalizeRect(drag.start, point),
      });
    },
    onPointerUp: ({ point, event }: ToolPointerContext) => {
      const current = drag;
      if (!current || current.pointerId !== event.pointerId) return;
      clear();
      onBox({
        geometry: current.geometry,
        start: current.start,
        end: point,
        sized: isSizingDrag(current.start, point),
      });
    },
    onPointerCancel: clear,
  };
}
