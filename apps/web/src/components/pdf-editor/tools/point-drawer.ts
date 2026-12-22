import type { EditObject, Point } from "@snapotter/shared";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { useDrawStore } from "../draw-store";
import { pageBox } from "../image-insert";
import type { PageGeometry } from "../page-geometry-context";
import type { ToolHandler, ToolPointerContext } from "./tool-handlers";

/*
 * The pointer handling that shapes and measurements share: points are added
 * by click or, for a two point figure, by one drag. A rubber band follows the
 * pointer. Enter or a double click finishes, Backspace removes the last point
 * and Escape cancels (see use-draw-shortcuts).
 */

const DOUBLE_CLICK_MS = 350;
/** Screen pixels a click may wander and still be a click, and a double click may differ by. */
const CLICK_SLOP_PX = 4;
const DOUBLE_CLICK_SLOP_PX = 8;
/** Points closer than this, in U-space, are the same point. */
const SAME_POINT = 0.5;

export interface PointDrawerOptions {
  cursor: string;
  /** Changes when the figure being drawn changes; a change cancels the draft. */
  resetKey: (state: ReturnType<typeof usePdfEditorStore.getState>) => string;
  /** Points a finished figure needs. */
  minPoints: () => number;
  /** The figure finishes by itself at this many points. */
  maxPoints: () => number;
  /** A press-drag-release from nothing finishes a two point figure. */
  dragCommit: () => boolean;
  /** The pointer, constrained when Shift is held. */
  constrain: (points: readonly Point[], p: Point) => Point;
  /** The object to draw while the figure is unfinished, or null while there is nothing to show. */
  draft: (points: readonly Point[], pageId: string) => EditObject | null;
  /** Called with the points when the figure is finished. */
  commit: (points: Point[], geometry: PageGeometry) => void;
  /** Gate a first press; returning false ignores it (a measurement with no scale yet). */
  canStart?: () => boolean;
}

export interface PointDrawer {
  handler: ToolHandler;
  /** Finish the figure being drawn; true when one was in progress. */
  finish: () => boolean;
  cancel: () => boolean;
  removeLast: () => boolean;
  active: () => boolean;
}

interface Figure {
  geometry: PageGeometry;
  points: Point[];
  hover: Point | null;
  drag: { pointerId: number; down: Point; downViewport: Point; moved: boolean } | null;
  lastUp: { at: number; viewport: Point } | null;
}

function viewportDistance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function clampToPage(p: Point, pageId: string): Point {
  const page = pageBox(pageId);
  if (!page) return p;
  return {
    x: Math.min(Math.max(p.x, page.x0), page.x1),
    y: Math.min(Math.max(p.y, page.y0), page.y1),
  };
}

export function createPointDrawer(options: PointDrawerOptions): PointDrawer {
  let figure: Figure | null = null;

  const showDraft = () => {
    if (!figure) {
      useDrawStore.getState().setDraft(null);
      return;
    }
    const shown = figure.hover ? [...figure.points, figure.hover] : figure.points;
    useDrawStore.getState().setDraft(options.draft(shown, figure.geometry.pageId));
  };

  const clear = () => {
    figure = null;
    useDrawStore.getState().setDraft(null);
  };

  const finishWith = (points: Point[]) => {
    const current = figure;
    clear();
    if (current && points.length >= options.minPoints()) options.commit(points, current.geometry);
  };

  // A different tool or figure kind abandons the draft.
  let resetKey = options.resetKey(usePdfEditorStore.getState());
  usePdfEditorStore.subscribe((state) => {
    const next = options.resetKey(state);
    if (next === resetKey) return;
    resetKey = next;
    if (figure) clear();
  });

  const constrained = (ctx: ToolPointerContext): Point => {
    // The first point of a drag is its anchor until a point has been clicked.
    const base =
      figure && figure.points.length > 0 ? figure.points : figure?.drag ? [figure.drag.down] : [];
    const p = ctx.event.shiftKey ? options.constrain(base, ctx.point) : ctx.point;
    return clampToPage(p, ctx.geometry.pageId);
  };

  const handler: ToolHandler = {
    cursor: options.cursor,
    onPointerDown: (ctx) => {
      if (figure && figure.geometry.pageId !== ctx.geometry.pageId) clear();
      if (!figure && options.canStart && !options.canStart()) return;
      if (!figure) {
        figure = { geometry: ctx.geometry, points: [], hover: null, drag: null, lastUp: null };
      }
      figure.drag = {
        pointerId: ctx.event.pointerId,
        down: clampToPage(ctx.point, ctx.geometry.pageId),
        downViewport: ctx.viewportPoint,
        moved: false,
      };
    },
    onPointerMove: (ctx) => {
      if (!figure || figure.geometry.pageId !== ctx.geometry.pageId) return;
      const hover = constrained(ctx);
      const drag = figure.drag;
      if (drag && drag.pointerId === ctx.event.pointerId) {
        if (viewportDistance(drag.downViewport, ctx.viewportPoint) > CLICK_SLOP_PX) {
          drag.moved = true;
        }
        // A drag from nothing outlines a two point figure from where it began.
        if (drag.moved && figure.points.length === 0 && options.dragCommit()) {
          figure.hover = hover;
          useDrawStore.getState().setDraft(options.draft([drag.down, hover], ctx.geometry.pageId));
          return;
        }
      }
      figure.hover = hover;
      showDraft();
    },
    onPointerUp: (ctx) => {
      const current = figure;
      const drag = current?.drag;
      if (!current || !drag || drag.pointerId !== ctx.event.pointerId) return;
      const end = constrained(ctx);
      current.drag = null;
      if (drag.moved && current.points.length === 0 && options.dragCommit()) {
        finishWith([drag.down, end]);
        return;
      }
      const now = ctx.event.timeStamp;
      const last = current.lastUp;
      if (
        last &&
        now - last.at <= DOUBLE_CLICK_MS &&
        viewportDistance(last.viewport, ctx.viewportPoint) <= DOUBLE_CLICK_SLOP_PX
      ) {
        finishWith(current.points);
        return;
      }
      // A press that was dragged still places its vertex where it was pressed.
      const placed = drag.moved ? drag.down : end;
      const previous = current.points[current.points.length - 1];
      if (!previous || Math.hypot(previous.x - placed.x, previous.y - placed.y) >= SAME_POINT) {
        current.points = [...current.points, placed];
      }
      current.lastUp = { at: now, viewport: ctx.viewportPoint };
      current.hover = null;
      if (current.points.length >= options.maxPoints()) {
        finishWith(current.points);
        return;
      }
      showDraft();
    },
    onPointerCancel: () => {
      if (figure) clear();
    },
  };

  return {
    handler,
    finish: () => {
      if (!figure) return false;
      finishWith(figure.points);
      return true;
    },
    cancel: () => {
      if (!figure) return false;
      clear();
      return true;
    },
    removeLast: () => {
      if (!figure) return false;
      if (figure.points.length <= 1) {
        clear();
        return true;
      }
      figure.points = figure.points.slice(0, -1);
      showDraft();
      return true;
    },
    active: () => figure !== null,
  };
}
