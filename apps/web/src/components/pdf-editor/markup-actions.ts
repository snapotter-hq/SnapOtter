import type { AnnotMeta } from "@snapotter/shared";
import { EMPTY_META } from "@/lib/pdf-editor/comments";
import { newId } from "@/lib/pdf-editor/ids";
import {
  type MarkupObject,
  type MarkupSubtype,
  markupObjects,
  markupStyle,
} from "@/lib/pdf-editor/markup";
import { type PageQuads, selectionQuads } from "@/lib/pdf-editor/text-selection";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { useCommentStore } from "./comment-store";
import { readTextSelection } from "./text-selection-dom";

/** The browser's current text selection over the pages, as quads per page. */
export function currentSelectionQuads(): PageQuads[] {
  const read = readTextSelection(window.getSelection());
  return read ? selectionQuads(read.fragments, read.pages) : [];
}

/**
 * Mark up the selected text with `subtype` in its remembered style: one
 * object per page the selection spans, added as one undo step. The objects
 * on the first page are selected (a selection never spans pages) and the
 * text selection is cleared. Returns the new objects.
 */
export function markupSelection(
  subtype: MarkupSubtype,
  options: { meta?: AnnotMeta; select?: boolean } = {},
): MarkupObject[] {
  const quads = currentSelectionQuads();
  if (quads.length === 0) return [];
  const store = usePdfEditorStore.getState();
  const objects = markupObjects(
    quads,
    subtype,
    markupStyle(store.toolOptions, subtype),
    () => newId(),
    { ...(options.meta ?? EMPTY_META), createdAt: new Date().toISOString() },
  );
  store.addObjects(objects);
  if (options.select !== false) {
    store.select(objects.filter((o) => o.pageId === objects[0].pageId).map((o) => o.id));
  }
  window.getSelection()?.removeAllRanges();
  return objects;
}

/** Highlight the selection and open the comment of the first highlight. */
export function commentSelection(): void {
  const [first] = markupSelection("highlight");
  if (first) useCommentStore.getState().openPopup(first.id);
}

/** Copy the selected page text to the clipboard. */
export async function copySelectionText(): Promise<void> {
  const text = readTextSelection(window.getSelection())?.text ?? "";
  if (!text) return;
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  // Without the Clipboard API (an insecure origin), the browser's own copy acts on the live selection.
  document.execCommand("copy");
}

/*
 * Redacting a text selection belongs to the redaction tool. It listens with
 * onRedactSelection; the selection popover shows its Redact action only
 * while something listens.
 */

export type RedactSelectionListener = (quads: PageQuads[]) => void;
const redactListeners = new Set<RedactSelectionListener>();
const redactWatchers = new Set<() => void>();

export function onRedactSelection(listener: RedactSelectionListener): () => void {
  redactListeners.add(listener);
  for (const watch of redactWatchers) watch();
  return () => {
    redactListeners.delete(listener);
    for (const watch of redactWatchers) watch();
  };
}

export function canRedactSelection(): boolean {
  return redactListeners.size > 0;
}

/** Subscribe to whether a redact handler exists (for useSyncExternalStore). */
export function watchRedactSelection(watch: () => void): () => void {
  redactWatchers.add(watch);
  return () => redactWatchers.delete(watch);
}

export function redactSelection(): void {
  const quads = currentSelectionQuads();
  if (quads.length === 0) return;
  for (const listener of redactListeners) listener(quads);
  window.getSelection()?.removeAllRanges();
}
