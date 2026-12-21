import { applyMatrix, type Matrix, type Point, type Rect } from "@snapotter/shared";
import type { PDFDocumentProxy } from "pdfjs-dist";

/*
 * The text of document pages as pdf.js reads it, for find and replace. Each
 * page is read once per loaded document and kept while the document is.
 */

export interface PageTextItem {
  str: string;
  /** Text space -> PDF user space, font size included. */
  transform: Matrix;
  /** Advance of the whole run in user space. */
  width: number;
  /** CSS family pdf.js guessed for the run's font ("serif", "sans-serif", ...). */
  fontFamily: string;
}

const cache = new WeakMap<PDFDocumentProxy, Map<number, Promise<PageTextItem[]>>>();

/** The text runs of page `index` (0-based) of a loaded PDF. */
export function pageTextItems(proxy: PDFDocumentProxy, index: number): Promise<PageTextItem[]> {
  let pages = cache.get(proxy);
  if (!pages) {
    pages = new Map();
    cache.set(proxy, pages);
  }
  const cached = pages.get(index);
  if (cached) return cached;
  const loading = proxy
    .getPage(index + 1)
    .then((page) => page.getTextContent())
    .then((content) => {
      const items: PageTextItem[] = [];
      for (const item of content.items) {
        if (!("str" in item) || item.str === "") continue;
        const style = content.styles[item.fontName];
        items.push({
          str: item.str,
          transform: item.transform as Matrix,
          width: item.width,
          fontFamily: style?.fontFamily ?? "sans-serif",
        });
      }
      return items;
    });
  // A failed read is retried by the next search instead of cached.
  loading.catch(() => pages?.delete(index));
  pages.set(index, loading);
  return loading;
}

/** Share of the run's ascent and descent a highlight covers, as fractions of the font size. */
const ASCENT = 0.9;
const DESCENT = 0.25;

/** Font size of a run in user space. */
export function itemFontSize(item: Pick<PageTextItem, "transform">): number {
  return Math.hypot(item.transform[2], item.transform[3]) || 1;
}

/**
 * The quad (upper-left, upper-right, lower-right, lower-left) covering
 * characters [start, end) of a run, in U-space. Characters are taken as equal
 * width: pdf.js gives only the run's advance, which is close enough to point
 * at a match.
 */
export function itemQuad(
  item: Pick<PageTextItem, "str" | "transform" | "width">,
  start: number,
  end: number,
  pageTransform: Matrix,
): Point[] {
  const [a, b, c, d, e, f] = item.transform;
  const length = Math.hypot(a, b) || 1;
  const height = Math.hypot(c, d) || 1;
  const ux = a / length;
  const uy = b / length;
  const vx = c / height;
  const vy = d / height;
  const n = Math.max(1, item.str.length);
  const t0 = (item.width * start) / n;
  const t1 = (item.width * end) / n;
  const at = (t: number, h: number): Point =>
    applyMatrix(pageTransform, { x: e + ux * t + vx * h, y: f + uy * t + vy * h });
  return [
    at(t0, ASCENT * height),
    at(t1, ASCENT * height),
    at(t1, -DESCENT * height),
    at(t0, -DESCENT * height),
  ];
}

/** The same quad for characters of a line drawn from `origin` along `dir` (U-space, y down). */
export function lineQuad(
  origin: Point,
  dir: readonly [number, number],
  length: number,
  size: number,
  textLength: number,
  start: number,
  end: number,
): Point[] {
  const norm = Math.hypot(dir[0], dir[1]) || 1;
  const ux = dir[0] / norm;
  const uy = dir[1] / norm;
  // Up, in a y-down space, is the direction turned a quarter counterclockwise.
  const vx = uy;
  const vy = -ux;
  const n = Math.max(1, textLength);
  const t0 = (length * start) / n;
  const t1 = (length * end) / n;
  const at = (t: number, h: number): Point => ({
    x: origin.x + ux * t + vx * h,
    y: origin.y + uy * t + vy * h,
  });
  return [
    at(t0, ASCENT * size),
    at(t1, ASCENT * size),
    at(t1, -DESCENT * size),
    at(t0, -DESCENT * size),
  ];
}

export function quadCenter(quad: readonly Point[]): Point {
  const x = quad.reduce((sum, p) => sum + p.x, 0) / quad.length;
  const y = quad.reduce((sum, p) => sum + p.y, 0) / quad.length;
  return { x, y };
}

export function quadBounds(quad: readonly Point[]): Rect {
  return {
    x0: Math.min(...quad.map((p) => p.x)),
    y0: Math.min(...quad.map((p) => p.y)),
    x1: Math.max(...quad.map((p) => p.x)),
    y1: Math.max(...quad.map((p) => p.y)),
  };
}

export function rectContains(r: Rect, p: Point, slack = 0): boolean {
  return p.x >= r.x0 - slack && p.x <= r.x1 + slack && p.y >= r.y0 - slack && p.y <= r.y1 + slack;
}
