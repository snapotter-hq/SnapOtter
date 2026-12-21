import { type Point, rectToViewport } from "@snapotter/shared";
import { dragRect, MIN_CROP_PT } from "@/lib/pdf-editor/crop";
import { useCropDraft } from "../crop-store";
import type { PageGeometry } from "../page-geometry-context";
import { registerToolHandler } from "./tool-handlers";

let drag: { pointerId: number; start: Point; geometry: PageGeometry } | null = null;

// A crop starts as a drag on the page; the overlay's handles take over from there.
registerToolHandler("crop", {
  cursor: "crosshair",
  onPointerDown: ({ viewportPoint, geometry, event }) => {
    drag = { pointerId: event.pointerId, start: viewportPoint, geometry };
  },
  onPointerMove: ({ viewportPoint, event }) => {
    if (!drag || drag.pointerId !== event.pointerId || event.buttons === 0) return;
    const { geometry, start } = drag;
    const bounds = { x0: 0, y0: 0, x1: geometry.width, y1: geometry.height };
    const aspect = event.shiftKey ? geometry.width / geometry.height : undefined;
    const rect = dragRect(start, viewportPoint, bounds, aspect);
    const minPx = MIN_CROP_PT * geometry.scale;
    if (rect.x1 - rect.x0 < minPx || rect.y1 - rect.y0 < minPx) return;
    const u = rectToViewport(geometry.viewportToU, rect);
    useCropDraft.getState().setDraft(geometry.pageId, {
      x0: Math.round(u.x0 * 100) / 100,
      y0: Math.round(u.y0 * 100) / 100,
      x1: Math.round(u.x1 * 100) / 100,
      y1: Math.round(u.y1 * 100) / 100,
    });
  },
  onPointerUp: () => {
    drag = null;
  },
  onPointerCancel: () => {
    drag = null;
  },
});
