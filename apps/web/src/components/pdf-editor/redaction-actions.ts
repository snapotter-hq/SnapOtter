import { useEffect } from "react";
import { newId } from "@/lib/pdf-editor/ids";
import type { SearchHit } from "@/lib/pdf-editor/page-search";
import {
  quadRedactions,
  type RedactionObject,
  redactionStyle,
  redactMode,
  redactSearchSpec,
} from "@/lib/pdf-editor/redaction";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { currentSelectionQuads, onRedactSelection } from "./markup-actions";
import { useSearchStore } from "./search-store";

/** Mark quads (a text selection, a search match) for redaction, one mark per page, one undo step. */
export function markQuads(pages: Parameters<typeof quadRedactions>[0]): RedactionObject[] {
  const store = usePdfEditorStore.getState();
  const marks = quadRedactions(pages, redactionStyle(store.toolOptions), () => newId());
  if (marks.length > 0) store.addObjects(marks);
  return marks;
}

/** Mark one search match. */
export function redactHit(hit: SearchHit): boolean {
  return markQuads([{ pageId: hit.pageId, quads: [hit.quad] }]).length > 0;
}

/**
 * Add a "redact all matches" entry for the search query and its options, over
 * every page; the server finds the matches on save. "duplicate" when the same
 * entry is already pending.
 */
export function redactAllMatches(): "added" | "duplicate" | "empty" {
  const { query, caseSensitive, wholeWord } = useSearchStore.getState();
  if (!query.trim()) return "empty";
  const store = usePdfEditorStore.getState();
  const current = store.doc.document.redactSearch;
  const spec = redactSearchSpec(
    current,
    query,
    { caseSensitive, wholeWord },
    redactionStyle(store.toolOptions).fill,
  );
  if (!spec) return "duplicate";
  store.updateDocumentOps({ redactSearch: [...current, spec] });
  return "added";
}

/** Drop one pending "redact all matches" entry (an undoable change). */
export function removeRedactSearch(index: number): void {
  const store = usePdfEditorStore.getState();
  const current = store.doc.document.redactSearch;
  store.updateDocumentOps({ redactSearch: current.filter((_, i) => i !== index) });
}

/**
 * The Redact tool's text marking: the selection popover's Redact action, and,
 * in the tool's text mode, any text selected with the tool on release of the
 * pointer (the end of a touch selection included).
 */
export function useRedactSelection(): void {
  useEffect(() => {
    const unlisten = onRedactSelection((quads) => {
      markQuads(quads);
    });
    let timer = 0;
    const apply = () => {
      const { tool, toolOptions } = usePdfEditorStore.getState();
      if (tool !== "redact" || redactMode(toolOptions) !== "text") return;
      const quads = currentSelectionQuads();
      if (quads.length === 0) return;
      markQuads(quads);
      window.getSelection()?.removeAllRanges();
    };
    // The selection settles after the release event, so read it a tick later.
    const release = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(apply, 0);
    };
    document.addEventListener("pointerup", release);
    document.addEventListener("touchend", release);
    return () => {
      unlisten();
      window.clearTimeout(timer);
      document.removeEventListener("pointerup", release);
      document.removeEventListener("touchend", release);
    };
  }, []);
}
