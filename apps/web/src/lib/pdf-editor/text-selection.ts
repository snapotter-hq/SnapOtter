import { applyMatrix, type Matrix, type Point, type Quad } from "@snapotter/shared";

/*
 * Browser text selection -> text markup quads, pure. The DOM side
 * (components/pdf-editor/text-selection-dom.ts) reads each selected run's
 * client rects and the direction its text runs on screen; this module turns
 * them into PyMuPDF quads in each page's U-space.
 *
 * Work happens in a "text frame": screen coordinates turned so the text runs
 * along +u with its top at -v. Rects merge there, and the quad corners come
 * back out in text order (UL = start of the line's top edge), so a highlight
 * on a turned line is a turned quad and its underline lands on the baseline.
 */

export interface ClientBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface SelectionFragment {
  pageId: string;
  /** One client rect of selected text (CSS pixels, client coordinates). */
  rect: ClientBox;
  /** Direction the text runs on screen: degrees clockwise from +x (y down). */
  angle: number;
  /**
   * Thickness of the line on screen, across the text. Needed only for text at
   * an oblique angle, whose client rect is the bounding box of a turned box.
   */
  thickness?: number;
  /** Identity of the text run (span) the rect belongs to; pieces of one run always join. */
  run?: string | number;
}

export interface SelectionPage {
  /** Client position of the page's top-left corner. */
  left: number;
  top: number;
  /** Page CSS pixels -> U-space. */
  viewportToU: Matrix;
}

export interface PageQuads {
  pageId: string;
  quads: Quad[];
}

interface FrameBox {
  u0: number;
  v0: number;
  u1: number;
  v1: number;
  run?: string | number;
}

const MIN_SIDE_PX = 0.01;
/** Within this many degrees of a right angle, a client rect is the glyph box itself. */
const RIGHT_ANGLE_SLACK = 0.5;
/** Boxes on one line share at least this share of the shorter one's height. */
const SAME_LINE_OVERLAP = 0.5;
/**
 * Separate runs closer than this many line heights join into one quad: a word
 * space is about a quarter of the line, a column gutter is wider, so two
 * columns selected together keep a quad per column.
 */
const JOIN_GAP_RUNS = 0.35;
/** Pieces of one run (text the PDF drew in one go) join across wider gaps. */
const JOIN_GAP_SAME_RUN = 1;

function normalizeAngle(degrees: number): number {
  const a = degrees % 360;
  return a < 0 ? a + 360 : a;
}

