import {
  applyMatrix,
  type DocumentOps,
  type InspectSpan,
  type Matrix,
  type Point,
} from "@snapotter/shared";
import type { PreviewFontCss } from "./fonts";
import {
  itemFontSize,
  itemQuad,
  lineQuad,
  type MeasureText,
  type PageTextItem,
  quadCenter,
  rectContains,
} from "./page-text";
import { lineExtent, originalFontCss, type TextEdit } from "./text-edit";
import { type MatchOptions, matchRanges, replaceMatches } from "./text-search";

/*
 * Find and replace over one page. The page shows its original text (pdf.js)
 * with span edits drawn on top, so a page's searchable text is the original
 * runs outside every edited span plus the new text of each edit. Pending
 * "replace all" entries hide the matches they will replace, and an edited
 * span is never touched by them (the server lets explicit edits win).
 */

export type ReplaceSpec = DocumentOps["replaceAll"][number];

export type SearchHitTarget =
  | { kind: "item"; itemIndex: number; start: number; end: number }
  | { kind: "edit"; objectId: string; start: number; end: number };

export interface SearchHit {
  id: string;
  pageId: string;
  /** Position in doc.pages. */
  pageIndex: number;
  /** U-space quad: upper-left, upper-right, lower-right, lower-left. */
  quad: Point[];
  before: string;
  match: string;
  after: string;
  target: SearchHitTarget;
  /** The match lies outside its page's crop: counted and listed, but never navigated to. */
  hidden?: boolean;
}

export interface PendingReplacement {
  id: string;
  pageId: string;
  /** U-space quad of the whole run the replacement rewrites. */
  quad: Point[];
  /** Baseline start of the run in U-space, its direction and font size. */
  origin: Point;
  angle: number;
  size: number;
  fontFamily: string;
  fontWeight: "normal" | "bold";
  fontStyle: "normal" | "italic";
  color: string;
  text: string;
}

export interface PageSearchInput {
  pageId: string;
  pageIndex: number;
  items: readonly PageTextItem[];
  /** PDF user space -> U-space. */
  pageTransform: Matrix;
  edits: readonly TextEdit[];
  replaceSpecs: readonly ReplaceSpec[];
  /** The CSS an edit previews with (catalog fonts need the loaded faces); flags-based by default. */
  editFont?: (edit: TextEdit) => PreviewFontCss;
  /** Text widths; canvas metrics by default. */
  measure?: MeasureText;
  /** The page's spans from inspect, when it has been inspected: they give runs their look. */
  spans?: readonly InspectSpan[];
}

function defaultEditFont(edit: TextEdit): PreviewFontCss {
  return originalFontCss(edit.originalFont.flags, edit.font);
}

const SNIPPET = 32;
/** Points a run's centre may sit outside an edited span's box and still be inside it. */
const EDIT_SLACK = 0.5;

function snippet(text: string, start: number, end: number) {
  const before = text.slice(Math.max(0, start - SNIPPET), start);
  const after = text.slice(end, end + SNIPPET);
  return {
    before: (start > SNIPPET ? "…" : "") + before.trimStart(),
    match: text.slice(start, end),
    after: after.trimEnd() + (end + SNIPPET < text.length ? "…" : ""),
  };
}

function specOptions(spec: ReplaceSpec): MatchOptions {
  return { caseSensitive: spec.caseSensitive, wholeWord: spec.wholeWord };
}

function insideEdit(edits: readonly TextEdit[], quad: Point[]): boolean {
  const center = quadCenter(quad);
  return edits.some((edit) => rectContains(edit.bbox, center, EDIT_SLACK));
}

/** Matches on the page, in reading order of its runs, edits last. */
export function searchPage(
  input: PageSearchInput,
  query: string,
  options: MatchOptions,
): SearchHit[] {
  const hits: SearchHit[] = [];
  input.items.forEach((item, itemIndex) => {
    const ranges = matchRanges(item.str, query, options);
    if (ranges.length === 0) return;
    const pending = input.replaceSpecs.flatMap((spec) =>
      matchRanges(item.str, spec.find, specOptions(spec)),
    );
    for (const [start, end] of ranges) {
      const quad = itemQuad(item, start, end, input.pageTransform, input.measure);
      if (insideEdit(input.edits, quad)) continue;
      if (pending.some(([s, e]) => s < end && start < e)) continue;
      hits.push({
        id: `${input.pageId}:i${itemIndex}:${start}`,
        pageId: input.pageId,
        pageIndex: input.pageIndex,
        quad,
        ...snippet(item.str, start, end),
        target: { kind: "item", itemIndex, start, end },
      });
    }
  });
  for (const edit of input.edits) {
    for (const [start, end] of matchRanges(edit.text, query, options)) {
      hits.push({
        id: `${input.pageId}:e${edit.id}:${start}`,
        pageId: input.pageId,
        pageIndex: input.pageIndex,
        quad: lineQuad(
          edit.origin,
          edit.dir,
          edit.size,
          edit.text,
          start,
          end,
          (input.editFont ?? defaultEditFont)(edit),
          input.measure,
          lineExtent(edit),
        ),
        ...snippet(edit.text, start, end),
        target: { kind: "edit", objectId: edit.id, start, end },
      });
    }
  }
  return hits;
}

/** How each run outside the page's edits reads once the pending replace-all entries apply. */
export function pendingReplacements(input: PageSearchInput): PendingReplacement[] {
  if (input.replaceSpecs.length === 0) return [];
  const out: PendingReplacement[] = [];
  input.items.forEach((item, itemIndex) => {
    let text = item.str;
    let changed = false;
    for (const spec of input.replaceSpecs) {
      const next = replaceMatches(text, spec.find, spec.replace, specOptions(spec));
      if (next.count > 0) {
        text = next.text;
        changed = true;
      }
    }
    if (!changed) return;
    const quad = itemQuad(item, 0, item.str.length, input.pageTransform, input.measure);
    if (insideEdit(input.edits, quad)) return;
    const [a, b, , , e, f] = item.transform;
    const po = applyMatrix(input.pageTransform, { x: e, y: f });
    const pa = applyMatrix(input.pageTransform, { x: e + a, y: f + b });
    const center = quadCenter(quad);
    const span = input.spans?.find((sp) => rectContains(sp.bbox, center, EDIT_SLACK));
    const look = span
      ? { ...originalFontCss(span.font.flags), color: span.font.color }
      : {
          fontFamily: item.fontFamily,
          fontWeight: "normal" as const,
          fontStyle: "normal" as const,
          color: "#000000",
        };
    out.push({
      ...look,
      id: `${input.pageId}:r${itemIndex}`,
      pageId: input.pageId,
      quad,
      origin: po,
      angle: (Math.atan2(pa.y - po.y, pa.x - po.x) * 180) / Math.PI,
      size: itemFontSize(item),
      text,
    });
  });
  return out;
}
