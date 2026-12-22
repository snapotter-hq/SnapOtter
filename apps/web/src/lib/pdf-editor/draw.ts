import type { EditObject, LINE_ENDS, Point } from "@snapotter/shared";

/*
 * Pure geometry for the drawing tools (ink, eraser, shapes), all in U-space
 * (PDF points). Nothing here reads the store or the DOM.
 */

/** Live points closer than this on screen add nothing to a stroke being drawn. */
export const INK_LIVE_STEP_PX = 1.5;

/** Ramer-Douglas-Peucker tolerance for a finished stroke, in points. */
export const INK_SIMPLIFY_TOLERANCE = 0.5;
/** Pointer distance, in screen pixels, within which the eraser removes a stroke. */
export const ERASER_REACH_PX = 8;

function dist(a: Point, b: Point): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

/** Distance from `p` to the segment `a`-`b`. */
export function distanceToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSq = dx * dx + dy * dy;
  const t = lengthSq === 0 ? 0 : ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSq;
  const k = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + k * dx), p.y - (a.y + k * dy));
}

function cross(o: Point, a: Point, b: Point): number {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
}

function segmentsCross(a: Point, b: Point, c: Point, d: Point): boolean {
  const d1 = cross(c, d, a);
  const d2 = cross(c, d, b);
  const d3 = cross(a, b, c);
  const d4 = cross(a, b, d);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

/** Smallest distance between the segments `a`-`b` and `c`-`d`. */
export function segmentDistance(a: Point, b: Point, c: Point, d: Point): number {
  if (segmentsCross(a, b, c, d)) return 0;
  return Math.min(
    distanceToSegment(a, c, d),
    distanceToSegment(b, c, d),
    distanceToSegment(c, a, b),
    distanceToSegment(d, a, b),
  );
}

/**
 * Ramer-Douglas-Peucker: drop the points that lie within `epsilon` of the line
 * between their kept neighbours. Iterative, so a long stroke cannot overflow
 * the call stack. The first and last points always stay.
 */
export function simplifyRdp(points: readonly Point[], epsilon: number): Point[] {
  if (points.length <= 2) return [...points];
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack: Array<[number, number]> = [[0, points.length - 1]];
  while (stack.length > 0) {
    const [first, last] = stack.pop() as [number, number];
    let far = -1;
    let farDistance = epsilon;
    for (let i = first + 1; i < last; i++) {
      const d = distanceToSegment(points[i], points[first], points[last]);
      if (d > farDistance) {
        far = i;
        farDistance = d;
      }
    }
    if (far >= 0) {
      keep[far] = 1;
      stack.push([first, far], [far, last]);
    }
  }
  return points.filter((_, i) => keep[i] === 1);
}

/**
 * Thin a live stroke: keep a point only when it is `minPx` screen pixels from
 * the last kept one, and always keep the first and last. Done before RDP so a
 * high-rate pointer cannot grow the stroke faster than it can be drawn.
 */
export function decimateByScreenDistance(
  points: readonly Point[],
  scale: number,
  minPx: number,
): Point[] {
  if (points.length <= 2) return [...points];
  const min = minPx / scale;
  const kept = [points[0]];
  for (let i = 1; i < points.length - 1; i++) {
    const last = kept[kept.length - 1];
    if (Math.hypot(points[i].x - last.x, points[i].y - last.y) >= min) kept.push(points[i]);
  }
  kept.push(points[points.length - 1]);
  return kept;
}

const round = (n: number) => Math.round(n * 1000) / 1000;

/**
 * SVG path data of a smooth curve through `points`: a uniform Catmull-Rom
 * spline written as cubic Beziers. One point is a dot (a zero-length segment,
 * which round caps draw), two points a straight line.
 */
export function catmullRomPath(points: readonly Point[]): string {
  if (points.length === 0) return "";
  const first = points[0];
  if (points.length === 1) return `M${round(first.x)} ${round(first.y)}l0 0`;
  let d = `M${round(first.x)} ${round(first.y)}`;
  if (points.length === 2) return `${d}L${round(points[1].x)} ${round(points[1].y)}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(points.length - 1, i + 2)];
    const c1x = p1.x + (p2.x - p0.x) / 6;
    const c1y = p1.y + (p2.y - p0.y) / 6;
    const c2x = p2.x - (p3.x - p1.x) / 6;
    const c2y = p2.y - (p3.y - p1.y) / 6;
    d += `C${round(c1x)} ${round(c1y)} ${round(c2x)} ${round(c2y)} ${round(p2.x)} ${round(p2.y)}`;
  }
  return d;
}

/** Whether the pointer's move from `from` to `to` touched `stroke` (drawn `width` wide). */
export function strokeTouched(
  stroke: readonly Point[],
  from: Point,
  to: Point,
  reach: number,
  width: number,
): boolean {
  const limit = reach + width / 2;
  if (stroke.length === 1) return distanceToSegment(stroke[0], from, to) <= limit;
  for (let i = 1; i < stroke.length; i++) {
    if (segmentDistance(stroke[i - 1], stroke[i], from, to) <= limit) return true;
  }
  return false;
}

/** The strokes left after the pointer moved from `from` to `to`; whole strokes go, never parts. */
export function eraseStrokes(
  strokes: readonly Point[][],
  from: Point,
  to: Point,
  reach: number,
  width: number,
): Point[][] {
  return strokes.filter((stroke) => !strokeTouched(stroke, from, to, reach, width));
}

/** `p` moved so the box from `anchor` is a square (the longer drag side wins). */
export function constrainSquare(anchor: Point, p: Point): Point {
  const dx = p.x - anchor.x;
  const dy = p.y - anchor.y;
  const side = Math.max(Math.abs(dx), Math.abs(dy));
  return { x: anchor.x + Math.sign(dx || 1) * side, y: anchor.y + Math.sign(dy || 1) * side };
}

/** `p` moved to the nearest multiple of 45 degrees around `anchor`, keeping its distance. */
export function constrainAngle(anchor: Point, p: Point): Point {
  const length = dist(anchor, p);
  if (length === 0) return p;
  const step = Math.PI / 4;
  const angle = Math.round(Math.atan2(p.y - anchor.y, p.x - anchor.x) / step) * step;
  return { x: anchor.x + Math.cos(angle) * length, y: anchor.y + Math.sin(angle) * length };
}

/** Signed area of a polygon; positive when it runs clockwise on screen (y down). */
export function signedArea(points: readonly Point[]): number {
  let twice = 0;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const q = points[(i + 1) % points.length];
    twice += p.x * q.y - q.x * p.y;
  }
  return twice / 2;
}

export interface CloudArc {
  to: Point;
  /** Half the chord: the arc's radius along the edge. */
  radius: number;
  /** How far the bump rises above the edge. */
  rise: number;
  /** SVG sweep flag that bulges the arc away from the polygon. */
  sweep: 0 | 1;
}

/** Scallop spacing of a revision cloud at the server's /BE intensity 2, in points. */
export const CLOUD_ARC_LENGTH = 14.1;

/**
 * Scallop spacing per /BE intensity, measured from PyMuPDF renders of 60 to
 * 300 pt squares: 14.1 pt at intensity 2 and 7.5 pt at 1, with bumps rising
 * about 0.65 of the spacing beyond the outline (9 pt and 5 pt).
 */
export const CLOUD_ARC_LENGTHS: Record<1 | 2, number> = { 1: 7.5, 2: CLOUD_ARC_LENGTH };

/** How far a scallop rises above the edge, as a share of its width. */
const CLOUD_RISE = 0.65;

/** Scallop width of a cloud of `intensity` (2, the server's default, when unset). */
export function cloudArcLength(intensity: 1 | 2 | undefined): number {
  return CLOUD_ARC_LENGTHS[intensity ?? 2];
}

/**
 * The scallops of a revision cloud around a polygon: each edge is cut into
 * equal arcs of about `arcLength` that bulge outward as half ellipses, as deep
 * as the server's bumps.
 */
export function cloudArcs(points: readonly Point[], arcLength = CLOUD_ARC_LENGTH): CloudArc[] {
  if (points.length < 3) return [];
  // Heading along a clockwise (on screen) polygon, outside is on the left, which sweep 1 bulges toward.
  const sweep: 0 | 1 = signedArea(points) > 0 ? 0 : 1;
  const arcs: CloudArc[] = [];
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    const length = dist(a, b);
    if (length === 0) continue;
    const count = Math.max(1, Math.round(length / arcLength));
    const step = length / count;
    for (let k = 1; k <= count; k++) {
      const t = k / count;
      arcs.push({
        to: { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t },
        radius: step / 2,
        rise: step * CLOUD_RISE,
        sweep,
      });
    }
  }
  return arcs;
}

/** SVG path data of a revision cloud around `points`. */
export function cloudPath(points: readonly Point[], arcLength = CLOUD_ARC_LENGTH): string {
  const arcs = cloudArcs(points, arcLength);
  if (arcs.length === 0) return "";
  const start = points[0];
  let d = `M${round(start.x)} ${round(start.y)}`;
  for (const arc of arcs) {
    d += `A${round(arc.radius)} ${round(arc.rise)} 0 0 ${arc.sweep} ${round(arc.to.x)} ${round(arc.to.y)}`;
  }
  return `${d}Z`;
}

export type InkPreset = "pen" | "highlighter";

export interface InkStyle {
  preset: InkPreset;
  color: string;
  width: number;
  opacity: number;
}

export const INK_PRESET_DEFAULTS: Record<InkPreset, Omit<InkStyle, "preset">> = {
  pen: { color: "#1d4ed8", width: 2, opacity: 1 },
  highlighter: { color: "#ffd400", width: 14, opacity: 0.4 },
};

export const INK_COLOR_PRESETS = ["#000000", "#1d4ed8", "#dc2626", "#16a34a", "#ffd400", "#f472b6"];
export const INK_PRESET_OPTION = "inkPreset";

function inkStyleKey(preset: InkPreset): string {
  return `inkStyle:${preset}`;
}

/** The style of the next stroke: the preset in use, with what was last changed on it. */
export function inkStyle(toolOptions: Readonly<Record<string, unknown>>): InkStyle {
  const preset = toolOptions[INK_PRESET_OPTION] === "highlighter" ? "highlighter" : "pen";
  const saved = toolOptions[inkStyleKey(preset)] as Partial<InkStyle> | undefined;
  return { ...INK_PRESET_DEFAULTS[preset], ...saved, preset };
}

/** Tool option patch that stores a style change for the preset in use. */
export function inkStylePatch(
  toolOptions: Readonly<Record<string, unknown>>,
  change: Partial<Omit<InkStyle, "preset">>,
): Record<string, unknown> {
  const current = inkStyle(toolOptions);
  const { preset, ...rest } = current;
  return { [inkStyleKey(preset)]: { ...rest, ...change } };
}

export const SHAPE_KINDS = [
  "rect",
  "ellipse",
  "line",
  "arrow",
  "polyline",
  "polygon",
  "cloud",
] as const;
export type ShapeKind = (typeof SHAPE_KINDS)[number];

/** Shapes drawn by clicking points instead of dragging. */
export function isPointShape(kind: ShapeKind): kind is "polyline" | "polygon" | "cloud" {
  return kind === "polyline" || kind === "polygon" || kind === "cloud";
}

export const SHAPE_KIND_OPTION = "shapeKind";
export const SHAPE_STYLE_OPTION = "shapeStyle";

export const SHAPE_DASHES = {
  solid: null,
  dashed: [6, 4],
  dotted: [1, 3],
} as const satisfies Record<string, readonly number[] | null>;
export type ShapeDashName = keyof typeof SHAPE_DASHES;

export interface ShapeStyle {
  color: string;
  fill: string | null;
  width: number;
  dash: number[] | null;
  opacity: number;
}

export const DEFAULT_SHAPE_STYLE: ShapeStyle = {
  color: "#dc2626",
  fill: null,
  width: 2,
  dash: null,
  opacity: 1,
};

export const SHAPE_COLOR_PRESETS = ["#dc2626", "#1d4ed8", "#16a34a", "#000000", "#ea580c"];
export const SHAPE_FILL_PRESETS = ["#fef3c7", "#dbeafe", "#fee2e2", "#dcfce7", "#ffffff"];

export function shapeKind(toolOptions: Readonly<Record<string, unknown>>): ShapeKind {
  const saved = toolOptions[SHAPE_KIND_OPTION];
  return (SHAPE_KINDS as readonly unknown[]).includes(saved) ? (saved as ShapeKind) : "rect";
}

export function shapeStyle(toolOptions: Readonly<Record<string, unknown>>): ShapeStyle {
  const saved = toolOptions[SHAPE_STYLE_OPTION] as Partial<ShapeStyle> | undefined;
  return { ...DEFAULT_SHAPE_STYLE, ...saved };
}

/** Which named dash a dash array is, for the picker. */
export function dashName(dash: readonly number[] | null): ShapeDashName {
  if (!dash) return "solid";
  for (const name of ["dashed", "dotted"] as const) {
    const preset: readonly number[] = SHAPE_DASHES[name];
    if (preset.length === dash.length && preset.every((n, i) => n === dash[i])) return name;
  }
  return "solid";
}

export type LineEnd = (typeof LINE_ENDS)[number];

type LineShape = Extract<EditObject, { type: "shape" }>["shape"];

/** A line's [start, end] decorations: an arrow defaults to an open head at its end. */
export function shapeLineEnds(shape: {
  shape: LineShape;
  lineEnds?: readonly [LineEnd, LineEnd];
}): [LineEnd, LineEnd] {
  if (shape.lineEnds) return [shape.lineEnds[0], shape.lineEnds[1]];
  return shape.shape === "arrow" ? ["None", "OpenArrow"] : ["None", "None"];
}

const ARROW_HEAD_LENGTH = 8.8;
const ARROW_HEAD_HALF_WIDTH = 4.5;

const fmt = (p: Point) => `${round(p.x)} ${round(p.y)}`;

/**
 * SVG path data of one line ending at `tip`, for a line arriving from
 * `from`, sized from the stroke width like PDF viewers draw them. `closed`
 * shapes take the line's interior colour. The R variants point back out
 * past the tip. Null for "None".
 */
export function lineEndPath(
  kind: LineEnd,
  from: Point,
  tip: Point,
  width: number,
): { d: string; closed: boolean } | null {
  const length = dist(from, tip);
  if (kind === "None" || length === 0) return null;
  // Unit vector along the line into the tip, and its normal.
  const ux = (tip.x - from.x) / length;
  const uy = (tip.y - from.y) / length;
  const at = (along: number, across: number): Point => ({
    x: tip.x + ux * along - uy * across,
    y: tip.y + uy * along + ux * across,
  });
  // MuPDF's arrowheads: wings 8.8 x width back from the tip and 4.5 x width to each side.
  const head = width * ARROW_HEAD_LENGTH;
  const wing = width * ARROW_HEAD_HALF_WIDTH;
  const half = Math.max(3, width * 2.5);
  switch (kind) {
    case "OpenArrow":
    case "ROpenArrow":
    case "ClosedArrow":
    case "RClosedArrow": {
      const back = kind.startsWith("R") ? head : -head;
      const a = at(back, wing);
      const b = at(back, -wing);
      const closed = kind.endsWith("ClosedArrow");
      return { d: `M${fmt(a)}L${fmt(tip)}L${fmt(b)}${closed ? "Z" : ""}`, closed };
    }
    case "Circle": {
      const arc = `A${round(half)} ${round(half)} 0 1 1`;
      return {
        d: `M${fmt(at(half, 0))}${arc} ${fmt(at(-half, 0))}${arc} ${fmt(at(half, 0))}Z`,
        closed: true,
      };
    }
    case "Square": {
      const corners = [at(-half, -half), at(half, -half), at(half, half), at(-half, half)];
      return { d: `M${corners.map(fmt).join("L")}Z`, closed: true };
    }
    case "Diamond":
      return {
        d: `M${fmt(at(-half, 0))}L${fmt(at(0, -half))}L${fmt(at(half, 0))}L${fmt(at(0, half))}Z`,
        closed: true,
      };
    case "Butt":
      return { d: `M${fmt(at(0, -half))}L${fmt(at(0, half))}`, closed: false };
    case "Slash": {
      // Crosses the line at 60 degrees, leaning back.
      const lean = half * Math.tan(Math.PI / 6);
      return { d: `M${fmt(at(lean, -half))}L${fmt(at(-lean, half))}`, closed: false };
    }
  }
}
