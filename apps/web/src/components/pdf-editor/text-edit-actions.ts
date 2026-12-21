import type { InspectPage, InspectSpan } from "@snapotter/shared";
import { newId } from "@/lib/pdf-editor/ids";
import { findSpanEdit, newSpanEdit, spanOfEdit, type TextEdit } from "@/lib/pdf-editor/text-edit";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { useEditingStore } from "./editing-store";

type EditorState = ReturnType<typeof usePdfEditorStore.getState>;

/** The inspect data of a document page; only pages of the session PDF have it. */
export function inspectPageOf(
  state: Pick<EditorState, "doc" | "inspect">,
  pageId: string,
): InspectPage | undefined {
  const ref = state.doc.pages.find((page) => page.id === pageId);
  if (ref?.kind !== "source" || ref.source !== "base") return undefined;
  return state.inspect.pages.get(ref.index);
}

/** Whether an edit only restates the span as it is in the PDF. */
function isNoOp(edit: TextEdit, span: InspectSpan): boolean {
  return (
    edit.text === span.text &&
    edit.font.family === "original" &&
    !edit.font.bold &&
    !edit.font.italic &&
    edit.size === span.font.size &&
    edit.color.toLowerCase() === span.font.color.toLowerCase()
  );
}

/**
 * Set a span's text as one undo step: the span's existing edit changes, or a
 * new one is added. Typing the original text back over an otherwise
 * untouched edit removes the edit. Returns the edit's id, or null when the
 * span is left as it is in the PDF.
 */
export function commitSpanText(pageId: string, span: InspectSpan, text: string): string | null {
  const store = usePdfEditorStore.getState();
  const existing = findSpanEdit(store.doc.objects, pageId, span);
  if (existing) {
    if (isNoOp({ ...existing, text }, span)) {
      store.removeObjects([existing.id]);
      return null;
    }
    store.updateObject(existing.id, { text });
    store.select([existing.id]);
    return existing.id;
  }
  if (text === span.text) return null;
  const edit = newSpanEdit(newId(), pageId, span, text);
  store.addObject(edit, { select: true });
  return edit.id;
}

/** Open the inline editor on a span, switching to the edit-text tool. */
export function startSpanEditing(pageId: string, span: InspectSpan): void {
  const store = usePdfEditorStore.getState();
  if (store.tool !== "editText") store.setTool("editText");
  // The properties panel follows the span being edited.
  const existing = findSpanEdit(store.doc.objects, pageId, span);
  store.select(existing ? [existing.id] : []);
  useEditingStore.getState().setSpan({ pageId, spanId: span.id, bbox: span.bbox });
}

/** Open the inline editor on the span an edit belongs to (Enter on a selected edit). */
export function startEditingTextEdit(edit: TextEdit): boolean {
  const page = inspectPageOf(usePdfEditorStore.getState(), edit.pageId);
  const span = page ? spanOfEdit(page.spans, edit) : undefined;
  if (!span) return false;
  startSpanEditing(edit.pageId, span);
  return true;
}

export function stopSpanEditing(): void {
  useEditingStore.getState().setSpan(null);
}