function rotate(p: Point, degrees: number): Point {
  const rad = (degrees * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return { x: p.x * cos - p.y * sin, y: p.x * sin + p.y * cos };
}

function nearRightAngle(angle: number): boolean {
  const off = angle % 90;
  return off < RIGHT_ANGLE_SLACK || 90 - off < RIGHT_ANGLE_SLACK;
}

/** The fragment's box in the text frame of `angle`, page-relative. */
function frameBox(rect: ClientBox, page: SelectionPage, angle: number, thickness?: number) {
  const left = rect.left - page.left;
  const top = rect.top - page.top;
  const right = rect.right - page.left;
  const bottom = rect.bottom - page.top;
  if (nearRightAngle(angle) || !thickness) {
    const corners = [
      { x: left, y: top },
      { x: right, y: top },
      { x: left, y: bottom },
      { x: right, y: bottom },
    ].map((p) => rotate(p, -angle));
    return {
      u0: Math.min(...corners.map((p) => p.x)),
      v0: Math.min(...corners.map((p) => p.y)),
      u1: Math.max(...corners.map((p) => p.x)),
      v1: Math.max(...corners.map((p) => p.y)),
    };
  }
  // A turned box of length L and height h has the bounding box
  // W = L|cos| + h|sin|, H = L|sin| + h|cos|; solve on the better-conditioned axis.
  const rad = (angle * Math.PI) / 180;
  const cos = Math.abs(Math.cos(rad));
  const sin = Math.abs(Math.sin(rad));
  const w = right - left;
  const h = bottom - top;
  const length = Math.max(
    0,
    cos >= sin ? (w - thickness * sin) / cos : (h - thickness * cos) / sin,
  );
  const c = rotate({ x: (left + right) / 2, y: (top + bottom) / 2 }, -angle);
  return {
    u0: c.x - length / 2,
    v0: c.y - thickness / 2,
    u1: c.x + length / 2,
    v1: c.y + thickness / 2,
  };
}

function sameLine(a: FrameBox, b: FrameBox): boolean {
  const overlap = Math.min(a.v1, b.v1) - Math.max(a.v0, b.v0);
  return overlap >= SAME_LINE_OVERLAP * Math.min(a.v1 - a.v0, b.v1 - b.v0);
}

/** Group boxes into lines, then join the neighbours on each line. */
function mergeLines(boxes: FrameBox[]): FrameBox[] {
  const sorted = [...boxes].sort((a, b) => a.v0 + a.v1 - (b.v0 + b.v1) || a.u0 - b.u0);
  const lines: FrameBox[][] = [];
  for (const box of sorted) {
    const line = lines.find((l) => l.some((other) => sameLine(other, box)));
    if (line) line.push(box);
    else lines.push([box]);
  }
  const out: FrameBox[] = [];
  for (const line of lines) {
    line.sort((a, b) => a.u0 - b.u0);
    let current = { ...line[0] };
    for (const box of line.slice(1)) {
      const height = Math.max(current.v1 - current.v0, box.v1 - box.v0);
      const sameRun = box.run !== undefined && box.run === current.run;
      const limit = (sameRun ? JOIN_GAP_SAME_RUN : JOIN_GAP_RUNS) * height;
      if (box.u0 - current.u1 <= limit) {
        current = {
          u0: Math.min(current.u0, box.u0),
          v0: Math.min(current.v0, box.v0),
          u1: Math.max(current.u1, box.u1),
          v1: Math.max(current.v1, box.v1),
          run: box.run,
        };
      } else {
        out.push(current);
        current = { ...box };
      }
    }
    out.push(current);
  }
  return out;
}

function round(p: Point): Point {
  return { x: Math.round(p.x * 1000) / 1000, y: Math.round(p.y * 1000) / 1000 };
}

function toQuad(box: FrameBox, angle: number, viewportToU: Matrix): Quad {
  const corner = (u: number, v: number) =>
    round(applyMatrix(viewportToU, rotate({ x: u, y: v }, angle)));
  return [
    corner(box.u0, box.v0),
    corner(box.u1, box.v0),
    corner(box.u0, box.v1),
    corner(box.u1, box.v1),
  ];
}

/**
 * Quads per page for the selected text, pages in the order the selection
 * reaches them and quads in reading order. Fragments of pages missing from
 * `pages`, and zero-area rects, are dropped.
 */
export function selectionQuads(
  fragments: readonly SelectionFragment[],
  pages: ReadonlyMap<string, SelectionPage>,
): PageQuads[] {
  // pageId -> angle bucket -> boxes; Maps keep first-seen order.
  const byPage = new Map<string, Map<number, FrameBox[]>>();
  for (const fragment of fragments) {
    const page = pages.get(fragment.pageId);
    const { rect } = fragment;
    if (!page) continue;
    if (rect.right - rect.left < MIN_SIDE_PX || rect.bottom - rect.top < MIN_SIDE_PX) continue;
    const angle = Math.round(normalizeAngle(fragment.angle) * 2) / 2;
    const box: FrameBox = { ...frameBox(rect, page, angle, fragment.thickness), run: fragment.run };
    if (box.u1 - box.u0 < MIN_SIDE_PX || box.v1 - box.v0 < MIN_SIDE_PX) continue;
    let angles = byPage.get(fragment.pageId);
    if (!angles) {
      angles = new Map();
      byPage.set(fragment.pageId, angles);
    }
    const list = angles.get(angle);
    if (list) list.push(box);
    else angles.set(angle, [box]);
  }
  const result: PageQuads[] = [];
  for (const [pageId, angles] of byPage) {
    const page = pages.get(pageId) as SelectionPage;
    const quads: Quad[] = [];
    for (const [angle, boxes] of angles) {
      for (const box of mergeLines(boxes)) quads.push(toQuad(box, angle, page.viewportToU));
    }
    if (quads.length > 0) result.push({ pageId, quads });
  }
  return result;
}
