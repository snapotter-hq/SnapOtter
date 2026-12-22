import type { EditObject } from "@snapotter/shared";
import { targetKey } from "@/lib/pdf-editor/comments";
import { commentTargetOf } from "@/lib/pdf-editor/existing-annots";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { useCommentStore } from "./comment-store";

/**
 * Open the comment of an annotation object: the popup next to an object of
 * the document, or the thread in the comments panel for an annotation still
 * shown from the PDF (the popup edits objects only).
 */
export function openCommentFor(object: EditObject): void {
  const store = usePdfEditorStore.getState();
  const inDocument = store.doc.objects.some((o) => o.id === object.id);
  const target = commentTargetOf(object, inDocument);
  if (target.kind === "object") {
    useCommentStore.getState().openPopup(object.id);
    return;
  }
  store.setPanels({ left: "comments" });
  useCommentStore.getState().openThread(targetKey(target));
}

/** The comment target of an object as the document holds it now. */
export function useCommentTargetOf(object: EditObject) {
  const inDocument = usePdfEditorStore((s) => s.doc.objects.some((o) => o.id === object.id));
  return commentTargetOf(object, inDocument);
}
