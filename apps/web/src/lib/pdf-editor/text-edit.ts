import type { EditObject, FontSpec, InspectSpan, Point, Rect } from "@snapotter/shared";
import type { PreviewFontCss } from "./fonts";

/*
 * Editing the PDF's own text, one span at a time. A span edit (textEdit) is
 * keyed to its span by page and bounding box: the server finds the span again
 * by box overlap and its original text, removes its glyphs and writes the new
 * text at the same origin along the line direction. These helpers keep the
 * preview to the same rules.
 */

export type TextEdit = Extract<EditObject, { type: "textEdit" }>;

// PyMuPDF span flags (pdfedit_text.FLAG_*).
export const FLAG_ITALIC = 2;
export const FLAG_SERIF = 4;
export const FLAG_MONO = 8;
export const FLAG_BOLD = 16;

/** Same as pdfedit_text.OVERFLOW_SLACK. */
const OVERFLOW_SLACK = 0.5;

const ORIGINAL_STACKS = {
  sans: 'Helvetica, Arial, "Liberation Sans", "Nimbus Sans", system-ui, sans-serif',
  serif: 'Times, "Times New Roman", "Liberation Serif", "Nimbus Roman", Georgia, serif',
  mono: 'Courier, "Courier New", "Liberation Mono", ui-monospace, Menlo, monospace',
};

export function fontClassOfFlags(flags: number): keyof typeof ORIGINAL_STACKS {
  if (flags & FLAG_MONO) return "mono";
  if (flags & FLAG_SERIF) return "serif";
  return "sans";
}

/**
 * The look-alike CSS an original font previews with: its class from the span
 * flags, bold or italic when the flags or the edit ask for it (as the server's
 * pdfedit_text._style combines them).
 */
export function originalFontCss(
  flags: number,
  spec?: Pick<FontSpec, "bold" | "italic">,
): PreviewFontCss {
  return {
    fontFamily: ORIGINAL_STACKS[fontClassOfFlags(flags)],
    fontWeight: flags & FLAG_BOLD || spec?.bold ? "bold" : "normal",
    fontStyle: flags & FLAG_ITALIC || spec?.italic ? "italic" : "normal",
  };
}

/** Whether a span's own font can be kept: the server reuses only an embedded font it can extract. */
export function canReuseOriginalFont(span: Pick<InspectSpan, "font">): boolean {
  return span.font.xref !== null && span.font.embedded;
}

const BOX_EPS = 0.05;

export function sameBox(a: Rect, b: Rect): boolean {
  return (
    Math.abs(a.x0 - b.x0) < BOX_EPS &&
    Math.abs(a.y0 - b.y0) < BOX_EPS &&
    Math.abs(a.x1 - b.x1) < BOX_EPS &&
    Math.abs(a.y1 - b.y1) < BOX_EPS
  );
}

/** The edit already made to this span, if any: one textEdit per span. */
export function findSpanEdit(
  objects: readonly EditObject[],
  pageId: string,
  span: Pick<InspectSpan, "bbox" | "text">,
): TextEdit | undefined {
  return objects.find(
    (o): o is TextEdit =>
      o.type === "textEdit" &&
      o.pageId === pageId &&
      o.originalText === span.text &&
      sameBox(o.bbox, span.bbox),
  );
}

/** The inspect span an edit belongs to. */
export function spanOfEdit(
  spans: readonly InspectSpan[],
  edit: Pick<TextEdit, "bbox" | "originalText">,
): InspectSpan | undefined {
  return spans.find((s) => s.text === edit.originalText && sameBox(s.bbox, edit.bbox));
}

/** A new edit of `span` to `text`, keeping the original font, size and colour. */
export function newSpanEdit(id: string, pageId: string, span: InspectSpan, text: string): TextEdit {
  return {
    id,
    pageId,
    type: "textEdit",
    bbox: { ...span.bbox },
    origin: { ...span.origin },
    dir: [span.dir[0], span.dir[1]],
    originalText: span.text,
    text,
    font: { family: "original", bold: false, italic: false },
    originalFont: { name: span.font.name, xref: span.font.xref, flags: span.font.flags },
    size: span.font.size,
    color: span.font.color,
    ocr: span.invisible,
  };
}

