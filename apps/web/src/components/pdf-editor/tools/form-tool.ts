import { clampRectToPage, normalizeRect, type Point, type Rect } from "@snapotter/shared";
import type { FieldView, FormFieldKind } from "@/lib/pdf-editor/forms";
import { HIT_TOLERANCE_COARSE_PX, HIT_TOLERANCE_PX, tolerance } from "@/lib/pdf-editor/hit-test";
import { isSizingDrag } from "@/lib/pdf-editor/placement";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { currentPageFields, formFieldKind, useFormStore } from "../form-store";
import type { PageGeometry } from "../page-geometry-context";
import { useSelectionOverlay } from "../selection-overlay-store";
import { registerToolHandler, type ToolPointerContext } from "./tool-handlers";

/** Size of a field placed with a click instead of a drag, in points. */
export const DEFAULT_FIELD_SIZE: Record<FormFieldKind, { width: number; height: number }> = {
  text: { width: 160, height: 22 },
  checkbox: { width: 14, height: 14 },
  radio: { width: 14, height: 14 },
  combo: { width: 160, height: 22 },
  list: { width: 160, height: 60 },
  signature: { width: 180, height: 48 },
  button: { width: 90, height: 24 },
};

const MIN_FIELD_PT = 6;
const DOUBLE_CLICK_MS = 400;
/** A press that wanders less than this is a click, not a move. */
const MOVE_THRESHOLD_PT = 2;

const inside = (r: Rect, p: Point, slack: number) =>
  p.x >= r.x0 - slack && p.x <= r.x1 + slack && p.y >= r.y0 - slack && p.y <= r.y1 + slack;

type Corner = "nw" | "ne" | "sw" | "se";

function cornerAt(r: Rect, p: Point, slack: number): Corner | null {
  const near = (a: number, b: number) => Math.abs(a - b) <= slack;
  const west = near(p.x, r.x0);
  const east = near(p.x, r.x1);
  const north = near(p.y, r.y0);
  const south = near(p.y, r.y1);
  if (north && west) return "nw";
  if (north && east) return "ne";
  if (south && west) return "sw";
  if (south && east) return "se";
  return null;
}

function resized(r: Rect, corner: Corner, p: Point): Rect {
  const next = { ...r };
  if (corner.includes("w")) next.x0 = Math.min(p.x, r.x1 - MIN_FIELD_PT);
  if (corner.includes("e")) next.x1 = Math.max(p.x, r.x0 + MIN_FIELD_PT);
  if (corner.includes("n")) next.y0 = Math.min(p.y, r.y1 - MIN_FIELD_PT);
  if (corner.includes("s")) next.y1 = Math.max(p.y, r.y0 + MIN_FIELD_PT);
  return next;
}

type Gesture =
  | { kind: "box"; pointerId: number; start: Point; geometry: PageGeometry }
  | {
      kind: "move" | "resize";
      pointerId: number;
      start: Point;
      geometry: PageGeometry;
      objectId: string;
      rect: Rect;
      corner: Corner | null;
      key: string;
      moved: boolean;
    };

let gesture: Gesture | null = null;
// A double-click needs the document unchanged in between (no delete and undo).
let lastClick: { key: string; at: number; doc: unknown } | null = null;
let gestureSerial = 0;

function slackFor(ctx: ToolPointerContext): number {
  const coarse = ctx.event.pointerType === "touch";
  return tolerance(coarse ? HIT_TOLERANCE_COARSE_PX : HIT_TOLERANCE_PX, ctx.geometry.scale);
}

/** The topmost field under a point (later views draw on top). */
export function fieldAt(
  views: readonly FieldView[],
  point: Point,
  slack: number,
): FieldView | null {
  for (let i = views.length - 1; i >= 0; i--) {
    if (inside(views[i].rect, point, slack)) return views[i];
  }
  return null;
}

function clearMarquee() {
  if (useSelectionOverlay.getState().marquee) useSelectionOverlay.getState().setMarquee(null);
}

function pageBounds(pageId: string): Rect | null {
  return usePdfEditorStore.getState().pageBounds.get(pageId) ?? null;
}

