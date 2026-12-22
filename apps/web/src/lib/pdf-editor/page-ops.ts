import type { EditDocument } from "@snapotter/shared";
import { removePages } from "./doc-commands";

/** The pages panel's selection: page ids, plus the page a shift-click ranges from. */
export interface PageSelection {
  ids: readonly string[];
  anchor: string | null;
}

export const EMPTY_PAGE_SELECTION: PageSelection = { ids: [], anchor: null };

/**
 * The selection after a click on page `id`: a plain click picks that page
 * alone, `toggle` (Ctrl/Cmd, or a tap in touch selection) adds or drops it,
 * and `range` (Shift) selects every page from the anchor to it in document order.
 */
export function clickSelection(
  current: PageSelection,
  order: readonly string[],
  id: string,
  mode: "single" | "toggle" | "range",
): PageSelection {
  if (mode === "toggle") {
    const has = current.ids.includes(id);
    const ids = has ? current.ids.filter((x) => x !== id) : [...current.ids, id];
    return { ids: sortByOrder(ids, order), anchor: id };
  }
  if (mode === "range") {
    const anchor = current.anchor && order.includes(current.anchor) ? current.anchor : id;
    const a = order.indexOf(anchor);
    const b = order.indexOf(id);
    if (b < 0) return current;
    const [from, to] = a <= b ? [a, b] : [b, a];
    return { ids: order.slice(from, to + 1), anchor };
  }
  return { ids: [id], anchor: id };
}

/** Selected ids still in the document, in document order; the anchor drops when its page went. */
export function pruneSelection(current: PageSelection, order: readonly string[]): PageSelection {
  const present = new Set(order);
  const ids = sortByOrder(
    current.ids.filter((id) => present.has(id)),
    order,
  );
  const anchor = current.anchor && present.has(current.anchor) ? current.anchor : null;
  if (
    anchor === current.anchor &&
    ids.length === current.ids.length &&
    ids.every((id, i) => id === current.ids[i])
  ) {
    return current;
  }
  return { ids, anchor };
}

function sortByOrder(ids: readonly string[], order: readonly string[]): string[] {
  const at = new Map(order.map((id, i) => [id, i]));
  return [...ids].sort((a, b) => (at.get(a) ?? 0) - (at.get(b) ?? 0));
}

/**
 * Where movePages should put `moving` (the dragged page, or the whole
 * selection when the dragged page is in it) after a drop on `overId`: the
 * index in the page list left once the moving pages are lifted out. Dragging
 * down lands after the page dropped on, dragging up before it. Null when the
 * drop changes nothing.
 */
export function dropIndex(
  order: readonly string[],
  moving: readonly string[],
  activeId: string,
  overId: string,
): number | null {
  if (activeId === overId) return null;
  const lifted = new Set(moving);
  if (lifted.has(overId)) return null;
  const from = order.indexOf(activeId);
  const over = order.indexOf(overId);
  if (from < 0 || over < 0) return null;
  const rest = order.filter((id) => !lifted.has(id));
  const at = rest.indexOf(overId);
  return from < over ? at + 1 : at;
}

/**
 * Where movePages should put `moving` to shift it one place earlier (-1) or
 * later (1): an index in the list left once the moving pages are lifted out.
 * A scattered selection gathers at its first page. Null at either end.
 */
export function stepIndex(
  order: readonly string[],
  moving: readonly string[],
  step: -1 | 1,
): number | null {
  const lifted = new Set(moving);
  const first = order.findIndex((id) => lifted.has(id));
  if (first < 0) return null;
  const before = order.slice(0, first).filter((id) => !lifted.has(id)).length;
  const restLength = order.length - order.filter((id) => lifted.has(id)).length;
  const to = before + step;
  return to < 0 || to > restLength ? null : to;
}

/** The ids a page action works on: the selection, else the current page. */
export function actionTargets(
  selection: readonly string[],
  order: readonly string[],
  currentIndex: number,
): string[] {
  if (selection.length > 0) return sortByOrder(selection, order);
  const current = order[Math.min(Math.max(currentIndex, 0), order.length - 1)];
  return current ? [current] : [];
}

export type LengthUnit = "mm" | "cm" | "in" | "pt";

const POINTS_PER: Record<LengthUnit, number> = { mm: 72 / 25.4, cm: 72 / 2.54, in: 72, pt: 1 };

export function toPoints(value: number, unit: LengthUnit): number {
  return value * POINTS_PER[unit];
}

export const A4_SIZE = { width: 595.28, height: 841.89 };
export const LETTER_SIZE = { width: 612, height: 792 };
/** PDF viewers cap a page side at 200 inches (14,400 points). */
export const MAX_PAGE_SIDE = 14_400;
export const MIN_PAGE_SIDE = 3;

export type BlankSizeChoice =
  | { kind: "current" }
  | { kind: "a4" }
  | { kind: "letter" }
  | { kind: "custom"; width: number; height: number; unit: LengthUnit };

/**
 * A blank page's size in points, or null for a custom size outside the PDF
 * limits. `current` is the current page as displayed (its rotation applied).
 */
export function blankPageSize(
  choice: BlankSizeChoice,
  current: { width: number; height: number },
): { width: number; height: number } | null {
  if (choice.kind === "a4") return A4_SIZE;
  if (choice.kind === "letter") return LETTER_SIZE;
  const size =
    choice.kind === "current"
      ? current
      : {
          width: toPoints(choice.width, choice.unit),
          height: toPoints(choice.height, choice.unit),
        };
  const ok = (v: number) => Number.isFinite(v) && v >= MIN_PAGE_SIDE && v <= MAX_PAGE_SIDE;
  if (!ok(size.width) || !ok(size.height)) return null;
  return { width: round2(size.width), height: round2(size.height) };
}

/** Resolution an image page is laid out at when it keeps the picture's own size. */
export const IMAGE_PAGE_DPI = 150;

/**
 * The page for a picture `pixels` big: at 150 dpi (the page is the picture's
 * print size), or an A4 page turned to the picture's orientation, which the
 * server fits the picture into.
 */
export function imagePageSize(
  pixels: { width: number; height: number },
  mode: "dpi" | "a4",
): { width: number; height: number } {
  if (mode === "a4") {
    return pixels.width > pixels.height
      ? { width: A4_SIZE.height, height: A4_SIZE.width }
      : A4_SIZE;
  }
  const side = (px: number) =>
    round2(Math.min(MAX_PAGE_SIDE, Math.max(MIN_PAGE_SIDE, (px * 72) / IMAGE_PAGE_DPI)));
  return { width: side(pixels.width), height: side(pixels.height) };
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

/**
 * The document with only `keep` pages, in document order, cleaned the way a
 * removal is (objects, bookmarks and labels on the other pages go). The input
 * is never changed; null when no kept page is in it.
 */
export function extractDocument(doc: EditDocument, keep: readonly string[]): EditDocument | null {
  const kept = new Set(keep);
  if (!doc.pages.some((page) => kept.has(page.id))) return null;
  const others = doc.pages.filter((page) => !kept.has(page.id)).map((page) => page.id);
  if (others.length === 0) return doc;
  return removePages(doc, others)?.apply(doc) ?? null;
}

/** Whether a page carries edits (objects, annotation or field changes) a removal would drop. */
export function pageHasEdits(doc: EditDocument, pageId: string): boolean {
  return doc.objects.some((object) => object.pageId === pageId);
}
