import type { EditObject, Matrix } from "@snapotter/shared";
import { useEffect } from "react";
import { touchesCrop, unrotatedPageSize } from "@/lib/pdf-editor/crop";
import { previewFonts } from "@/lib/pdf-editor/fonts";
import { inspectForRef } from "@/lib/pdf-editor/inspect-pages";
import { fallbackPageTransform } from "@/lib/pdf-editor/page-geometry";
import {
  type PageSearchInput,
  type PendingReplacement,
  pendingReplacements,
  type SearchHit,
  searchPage,
} from "@/lib/pdf-editor/page-search";
import { pageTextItems, quadBounds } from "@/lib/pdf-editor/page-text";
import { specCoversPage } from "@/lib/pdf-editor/redaction";
import { originalFontCss, type TextEdit } from "@/lib/pdf-editor/text-edit";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { usePdfDocuments } from "./pdf-documents-context";
import { type RedactSearchMark, useRedactionUi } from "./redaction-store";
import { useSearchStore } from "./search-store";

/** Typing pauses this long before a search runs. */
const SEARCH_DEBOUNCE_MS = 150;
/** A search stops listing matches past this many; the count says so. */
export const MAX_SEARCH_HITS = 5000;

function isTextEdit(object: EditObject): object is TextEdit {
  return object.type === "textEdit";
}

/** The font an edit's text is drawn in on the page, so its matches are measured in it. */
function editFont(edit: TextEdit) {
  return edit.font.family === "original"
    ? originalFontCss(edit.originalFont.flags, edit.font)
    : previewFonts.css(edit.font);
}

/**
 * Runs find over every page whenever the query, its options or the document
 * change, works out how pending "replace all" entries will read, and where
 * pending "redact all matches" entries hit (counts and quads). Pages
 * are read through pdf.js once each (cached per loaded document) and the work
 * yields between pages, so a long document never blocks typing.
 */
export function useTextSearch(): void {
  const documents = usePdfDocuments();
  const pages = usePdfEditorStore((s) => s.doc.pages);
  const objects = usePdfEditorStore((s) => s.doc.objects);
  const replaceSpecs = usePdfEditorStore((s) => s.doc.document.replaceAll);
  const redactSpecs = usePdfEditorStore((s) => s.doc.document.redactSearch);
  const inspectPages = usePdfEditorStore((s) => s.inspect.pages);
  const query = useSearchStore((s) => s.query);
  const caseSensitive = useSearchStore((s) => s.caseSensitive);
  const wholeWord = useSearchStore((s) => s.wholeWord);

  useEffect(
    () => () => {
      useSearchStore.getState().reset();
      useRedactionUi.getState().setSearchPreview(null);
    },
    [],
  );

  useEffect(() => {
    const store = useSearchStore.getState();
    const searching = query.trim() !== "";
    if (redactSpecs.length === 0) useRedactionUi.getState().setSearchPreview(null);
    if (!searching && replaceSpecs.length === 0 && redactSpecs.length === 0) {
      store.setResults([], "idle");
      store.setPreviews([]);
      return;
    }
    if (searching) store.setResults(store.hits as SearchHit[], "searching");
    let cancelled = false;
    const edits = objects.filter(isTextEdit);
    const run = async () => {
      const hits: SearchHit[] = [];
      const previews: PendingReplacement[] = [];
      const redactCounts = redactSpecs.map(() => 0);
      const redactMarks = new Map<string, RedactSearchMark[]>();
      for (let i = 0; i < pages.length && !cancelled; i++) {
        const ref = pages[i];
        const pageEdits = edits.filter((edit) => edit.pageId === ref.id);
        let input: PageSearchInput | null = null;
        if (ref.kind === "source") {
          const pdf = documents.get(ref.source);
          const info = pdf?.pages[ref.index];
          if (pdf && info) {
            const items = await pageTextItems(pdf.proxy, ref.index).catch(() => []);
            if (cancelled) return;
            const inspected = inspectForRef(ref, inspectPages);
            const pageTransform: Matrix = inspected?.transform ?? fallbackPageTransform(info.view);
            input = {
              pageId: ref.id,
              pageIndex: i,
              items,
              pageTransform,
              edits: pageEdits,
              replaceSpecs,
              editFont,
              spans: inspected?.spans,
            };
          }
        }
        input ??= {
          pageId: ref.id,
          pageIndex: i,
          items: [],
          pageTransform: [1, 0, 0, 1, 0, 0],
          edits: pageEdits,
          replaceSpecs,
          editFont,
        };
        if (searching && hits.length < MAX_SEARCH_HITS) {
          const found = searchPage(input, query, { caseSensitive, wholeWord });
          if (ref.cropBox) {
            const size = unrotatedPageSize(ref, documents);
            for (const hit of found) {
              if (!touchesCrop(quadBounds(hit.quad), ref.cropBox, size)) hit.hidden = true;
            }
          }
          hits.push(...found);
        }
        previews.push(...pendingReplacements(input));
        // The server searches after removing edited (and replaced) spans and
        // before writing their new text, so only the PDF's own remaining text counts.
        const pageInput = input;
        redactSpecs.forEach((spec, index) => {
          if (!specCoversPage(spec, ref.id)) return;
          const found = searchPage(pageInput, spec.query, spec).filter(
            (hit) => hit.target.kind === "item",
          );
          redactCounts[index] += found.length;
          if (found.length === 0) return;
          const list = redactMarks.get(ref.id) ?? [];
          for (const hit of found) list.push({ quad: hit.quad, fill: spec.fill });
          redactMarks.set(ref.id, list);
        });
      }
      if (cancelled) return;
      const latest = useSearchStore.getState();
      latest.setResults(hits.slice(0, MAX_SEARCH_HITS), searching ? "done" : "idle");
      latest.setPreviews(previews);
      if (redactSpecs.length > 0) {
        useRedactionUi.getState().setSearchPreview({
          specs: redactSpecs,
          counts: redactCounts,
          marksByPage: redactMarks,
        });
      }
    };
    const timer = window.setTimeout(() => void run(), SEARCH_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    documents,
    pages,
    objects,
    replaceSpecs,
    redactSpecs,
    inspectPages,
    query,
    caseSensitive,
    wholeWord,
  ]);
}
