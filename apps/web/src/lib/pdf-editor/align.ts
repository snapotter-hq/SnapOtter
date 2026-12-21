import type { EditObject, Point } from "@snapotter/shared";
import { objectBounds } from "./hit-test";
import { displayDeltaToU, rectToDisplay } from "./object-transform";

export type AlignMode = "left" | "center" | "right" | "top" | "middle" | "bottom";
export type DistributeAxis = "horizontal" | "vertical";

/*
 * Align and distribute work in displayed directions: "left" is the left of
 * the page as the user sees it, whatever the page or view rotation. Each
 * returns the U-space offset per object id, without the objects that stay.
 */

interface Placed {
  id: string;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

function placed(objects: readonly EditObject[], rotation: 0 | 90 | 180 | 270): Placed[] {
  return objects.flatMap((object) => {
    const b = objectBounds(object);
    return b ? [{ id: object.id, ...rectToDisplay(b, rotation) }] : [];
  });
}

function toU(
  offsets: Array<{ id: string; dx: number; dy: number }>,
  rotation: 0 | 90 | 180 | 270,
): Map<string, Point> {
  const out = new Map<string, Point>();
  for (const { id, dx, dy } of offsets) {
    if (Math.abs(dx) < 1e-9 && Math.abs(dy) < 1e-9) continue;
    out.set(id, displayDeltaToU(dx, dy, rotation));
  }
  return out;
}

export function alignOffsets(
  objects: readonly EditObject[],
  mode: AlignMode,
  rotation: 0 | 90 | 180 | 270,
): Map<string, Point> {
  const boxes = placed(objects, rotation);
  if (boxes.length < 2) return new Map();
  const x0 = Math.min(...boxes.map((b) => b.x0));
  const x1 = Math.max(...boxes.map((b) => b.x1));
  const y0 = Math.min(...boxes.map((b) => b.y0));
  const y1 = Math.max(...boxes.map((b) => b.y1));
  return toU(
    boxes.map((b) => {
      switch (mode) {
        case "left":
          return { id: b.id, dx: x0 - b.x0, dy: 0 };
        case "right":
          return { id: b.id, dx: x1 - b.x1, dy: 0 };
        case "center":
          return { id: b.id, dx: (x0 + x1) / 2 - (b.x0 + b.x1) / 2, dy: 0 };
        case "top":
          return { id: b.id, dx: 0, dy: y0 - b.y0 };
        case "bottom":
          return { id: b.id, dx: 0, dy: y1 - b.y1 };
        default:
          return { id: b.id, dx: 0, dy: (y0 + y1) / 2 - (b.y0 + b.y1) / 2 };
      }
    }),
    rotation,
  );
}

/**
 * Even gaps between neighbours along an axis; the outermost two stay put.
 * Needs three or more objects.
 */
export function distributeOffsets(
  objects: readonly EditObject[],
  axis: DistributeAxis,
  rotation: 0 | 90 | 180 | 270,
): Map<string, Point> {
  const boxes = placed(objects, rotation);
  if (boxes.length < 3) return new Map();
  const lo = (b: Placed) => (axis === "horizontal" ? b.x0 : b.y0);
  const hi = (b: Placed) => (axis === "horizontal" ? b.x1 : b.y1);
  const sorted = [...boxes].sort((a, b) => lo(a) + hi(a) - (lo(b) + hi(b)));
  const span = hi(sorted[sorted.length - 1]) - lo(sorted[0]);
  const sizes = sorted.reduce((sum, b) => sum + hi(b) - lo(b), 0);
  const gap = (span - sizes) / (sorted.length - 1);
  let cursor = lo(sorted[0]);
  const offsets = sorted.map((b) => {
    const shift = cursor - lo(b);
    cursor += hi(b) - lo(b) + gap;
    return axis === "horizontal" ? { id: b.id, dx: shift, dy: 0 } : { id: b.id, dx: 0, dy: shift };
  });
  return toU(offsets, rotation);
}

/** Tops closer than this (points) count as one line of reading order. */
const SAME_LINE = 4;

/**
 * Objects in reading order as displayed: line by line from the top, left to
 * right within a line (z-order breaks ties). Keyboard focus walks a page in
 * this order.
 */
export function readingOrder(
  objects: readonly EditObject[],
  rotation: 0 | 90 | 180 | 270,
): EditObject[] {
  const keyed = objects.map((object, z) => {
    const b = objectBounds(object);
    const shown = b ? rectToDisplay(b, rotation) : { x0: 0, y0: 0, x1: 0, y1: 0 };
    return { object, z, top: shown.y0, left: shown.x0, line: 0 };
  });
  keyed.sort((a, b) => a.top - b.top || a.z - b.z);
  let lineTop = Number.NEGATIVE_INFINITY;
  let line = -1;
  for (const k of keyed) {
    if (k.top - lineTop > SAME_LINE) {
      line++;
      lineTop = k.top;
    }
    k.line = line;
  }
  keyed.sort((a, b) => a.line - b.line || a.left - b.left || a.z - b.z);
  return keyed.map((k) => k.object);
}
