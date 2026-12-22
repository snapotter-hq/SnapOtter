import type { DocumentOps, Matrix, Rect } from "@snapotter/shared";

/*
 * Header, footer, Bates numbers and watermarks as the server places them
 * (packages/ai/python/pdfedit_docops.py). Everything is laid out in the
 * page's displayed frame, in points from its top-left corner, so the text is
 * upright whatever /Rotate the page has. Keep the constants and formulas in
 * step with that file.
 */

export type HeaderFooterSpec = NonNullable<DocumentOps["headerFooter"]>;
export type BatesSpec = NonNullable<DocumentOps["bates"]>;
export type WatermarkSpec = NonNullable<DocumentOps["watermark"]>;
export type PageRangeSpec = HeaderFooterSpec["pages"];
export type Align = "left" | "center" | "right";

export const LINE_HEIGHT = 1.2;
const BOX_SLACK = 1.5;
/** Most tiles one watermark places per page; wider spacing is used beyond it. */
export const MAX_TILES = 400;

export interface Size {
  width: number;
  height: number;
}

export interface TextItem {
  key: string;
  text: string;
  align: Align;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Zero-based indexes of the output pages a range selects (1-based, inclusive). */
export function selectedPages(pages: PageRangeSpec, total: number, skipFirst = false): number[] {
  const first = pages === "all" ? 1 : Math.max(1, pages.from);
  const last = pages === "all" ? total : Math.min(total, pages.to);
  const out: number[] = [];
  for (let i = first - 1; i < last; i++) if (!(skipFirst && i === 0)) out.push(i);
  return out;
}

/** Plain replacement, as the server does: other braces in the text stay. */
export function fillTokens(
  text: string,
  values: { page: number; pages: number; date: string; title: string },
): string {
  return text
    .split("{page}")
    .join(String(values.page))
    .split("{pages}")
    .join(String(values.pages))
    .split("{date}")
    .join(values.date)
    .split("{title}")
    .join(values.title);
}

/** The ISO date the API passes to the server (UTC), so {date} previews as it saves. */
export function todayIso(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export function batesLabel(
  spec: Pick<BatesSpec, "prefix" | "suffix" | "start" | "digits">,
  ordinal: number,
): string {
  const number = String(spec.start + ordinal).padStart(spec.digits, "0");
  return `${spec.prefix}${number}${spec.suffix}`;
}

/** The title {title} resolves to: the metadata op when set, else the file's own. */
export function resolveTitle(ops: Pick<DocumentOps, "metadata">, fileTitle: string): string {
  return ops.metadata ? ops.metadata.title : fileTitle;
}

/** A page's size as displayed (the page's own /Rotate applied). */
export function displayedSize(width: number, height: number, rotate: number): Size {
  return rotate === 90 || rotate === 270 ? { width: height, height: width } : { width, height };
}

/**
 * The frame the marks are laid out in: the visible page box (the user crop,
 * which the server applies before it draws them) turned by the page's own
 * /Rotate. `toU` maps a point in that frame to U-space.
 */
export function marksFrame(box: Rect, rotate: number): { size: Size; toU: Matrix } {
  const w = box.x1 - box.x0;
  const h = box.y1 - box.y0;
  const turn = (((rotate % 360) + 360) % 360) as 0 | 90 | 180 | 270;
  const size = displayedSize(w, h, turn);
  const toU: Matrix =
    turn === 90
      ? [0, -1, 1, 0, box.x0, box.y0 + h]
      : turn === 180
        ? [-1, 0, 0, -1, box.x0 + w, box.y0 + h]
        : turn === 270
          ? [0, 1, -1, 0, box.x0 + w, box.y0]
          : [1, 0, 0, 1, box.x0, box.y0];
  return { size, toU };
}

function lineBox(size: number): number {
  return size * LINE_HEIGHT * BOX_SLACK;
}

/** The header and footer text boxes of one page, empty ones left out. */
export function headerFooterItems(
  spec: HeaderFooterSpec,
  view: Size,
  values: { page: number; pages: number; date: string; title: string },
): TextItem[] {
  const margin = spec.margin;
  const line = lineBox(spec.size);
  const items: TextItem[] = [];
  const bands = [
    { band: "header" as const, top: margin },
    { band: "footer" as const, top: view.height - margin - line },
  ];
  for (const { band, top } of bands) {
    for (const align of ["left", "center", "right"] as const) {
      const text = fillTokens(spec[band][align], values);
      if (text.trim() === "") continue;
      items.push({
        key: `${band}-${align}`,
        text,
        align,
        x: margin,
        y: top,
        width: view.width - 2 * margin,
        height: line,
      });
    }
  }
  return items;
}

const POSITIONS: Record<BatesSpec["position"], { vertical: "top" | "bottom"; align: Align }> = {
  "top-left": { vertical: "top", align: "left" },
  "top-center": { vertical: "top", align: "center" },
  "top-right": { vertical: "top", align: "right" },
  "bottom-left": { vertical: "bottom", align: "left" },
  "bottom-center": { vertical: "bottom", align: "center" },
  "bottom-right": { vertical: "bottom", align: "right" },
};

export function batesItem(spec: BatesSpec, view: Size, label: string): TextItem {
  const { vertical, align } = POSITIONS[spec.position];
  const line = lineBox(spec.size);
  const top = vertical === "top" ? spec.margin : view.height - spec.margin - line;
  return {
    key: "bates",
    text: label,
    align,
    x: spec.margin,
    y: top,
    width: view.width - 2 * spec.margin,
    height: line,
  };
}

/** The bounding box of a w x h box turned by `angle` degrees about its center. */
export function turnedSize(width: number, height: number, angle: number): Size {
  const rad = (angle * Math.PI) / 180;
  const c = Math.abs(Math.cos(rad));
  const s = Math.abs(Math.sin(rad));
  return { width: width * c + height * s, height: width * s + height * c };
}

/** Size of one text watermark before it is turned: longest line plus padding. */
export function watermarkTextSize(
  text: string,
  size: number,
  measure: (line: string) => number,
): Size {
  const lines = text.split("\n");
  const widest = Math.max(0, ...lines.map(measure));
  return { width: widest + size * 2, height: lines.length * size * LINE_HEIGHT + size * 0.6 };
}

/** Size of one image watermark before it is turned, fitted to the page. */
export function watermarkImageSize(
  natural: Size,
  view: Size,
  position: WatermarkSpec["position"],
): Size {
  const limitW = position === "tile" ? 0.25 * Math.min(view.width, view.height) : 0.6 * view.width;
  const limitH = position === "tile" ? limitW : 0.6 * view.height;
  const k = Math.min(limitW / natural.width, limitH / natural.height);
  return { width: natural.width * k, height: natural.height * k };
}

/** Gap between tiles. */
export function tileGap(spec: Pick<WatermarkSpec, "kind" | "size">): number {
  return spec.kind === "text" ? Math.max(spec.size * 2, 24) : 24;
}

/** Top-left corners of the tiles covering the view, the grid centered. */
export function tileOrigins(view: Size, cell: Size, gap: number): Array<{ x: number; y: number }> {
  let stepX = cell.width + gap;
  let stepY = cell.height + gap;
  let cols = Math.ceil(view.width / stepX) + 1;
  let rows = Math.ceil(view.height / stepY) + 1;
  if (cols * rows > MAX_TILES) {
    const grow = Math.sqrt((cols * rows) / MAX_TILES);
    stepX *= grow;
    stepY *= grow;
    cols = Math.ceil(view.width / stepX) + 1;
    rows = Math.ceil(view.height / stepY) + 1;
  }
  const xStart = view.width / 2 - cell.width / 2 - Math.floor(cols / 2) * stepX;
  const yStart = view.height / 2 - cell.height / 2 - Math.floor(rows / 2) * stepY;
  const out: Array<{ x: number; y: number }> = [];
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) out.push({ x: xStart + c * stepX, y: yStart + r * stepY });
  return out;
}

export interface WatermarkPlacement {
  /** Center of one instance, in points from the displayed page's top-left. */
  cx: number;
  cy: number;
}

/** Where the watermark's instances sit on a page, given one instance's unturned size. */
export function watermarkPlacements(
  spec: Pick<WatermarkSpec, "position" | "rotation" | "kind" | "size">,
  view: Size,
  instance: Size,
): WatermarkPlacement[] {
  const cell = turnedSize(instance.width, instance.height, spec.rotation);
  if (spec.position !== "tile") return [{ cx: view.width / 2, cy: view.height / 2 }];
  return tileOrigins(view, cell, tileGap(spec)).map((o) => ({
    cx: o.x + cell.width / 2,
    cy: o.y + cell.height / 2,
  }));
}

/** 1-based inclusive range from two typed numbers, or null when it selects nothing. */
export function parsePageRange(from: string, to: string, total: number): PageRangeSpec | null {
  const a = Number.parseInt(from, 10);
  const b = Number.parseInt(to, 10);
  if (!Number.isInteger(a) || !Number.isInteger(b)) return null;
  if (a < 1 || b < a || b > total) return null;
  return { from: a, to: b };
}
