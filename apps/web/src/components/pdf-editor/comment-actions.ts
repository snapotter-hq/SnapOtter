import type { AnnotMeta, EditObject } from "@snapotter/shared";
import {
  type CommentStatus,
  type CommentTarget,
  EMPTY_META,
  isAnnotationObject,
  originalMeta,
} from "@/lib/pdf-editor/comments";
import { deepEqual } from "@/lib/pdf-editor/doc-commands";
import { newId } from "@/lib/pdf-editor/ids";
import { type CoalesceOptions, usePdfEditorStore } from "@/stores/pdf-editor-store";

/*
 * Comment edits. A new annotation object carries its thread in `meta`; an
 * annotation already in the PDF gets an annotPatch whose meta is the whole
 * thread (the server replaces the thread on patch), so the existing replies
 * are always included. Reverting an existing thread to what the PDF holds
 * drops the patch again.
 */

type AnnotPatch = Extract<EditObject, { type: "annotPatch" }>;

function findPatch(pageId: string, xref: number): AnnotPatch | undefined {
  return usePdfEditorStore
    .getState()
    .doc.objects.find(
      (o): o is AnnotPatch => o.type === "annotPatch" && o.pageId === pageId && o.xref === xref,
    );
}

/** The thread as the document holds it now, or null when the target is gone. */
export function currentMeta(target: CommentTarget): AnnotMeta | null {
  const { doc, inspect } = usePdfEditorStore.getState();
  if (target.kind === "object") {
    const object = doc.objects.find((o) => o.id === target.objectId);
    return object && isAnnotationObject(object) ? (object.meta ?? EMPTY_META) : null;
  }
  return (
    findPatch(target.pageId, target.xref)?.meta ??
    originalMeta(doc, inspect.pages, target.pageId, target.xref)
  );
}

export function updateMeta(
  target: CommentTarget,
  change: (meta: AnnotMeta) => AnnotMeta,
  options?: CoalesceOptions,
): void {
  const meta = currentMeta(target);
  if (!meta) return;
  const next = change(meta);
  const store = usePdfEditorStore.getState();
  if (target.kind === "object") {
    store.updateObject(target.objectId, { meta: next }, options);
    return;
  }
  const original = originalMeta(store.doc, store.inspect.pages, target.pageId, target.xref);
  const patch = findPatch(target.pageId, target.xref);
  const unchanged = original !== null && deepEqual(next, original);
  if (patch) {
    if (unchanged && !patch.rect) store.removeObjects([patch.id], options);
    else store.updateObject(patch.id, { meta: next }, options);
  } else if (!unchanged) {
    store.addObject(
      { id: newId(), pageId: target.pageId, type: "annotPatch", xref: target.xref, meta: next },
      options,
    );
  }
}

const typingKey = (target: CommentTarget, field: string): CoalesceOptions => ({
  coalesceKey: `comment:${target.kind === "object" ? target.objectId : `${target.pageId}:${target.xref}`}:${field}`,
});

export function setCommentContents(target: CommentTarget, contents: string): void {
  updateMeta(target, (meta) => ({ ...meta, contents }), typingKey(target, "contents"));
}

export function setCommentStatus(target: CommentTarget, status: CommentStatus): void {
  updateMeta(target, (meta) => ({ ...meta, status }));
}

export function addReply(target: CommentTarget, contents: string): void {
  const text = contents.trim();
  if (!text) return;
  updateMeta(target, (meta) => ({
    ...meta,
    replies: [
      ...meta.replies,
      { id: newId(), contents: text, createdAt: new Date().toISOString() },
    ],
  }));
}

export function editReply(target: CommentTarget, replyId: string, contents: string): void {
  updateMeta(
    target,
    (meta) => ({
      ...meta,
      replies: meta.replies.map((reply) => (reply.id === replyId ? { ...reply, contents } : reply)),
    }),
    typingKey(target, `reply:${replyId}`),
  );
}

export function deleteReply(target: CommentTarget, replyId: string): void {
  updateMeta(target, (meta) => ({
    ...meta,
    replies: meta.replies.filter((reply) => reply.id !== replyId),
  }));
}

/** Remove the annotation: the object, or the PDF's own annotation by xref. */
export function deleteAnnotation(target: CommentTarget): void {
  const store = usePdfEditorStore.getState();
  if (target.kind === "object") {
    // An object replacing an annotation of the PDF deletes that annotation too.
    store.deleteObjects([target.objectId]);
    return;
  }
  const patch = findPatch(target.pageId, target.xref);
  const remove: EditObject = {
    id: newId(),
    pageId: target.pageId,
    type: "annotDelete",
    xref: target.xref,
  };
  // One undo step: the deletion replaces any pending patch of the same annotation.
  if (patch) store.removeObjects([patch.id], { coalesceKey: `delete:${remove.id}` });
  store.addObject(remove, { coalesceKey: `delete:${remove.id}` });
}
