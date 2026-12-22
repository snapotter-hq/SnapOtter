import type { InspectPage, InspectSpan } from "@snapotter/shared";
import { inspectPages } from "@/lib/pdf-editor/api";
import type { SearchHit } from "@/lib/pdf-editor/page-search";
import { quadCenter, rectContains } from "@/lib/pdf-editor/page-text";
import { withSessionRecovery } from "@/lib/pdf-editor/session-recovery";
import { lineExtent, unitDir } from "@/lib/pdf-editor/text-edit";
import { type MatchOptions, matchRanges } from "@/lib/pdf-editor/text-search";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { useSearchStore } from "./search-store";
import { commitSpanText } from "./text-edit-actions";

/** Inspect a page of the session PDF now if the lazy loader has not reached it. */
async function ensureInspected(index: number): Promise<InspectPage | undefined> {
  const known = usePdfEditorStore.getState().inspect.pages.get(index);
  if (known) return known;
  const result = await withSessionRecovery((id) => inspectPages(id, index, index));
  usePdfEditorStore.getState().mergeInspect({ pages: result.pages });
  return result.pages.find((page) => page.index === index);
}

/** Points a match's centre may sit outside its span's box. */
const SPAN_SLACK = 1;

/**
 * The span holding a match found in the pdf.js text, and the match's range in
 * the span's text: the span around the match's centre whose text has the
 * query, taking the occurrence nearest that centre along the line.
 */
export function locateSpanMatch(
  spans: readonly InspectSpan[],
  hit: Pick<SearchHit, "quad">,
  query: string,
  options: MatchOptions,
): { span: InspectSpan; start: number; end: number } | null {
  const center = quadCenter(hit.quad);
  let best: { span: InspectSpan; start: number; end: number; distance: number } | null = null;
  for (const span of spans) {
    if (!rectContains(span.bbox, center, SPAN_SLACK)) continue;
    const ranges = matchRanges(span.text, query, options);
    const [dx, dy] = unitDir(span.dir);
    const reach = lineExtent(span);
    const along = (center.x - span.origin.x) * dx + (center.y - span.origin.y) * dy;
    const n = Math.max(1, span.text.length);
    for (const [start, end] of ranges) {
      const distance = Math.abs((reach * (start + end)) / 2 / n - along);
      if (!best || distance < best.distance) best = { span, start, end, distance };
    }
  }
  return best ? { span: best.span, start: best.start, end: best.end } : null;
}

/**
 * Replace one match. A match in an edited span changes that edit; a match in
 * the PDF's own text becomes an edit of its span. Resolves false when the
 * match cannot be tied to one span (it crosses spans, or the page has no
 * inspect data).
 */
export async function replaceHit(hit: SearchHit): Promise<boolean> {
  const { query, replacement, caseSensitive, wholeWord } = useSearchStore.getState();
  const options = { caseSensitive, wholeWord };
  const store = usePdfEditorStore.getState();
  if (hit.target.kind === "edit") {
    const { objectId, start, end } = hit.target;
    const edit = store.doc.objects.find((o) => o.id === objectId);
    if (edit?.type !== "textEdit") return false;
    const text = edit.text.slice(0, start) + replacement + edit.text.slice(end);
    store.updateObject(edit.id, { text });
    return true;
  }
  const ref = store.doc.pages.find((page) => page.id === hit.pageId);
  if (ref?.kind !== "source" || ref.source !== "base") return false;
  const page = await ensureInspected(ref.index);
  if (!page) return false;
  const found = locateSpanMatch(page.spans, hit, query, options);
  if (!found) return false;
  const { span, start, end } = found;
  commitSpanText(hit.pageId, span, span.text.slice(0, start) + replacement + span.text.slice(end));
  return true;
}

/** Add a "replace all" entry for the current query; the server finds the matches on save. */
export function replaceAllMatches(): boolean {
  const { query, replacement, caseSensitive, wholeWord } = useSearchStore.getState();
  const find = query.trim();
  if (!find) return false;
  const store = usePdfEditorStore.getState();
  const current = store.doc.document.replaceAll;
  store.updateDocumentOps({
    replaceAll: [...current, { find, replace: replacement, caseSensitive, wholeWord }],
  });
  return true;
}

/** Drop one pending "replace all" entry (an undoable change). */
export function removeReplaceAll(index: number): void {
  const store = usePdfEditorStore.getState();
  const current = store.doc.document.replaceAll;
  store.updateDocumentOps({ replaceAll: current.filter((_, i) => i !== index) });
}
