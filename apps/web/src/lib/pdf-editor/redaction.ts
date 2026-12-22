import type { DocumentOps, EditDocument, EditObject, Point, Rect } from "@snapotter/shared";
import type { IdFactory } from "./ids";
import { quadBounds } from "./page-text";

/*
 * Redaction marks, pure. A mark is a `redaction` edit object: boxes in one
 * page's U-space, a fill and an optional overlay label. Nothing is removed
 * until the document is saved; the server then deletes the text, image pixels,
 * touched line art and annotations under every box. Pending "redact all
 * matches" entries live in documentOps.redactSearch and are found on save.
 */

export type RedactionObject = Extract<EditObject, { type: "redaction" }>;
export type RedactSearchSpec = DocumentOps["redactSearch"][number];

/** How the Redact tool marks: drag a box, or select text. */
export type RedactMode = "area" | "text";

export const REDACT_MODE_OPTION = "redactMode";
export const REDACT_FILL_OPTION = "redactFill";
export const REDACT_OVERLAY_OPTION = "redactOverlay";

export const DEFAULT_REDACT_FILL = "#000000";
/** The server's limit on overlay text. */
export const MAX_OVERLAY_LENGTH = 200;

export interface RedactionStyle {
  fill: string;
  overlayText: string;
}

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

export function redactMode(options: Record<string, unknown>): RedactMode {
  return options[REDACT_MODE_OPTION] === "text" ? "text" : "area";
}

/** The fill and overlay the next mark gets, from the tool options. */
export function redactionStyle(options: Record<string, unknown>): RedactionStyle {
  const fill = options[REDACT_FILL_OPTION];
  const overlay = options[REDACT_OVERLAY_OPTION];
  return {
    fill:
      typeof fill === "string" && HEX_COLOR.test(fill) ? fill.toLowerCase() : DEFAULT_REDACT_FILL,
    overlayText: typeof overlay === "string" ? overlay.slice(0, MAX_OVERLAY_LENGTH) : "",
  };
}

/** A box with any area; selection and search quads can be degenerate. */
function hasArea(rect: Rect): boolean {
  return rect.x1 - rect.x0 > 0.01 && rect.y1 - rect.y0 > 0.01;
}

/** A mark over one dragged box. */
export function areaRedaction(
  pageId: string,
  rect: Rect,
  style: RedactionStyle,
  id: string,
): RedactionObject {
  return { id, pageId, type: "redaction", rects: [rect], source: "area", ...style };
}

/**
 * Marks over quads (a text selection or a search match): one object per page,
 * one box per quad, the box being the quad's bounds. Pages whose quads have
 * no area are skipped. They are "text" marks: the server removes only the
 * characters under them, so lines above and below survive.
 */
export function quadRedactions(
  pages: readonly { pageId: string; quads: readonly (readonly Point[])[] }[],
  style: RedactionStyle,
  newId: IdFactory,
): RedactionObject[] {
  const out: RedactionObject[] = [];
  for (const page of pages) {
    const rects = page.quads.map((quad) => quadBounds(quad)).filter(hasArea);
    if (rects.length === 0) continue;
    out.push({
      id: newId(),
      pageId: page.pageId,
      type: "redaction",
      rects,
      source: "text",
      ...style,
    });
  }
  return out;
}

/**
 * A "redact all matches" entry for a query, or null for a blank query or one
 * already pending with the same options (the server would count it twice).
 */
export function redactSearchSpec(
  existing: readonly RedactSearchSpec[],
  query: string,
  options: { caseSensitive: boolean; wholeWord: boolean },
  fill: string,
): RedactSearchSpec | null {
  const trimmed = query.trim();
  if (!trimmed) return null;
  const duplicate = existing.some(
    (spec) =>
      spec.query === trimmed &&
      spec.caseSensitive === options.caseSensitive &&
      spec.wholeWord === options.wholeWord &&
      spec.pageIds === "all",
  );
  if (duplicate) return null;
  return { query: trimmed, ...options, pageIds: "all", fill };
}

export function specCoversPage(spec: RedactSearchSpec, pageId: string): boolean {
  return spec.pageIds === "all" || spec.pageIds.includes(pageId);
}

export function isRedaction(object: EditObject): object is RedactionObject {
  return object.type === "redaction";
}

/** The marks of a document grouped by page, in page order (pages without marks left out). */
export function marksByPage(
  doc: Pick<EditDocument, "pages" | "objects">,
): Array<{ pageId: string; pageIndex: number; marks: RedactionObject[] }> {
  const byPage = new Map<string, RedactionObject[]>();
  for (const object of doc.objects) {
    if (!isRedaction(object)) continue;
    const list = byPage.get(object.pageId);
    if (list) list.push(object);
    else byPage.set(object.pageId, [object]);
  }
  const out: Array<{ pageId: string; pageIndex: number; marks: RedactionObject[] }> = [];
  doc.pages.forEach((page, pageIndex) => {
    const marks = byPage.get(page.id);
    if (marks) out.push({ pageId: page.id, pageIndex, marks });
  });
  return out;
}

export interface RedactionSummary {
  /** Marks on pages still in the document. */
  marks: number;
  /** Pages carrying at least one mark. */
  markedPages: number;
  /** Pending "redact all matches" entries. */
  searches: number;
}

export function redactionSummary(
  doc: Pick<EditDocument, "pages" | "objects" | "document">,
): RedactionSummary {
  const pages = marksByPage(doc);
  return {
    marks: pages.reduce((sum, page) => sum + page.marks.length, 0),
    markedPages: pages.length,
    searches: doc.document.redactSearch.length,
  };
}

export function hasRedactions(doc: Pick<EditDocument, "pages" | "objects" | "document">): boolean {
  const summary = redactionSummary(doc);
  return summary.marks > 0 || summary.searches > 0;
}

/** Text drawn on a fill stays readable: black on light fills, white on dark ones (as the server picks). */
export function overlayTextColor(fill: string): string {
  const value = HEX_COLOR.test(fill) ? fill : DEFAULT_REDACT_FILL;
  const r = Number.parseInt(value.slice(1, 3), 16) / 255;
  const g = Number.parseInt(value.slice(3, 5), 16) / 255;
  const b = Number.parseInt(value.slice(5, 7), 16) / 255;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.5 ? "#ffffff" : "#000000";
}

/** The overlay label's size in a box, as the server sets it. */
export function overlayFontSize(rect: Rect): number {
  return Math.max(4, Math.min(11, (rect.y1 - rect.y0) * 0.8));
}

/**
 * One key per mark (on a page still in the document) and per search entry, so
 * a save confirmation can tell what it already covered.
 */
export function redactionKeys(doc: Pick<EditDocument, "pages" | "objects" | "document">): string[] {
  const marks = marksByPage(doc).flatMap((page) => page.marks.map((mark) => `mark:${mark.id}`));
  const searches = doc.document.redactSearch.map(
    (spec) =>
      `search:${JSON.stringify([spec.query, spec.caseSensitive, spec.wholeWord, spec.pageIds])}`,
  );
  return [...marks, ...searches];
}

/** True when the document has a mark or search entry outside `covered`. */
export function hasNewRedactions(
  doc: Pick<EditDocument, "pages" | "objects" | "document">,
  covered: ReadonlySet<string>,
): boolean {
  return redactionKeys(doc).some((key) => !covered.has(key));
}