/** The rect a new field gets from a drag or, for a click, its default size at the click. */
export function newFieldRect(
  kind: FormFieldKind,
  start: Point,
  end: Point,
  sized: boolean,
  page: Rect | null,
): Rect {
  let rect: Rect;
  if (sized) {
    rect = normalizeRect(start, end);
  } else {
    const size = DEFAULT_FIELD_SIZE[kind];
    rect = { x0: start.x, y0: start.y, x1: start.x + size.width, y1: start.y + size.height };
  }
  if (rect.x1 - rect.x0 < MIN_FIELD_PT) rect = { ...rect, x1: rect.x0 + MIN_FIELD_PT };
  if (rect.y1 - rect.y0 < MIN_FIELD_PT) rect = { ...rect, y1: rect.y0 + MIN_FIELD_PT };
  return page ? clampRectToPage(rect, page) : rect;
}

/**
 * The form-fields tool. A drag on empty page (or a click, for the default
 * size) asks for a new field of the kind picked in the tool options; a click on a field selects
 * it, a double-click edits it. A selected field made in this session moves by
 * dragging it and resizes from its corners; a field of the file is edited
 * through the dialog (which replaces it by xref).
 */
registerToolHandler("form", {
  cursor: "crosshair",
  onPointerDown: (ctx) => {
    const { point, geometry, event } = ctx;
    const slack = slackFor(ctx);
    const views = currentPageFields(geometry.pageId);
    const forms = useFormStore.getState();
    const current =
      forms.selected?.pageId === geometry.pageId
        ? views.find((view) => view.key === forms.selected?.key)
        : undefined;
    const corner = current?.objectId ? cornerAt(current.rect, point, slack) : null;
    const hit = corner && current ? current : fieldAt(views, point, slack);
    if (!hit) {
      gesture = { kind: "box", pointerId: event.pointerId, start: point, geometry };
      return;
    }
    const now = Date.now();
    const doc = usePdfEditorStore.getState().doc;
    const repeat =
      lastClick?.key === hit.key && lastClick.doc === doc && now - lastClick.at < DOUBLE_CLICK_MS;
    lastClick = repeat ? null : { key: hit.key, at: now, doc };
    forms.select({ pageId: geometry.pageId, key: hit.key });
    if (repeat) {
      gesture = null;
      forms.openDialog({ mode: "edit", pageId: geometry.pageId, key: hit.key });
      return;
    }
    if (!hit.objectId) return;
    gesture = {
      kind: corner ? "resize" : "move",
      pointerId: event.pointerId,
      start: point,
      geometry,
      objectId: hit.objectId,
      rect: hit.rect,
      corner,
      key: `form-move:${++gestureSerial}`,
      moved: false,
    };
  },
  onPointerMove: ({ point, event }) => {
    const g = gesture;
    if (!g || g.pointerId !== event.pointerId || event.buttons === 0) return;
    if (g.kind === "box") {
      useSelectionOverlay
        .getState()
        .setMarquee({ pageId: g.geometry.pageId, rect: normalizeRect(g.start, point) });
      return;
    }
    if (!g.moved && Math.hypot(point.x - g.start.x, point.y - g.start.y) < MOVE_THRESHOLD_PT) {
      return;
    }
    g.moved = true;
    let rect: Rect;
    if (g.kind === "resize" && g.corner) {
      rect = resized(g.rect, g.corner, point);
    } else {
      const dx = point.x - g.start.x;
      const dy = point.y - g.start.y;
      rect = { x0: g.rect.x0 + dx, y0: g.rect.y0 + dy, x1: g.rect.x1 + dx, y1: g.rect.y1 + dy };
    }
    const page = pageBounds(g.geometry.pageId);
    if (page) rect = clampRectToPage(rect, page);
    usePdfEditorStore
      .getState()
      .updateObject(
        g.objectId,
        { rect },
        { coalesceKey: g.key, coalesceWindowMs: Number.POSITIVE_INFINITY },
      );
  },
  onPointerUp: ({ point, event }) => {
    const g = gesture;
    if (!g || g.pointerId !== event.pointerId) return;
    gesture = null;
    if (g.kind !== "box") return;
    clearMarquee();
    const sized = isSizingDrag(g.start, point);
    const forms = useFormStore.getState();
    forms.select(null);
    const kind = formFieldKind(usePdfEditorStore.getState().toolOptions);
    const rect = newFieldRect(kind, g.start, point, sized, pageBounds(g.geometry.pageId));
    forms.openDialog({ mode: "create", pageId: g.geometry.pageId, rect, kind });
  },
  onPointerCancel: () => {
    gesture = null;
    clearMarquee();
  },
});
