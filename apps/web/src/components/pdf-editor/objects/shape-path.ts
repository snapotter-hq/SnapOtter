import type { Point } from "@snapotter/shared";
import { type HitShape, quadOutline, rotatedCorners } from "@/lib/pdf-editor/hit-test";

function polyline(points: readonly Point[], closed: boolean): string {
  if (points.length === 0) return "";
  const [first, ...rest] = points;
  // A single point still needs a segment for round caps to draw a dot.
  const tail = rest.length > 0 ? rest : [first];
  return `M${first.x} ${first.y}${tail.map((p) => `L${p.x} ${p.y}`).join("")}${closed ? "Z" : ""}`;
}

/** SVG path data for a hit shape in U-space, and whether it encloses an area. */
export function shapePath(shape: HitShape): { d: string; area: boolean } {
  switch (shape.kind) {
    case "rect":
      return { d: polyline(rotatedCorners(shape.rect, shape.rotation), true), area: true };
    case "rects":
      return {
        d: shape.rects
          .map((r) =>
            polyline(
              [
                { x: r.x0, y: r.y0 },
                { x: r.x1, y: r.y0 },
                { x: r.x1, y: r.y1 },
                { x: r.x0, y: r.y1 },
              ],
              true,
            ),
          )
          .join(""),
        area: true,
      };
    case "quads":
      return { d: shape.quads.map((q) => polyline(quadOutline(q), true)).join(""), area: true };
    case "path":
      return { d: polyline(shape.points, shape.closed), area: shape.closed };
    case "strokes":
      return { d: shape.strokes.map((s) => polyline(s, false)).join(""), area: false };
  }
}

/** Stroke width of a shape's own line, 0 for boxes. */
export function shapeStrokeWidth(shape: HitShape): number {
  return shape.kind === "path" || shape.kind === "strokes" ? shape.width : 0;
}
