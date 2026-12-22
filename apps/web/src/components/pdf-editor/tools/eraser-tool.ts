import { applyMatrix, type EditObject, type Point } from "@snapotter/shared";
import { ERASER_REACH_PX, eraseStrokes } from "@/lib/pdf-editor/draw";
import { selectEditableObjects, usePdfEditorStore } from "@/stores/pdf-editor-store";
import { useSelectionOverlay } from "../selection-overlay-store";
import { registerToolHandler, type ToolPointerContext } from "./tool-handlers";

/*
 * The eraser removes whole strokes. While the pointer is down the strokes it
 * touched disappear from the preview; on release the change commits as one
 * undo step (strokes dropped from an ink object, and the object removed once
 * it has none left).
 */

type Ink = Extract<EditObject, { type: "ink" }>;

interface Sweep {
  pointerId: number;
  pageId: string;
  last: Point;
  /** Strokes left per ink object touched so far. */
  left: Map<string, Point[][]>;
  key: string;
}

let sweep: Sweep | null = null;
let sweepCount = 0;

function inkOnPage(pageId: string): Ink[] {
  // The PDF's own ink too: erasing from it replaces it with an edited copy.
  return selectEditableObjects(usePdfEditorStore.getState()).filter(
    (o): o is Ink => o.type === "ink" && o.pageId === pageId,
  );
}

function pointsOf(ctx: ToolPointerContext): Point[] {
  const events =
    typeof ctx.event.getCoalescedEvents === "function" ? ctx.event.getCoalescedEvents() : [];
  const list = events.length > 0 ? events : [ctx.event];
  const dx = ctx.viewportPoint.x - ctx.event.clientX;
  const dy = ctx.viewportPoint.y - ctx.event.clientY;
  return list.map((e) =>
    applyMatrix(ctx.geometry.viewportToU, { x: e.clientX + dx, y: e.clientY + dy }),
  );
}

function sweepTo(current: Sweep, to: Point, scale: number): void {
  const reach = ERASER_REACH_PX / scale;
  for (const ink of inkOnPage(current.pageId)) {
    const strokes = current.left.get(ink.id) ?? ink.strokes;
    if (strokes.length === 0) continue;
    const kept = eraseStrokes(strokes, current.last, to, reach, ink.width);
    if (kept.length !== strokes.length) current.left.set(ink.id, kept);
  }
  current.last = to;
}

function showPreview(current: Sweep): void {
  const objects = inkOnPage(current.pageId)
    .filter((ink) => current.left.has(ink.id))
    .map((ink) => ({ ...ink, strokes: current.left.get(ink.id) as Point[][] }));
  useSelectionOverlay.getState().setPreview(objects.length > 0 ? objects : null);
}

function commit(current: Sweep): void {
  useSelectionOverlay.getState().setPreview(null);
  if (current.left.size === 0) return;
  const store = usePdfEditorStore.getState();
  const update: Array<{ id: string; patch: Partial<Ink> }> = [];
  const remove: string[] = [];
  for (const [id, strokes] of current.left) {
    if (strokes.length === 0) remove.push(id);
    else update.push({ id, patch: { strokes } });
  }
  // The same key and an endless window make the update and the removal one undo step.
  const options = { coalesceKey: current.key, coalesceWindowMs: Number.POSITIVE_INFINITY };
  if (update.length > 0) store.updateObjects(update, options);
  if (remove.length > 0) store.deleteObjects(remove, options);
}

function cancel(): void {
  if (!sweep) return;
  sweep = null;
  useSelectionOverlay.getState().setPreview(null);
}

registerToolHandler("eraser", {
  cursor: "crosshair",
  onPointerDown: (ctx) => {
    if (sweep) return;
    sweepCount += 1;
    sweep = {
      pointerId: ctx.event.pointerId,
      pageId: ctx.geometry.pageId,
      last: ctx.point,
      left: new Map(),
      key: `erase:${sweepCount}`,
    };
    sweepTo(sweep, ctx.point, ctx.geometry.scale);
    showPreview(sweep);
  },
  onPointerMove: (ctx) => {
    const current = sweep;
    if (!current || current.pointerId !== ctx.event.pointerId) return;
    for (const p of pointsOf(ctx)) sweepTo(current, p, ctx.geometry.scale);
    showPreview(current);
  },
  onPointerUp: (ctx) => {
    const current = sweep;
    if (!current || current.pointerId !== ctx.event.pointerId) return;
    for (const p of pointsOf(ctx)) sweepTo(current, p, ctx.geometry.scale);
    sweep = null;
    commit(current);
  },
  onPointerCancel: cancel,
});

usePdfEditorStore.subscribe((state, previous) => {
  if (state.tool !== previous.tool) cancel();
});
