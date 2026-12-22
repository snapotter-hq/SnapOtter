import type { Matrix, Rect } from "@snapotter/shared";
import type { PDFDocumentProxy } from "pdfjs-dist";
import {
  assemblePageText,
  type CharRange,
  diffText,
  type PageText,
  type TextHunk,
} from "./compare";
import { itemQuad, type PageTextItem, pageTextItems, quadBounds } from "./page-text";

/*
 * Browser glue for the text comparison: read a page's text from pdf.js, diff
 * it, and turn each change's character range into boxes on the displayed page.
 */

export interface CompareHunk extends TextHunk {
  id: string;
  /** 0-based page index in both documents. */
  page: number;
  /** Boxes in page points of the displayed page (y down, rotation applied). */
  aRects: Rect[];
  bRects: Rect[];
  aAnchorRects: Rect[];
  bAnchorRects: Rect[];
}

function rangeRects(
  text: PageText,
  items: readonly PageTextItem[],
  range: CharRange | null,
  transform: Matrix,
): Rect[] {
  if (!range) return [];
  const rects: Rect[] = [];
  for (const span of text.spans) {
    const start = Math.max(range.start, span.start);
    const end = Math.min(range.end, span.end);
    if (start >= end) continue;
    const item = items[span.run];
    rects.push(quadBounds(itemQuad(item, start - span.start, end - span.start, transform)));
  }
  return rects;
}

async function pageSide(proxy: PDFDocumentProxy, index: number) {
  const items = await pageTextItems(proxy, index);
  const page = await proxy.getPage(index + 1);
  const transform = page.getViewport({ scale: 1 }).transform as Matrix;
  page.cleanup();
  return { items, text: assemblePageText(items), transform };
}

/** The word-level changes between page `index` of two documents, with their boxes. */
export async function comparePageText(
  a: PDFDocumentProxy,
  b: PDFDocumentProxy,
  index: number,
): Promise<CompareHunk[]> {
  const [sa, sb] = await Promise.all([pageSide(a, index), pageSide(b, index)]);
  return diffText(sa.text.text, sb.text.text).map((hunk, n) => ({
    ...hunk,
    id: `${index}-${n}`,
    page: index,
    aRects: rangeRects(sa.text, sa.items, hunk.a, sa.transform),
    bRects: rangeRects(sb.text, sb.items, hunk.b, sb.transform),
    aAnchorRects: rangeRects(sa.text, sa.items, hunk.aAnchor, sa.transform),
    bAnchorRects: rangeRects(sb.text, sb.items, hunk.bAnchor, sb.transform),
  }));
}