export function unitDir(dir: readonly [number, number]): [number, number] {
  const length = Math.hypot(dir[0], dir[1]);
  return length === 0 ? [1, 0] : [dir[0] / length, dir[1] / length];
}

/** Rotation of the line in degrees, clockwise in U-space (y down). */
export function dirAngle(dir: readonly [number, number]): number {
  const [dx, dy] = unitDir(dir);
  return (Math.atan2(dy, dx) * 180) / Math.PI;
}

function corners(r: Rect): Point[] {
  return [
    { x: r.x0, y: r.y0 },
    { x: r.x1, y: r.y0 },
    { x: r.x0, y: r.y1 },
    { x: r.x1, y: r.y1 },
  ];
}

/** How far the original span reaches past its origin along its line (pdfedit_text._line_extent). */
export function lineExtent(edit: Pick<TextEdit, "bbox" | "origin" | "dir">): number {
  const [dx, dy] = unitDir(edit.dir);
  const along = corners(edit.bbox).map(
    (c) => (c.x - edit.origin.x) * dx + (c.y - edit.origin.y) * dy,
  );
  return Math.max(0, ...along);
}

/** First strong character decides, like pdfedit_text._is_rtl. */
export function isRtlText(text: string): boolean {
  for (const c of text) {
    if (/[֐-ࣿיִ-﷿ﹰ-﻿]/.test(c)) return true;
    if (/\p{L}/u.test(c)) return false;
  }
  return false;
}

export interface LineSpan {
  origin: Point;
  dir: readonly [number, number];
  bbox: Rect;
}

/**
 * Whether new text `advance` points long, written for this edit, is longer
 * than the original span and reaches a span that follows it on the same line
 * (or precedes it, right to left). Port of pdfedit_text._runs_into_next_span,
 * so the preview flags what the save will warn about as TEXT_OVERFLOW.
 */
export function runsIntoNextSpan(
  edit: Pick<TextEdit, "bbox" | "origin" | "dir" | "size">,
  advance: number,
  rtl: boolean,
  others: readonly LineSpan[],
): boolean {
  const [dx, dy] = unitDir(edit.dir);
  const reach = lineExtent(edit);
  if (advance <= reach + OVERFLOW_SLACK) return false;
  const { origin, size } = edit;
  for (const other of others) {
    const [odx, ody] = unitDir(other.dir);
    if (odx * dx + ody * dy < 0.99) continue;
    const ox = other.origin.x - origin.x;
    const oy = other.origin.y - origin.y;
    if (Math.abs(oy * dx - ox * dy) > size * 0.25) continue;
    const along = corners(other.bbox).map((c) => (c.x - origin.x) * dx + (c.y - origin.y) * dy);
    const start = Math.min(...along);
    const end = Math.max(...along);
    if (rtl) {
      if (reach - advance < end && end <= OVERFLOW_SLACK) return true;
    } else if (reach - OVERFLOW_SLACK <= start && start < advance) {
      return true;
    }
  }
  return false;
}

/** The other spans of a page with visible text, the ones an edit can run into. */
export function otherLineSpans(spans: readonly InspectSpan[], self: Rect): LineSpan[] {
  return spans.filter((s) => s.text.trim() !== "" && !sameBox(s.bbox, self));
}

let measureCtx: CanvasRenderingContext2D | null | undefined;

/** Width in points of `text` set at `size` points in `font`, from canvas text metrics. */
export function measureTextWidth(text: string, size: number, font: PreviewFontCss): number | null {
  if (measureCtx === undefined) {
    measureCtx =
      typeof document === "undefined" ? null : document.createElement("canvas").getContext("2d");
  }
  if (!measureCtx) return null;
  // Measure at a fixed large size and scale: small canvas font sizes round metrics.
  const probe = 100;
  measureCtx.font = `${font.fontStyle} ${font.fontWeight} ${probe}px ${font.fontFamily}`;
  return (measureCtx.measureText(text).width * size) / probe;
}
