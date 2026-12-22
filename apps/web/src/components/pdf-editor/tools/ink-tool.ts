import { applyMatrix, type Point } from "@snapotter/shared";
import {
  decimateByScreenDistance,
  INK_LIVE_STEP_PX,
  INK_SIMPLIFY_TOLERANCE,
  inkStyle,
  simplifyRdp,
} from "@/lib/pdf-editor/draw";
import { inkObject } from "@/lib/pdf-editor/draw-objects";
import { newId } from "@/lib/pdf-editor/ids";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { useDrawStore } from "../draw-store";
import { pageBox } from "../image-insert";
import type { PageGeometry } from "../page-geometry-context";
import { registerToolHandler, type ToolPointerContext } from "./tool-handlers";

/*
 * Freehand ink. Strokes drawn one after another on a page (until the tool
 * changes, the pen changes or 1.5 s pass without a new stroke) are added to
 * one ink object, so a signature or a scribble with several strokes stays one
 * annotation. Each finished stroke is its own undo step. Pen pressure is
 * ignored: the saved annotation has one width.
 */

/** Pause after a stroke that ends the session. */
export const INK_SESSION_IDLE_MS = 1500;
/** Screen pixels under which a live point is not kept at all (finer than a pixel is noise). */
const NOISE_PX = 0.5;
/** The schema's limits for one stroke and one ink object. */
const MAX_STROKE_POINTS = 5000;
const MAX_STROKES = 500;

interface Stroke {
  pointerId: number;
  geometry: PageGeometry;
  points: Point[];
}

interface Session {
  objectId: string;
  pageId: string;
  /** The pen the object was drawn with: a different pen starts a new object. */
  look: string;
  timer: ReturnType<typeof setTimeout>;
}

let stroke: Stroke | null = null;
let session: Session | null = null;

export function endInkSession(): void {
  if (session) clearTimeout(session.timer);
  session = null;
}

function lookOf(style: ReturnType<typeof inkStyle>): string {
  return `${style.color}|${style.width}|${style.opacity}`;
}

function clampToPage(p: Point, pageId: string): Point {
  const page = pageBox(pageId);
  if (!page) return p;
  return {
    x: Math.min(Math.max(p.x, page.x0), page.x1),
    y: Math.min(Math.max(p.y, page.y0), page.y1),
  };
}

function showStroke(current: Stroke): void {
  const style = inkStyle(usePdfEditorStore.getState().toolOptions);
  useDrawStore
    .getState()
    .setDraft(inkObject("draft-ink", current.geometry.pageId, [current.points], style));
}

/** Every point the pointer passed through since the last event, in U-space. */
function pointsOf(ctx: ToolPointerContext, current: Stroke): Point[] {
  const events =
    typeof ctx.event.getCoalescedEvents === "function" ? ctx.event.getCoalescedEvents() : [];
  const list = events.length > 0 ? events : [ctx.event];
  const base = {
    x: ctx.viewportPoint.x - ctx.event.clientX,
    y: ctx.viewportPoint.y - ctx.event.clientY,
  };
  return list.map((e) =>
    clampToPage(
      applyMatrix(current.geometry.viewportToU, { x: e.clientX + base.x, y: e.clientY + base.y }),
      current.geometry.pageId,
    ),
  );
}

function addPoints(current: Stroke, points: Point[]): void {
  const min = NOISE_PX / current.geometry.scale;
  for (const p of points) {
    const last = current.points[current.points.length - 1];
    if (last && Math.hypot(p.x - last.x, p.y - last.y) < min) continue;
    current.points.push(p);
  }
}

// A pointer reports faster than the screen refreshes: draw once per frame.
let frame = 0;
function scheduleDraft(): void {
  if (frame) return;
  frame = requestAnimationFrame(() => {
    frame = 0;
    if (stroke) showStroke(stroke);
  });
}
function stopDraft(): void {
  if (frame) cancelAnimationFrame(frame);
  frame = 0;
}

function finishStroke(current: Stroke): void {
  const live = decimateByScreenDistance(current.points, current.geometry.scale, INK_LIVE_STEP_PX);
  let simplified = simplifyRdp(live, INK_SIMPLIFY_TOLERANCE);
  if (simplified.length > MAX_STROKE_POINTS) {
    const step = Math.ceil(simplified.length / MAX_STROKE_POINTS);
    simplified = simplified.filter((_, i) => i % step === 0 || i === simplified.length - 1);
    simplified = simplified.slice(0, MAX_STROKE_POINTS);
  }
  const store = usePdfEditorStore.getState();
  const style = inkStyle(store.toolOptions);
  const look = lookOf(style);
  const pageId = current.geometry.pageId;
  const open = session && session.pageId === pageId && session.look === look ? session : null;
  const existing = open
    ? store.doc.objects.find((o) => o.id === open.objectId && o.type === "ink")
    : undefined;
  if (existing?.type === "ink" && existing.strokes.length < MAX_STROKES) {
    store.updateObject(existing.id, { strokes: [...existing.strokes, simplified] });
  } else {
    endInkSession();
    const object = inkObject(newId(), pageId, [simplified], style);
    store.addObject(object);
    session = {
      objectId: object.id,
      pageId,
      look,
      timer: setTimeout(endInkSession, INK_SESSION_IDLE_MS),
    };
    return;
  }
  if (session) {
    clearTimeout(session.timer);
    session.timer = setTimeout(endInkSession, INK_SESSION_IDLE_MS);
  }
}

function discardStroke(): boolean {
  if (!stroke) return false;
  stopDraft();
  stroke = null;
  useDrawStore.getState().setDraft(null);
  return true;
}

export const cancelInkStroke = discardStroke;

registerToolHandler("ink", {
  cursor: "crosshair",
  onPointerDown: (ctx) => {
    if (stroke) return;
    if (session) clearTimeout(session.timer);
    const start = clampToPage(ctx.point, ctx.geometry.pageId);
    stroke = { pointerId: ctx.event.pointerId, geometry: ctx.geometry, points: [start] };
    showStroke(stroke);
  },
  onPointerMove: (ctx) => {
    const current = stroke;
    if (!current || current.pointerId !== ctx.event.pointerId) return;
    addPoints(current, pointsOf(ctx, current));
    scheduleDraft();
  },
  onPointerUp: (ctx) => {
    const current = stroke;
    if (!current || current.pointerId !== ctx.event.pointerId) return;
    addPoints(current, pointsOf(ctx, current));
    stopDraft();
    stroke = null;
    useDrawStore.getState().setDraft(null);
    finishStroke(current);
  },
  onPointerCancel: () => {
    discardStroke();
    if (session) {
      clearTimeout(session.timer);
      session.timer = setTimeout(endInkSession, INK_SESSION_IDLE_MS);
    }
  },
});

// Changing tool ends the session, so the next stroke starts a new object.
usePdfEditorStore.subscribe((state, previous) => {
  if (state.tool !== previous.tool) {
    discardStroke();
    endInkSession();
  }
});
