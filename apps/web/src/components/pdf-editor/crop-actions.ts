import type { PageRef } from "@snapotter/shared";
import {
  type CropScope,
  type CropTargetPage,
  cropsForTargets,
  scopeTargetIds,
  unrotatedPageSize,
} from "@/lib/pdf-editor/crop";
import { displayRotation } from "@/lib/pdf-editor/page-geometry";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { CROP_RANGE_OPTION, CROP_SCOPE_OPTION, useCropDraft } from "./crop-store";
import type { PdfDocuments } from "./pdf-documents-context";

export function describeCropPage(
  ref: PageRef,
  documents: PdfDocuments,
  viewRotation = usePdfEditorStore.getState().viewRotation,
): CropTargetPage {
  return {
    id: ref.id,
    size: unrotatedPageSize(ref, documents),
    rotation: displayRotation(ref.rotate, viewRotation),
  };
}

/** The pages the current scope and range option point at, or null for an invalid range. */
export function cropTargetIds(referenceId: string): string[] | null {
  const { doc, toolOptions } = usePdfEditorStore.getState();
  const scope = (toolOptions[CROP_SCOPE_OPTION] as CropScope | undefined) ?? "page";
  const range = (toolOptions[CROP_RANGE_OPTION] as string | undefined) ?? "";
  return scopeTargetIds(scope, doc.pages, referenceId, range);
}

/** Turn the drawn crop into a document change for the chosen pages; false when nothing was applied. */
export function applyCropDraft(documents: PdfDocuments): boolean {
  const { draft } = useCropDraft.getState();
  const store = usePdfEditorStore.getState();
  const reference = draft ? store.doc.pages.find((p) => p.id === draft.pageId) : undefined;
  if (!draft || !reference) return false;
  const ids = cropTargetIds(reference.id);
  if (!ids) return false;
  const targets = ids
    .map((id) => store.doc.pages.find((p) => p.id === id))
    .filter((p): p is PageRef => p !== undefined)
    .map((p) => describeCropPage(p, documents));
  store.cropPages(
    cropsForTargets({ page: describeCropPage(reference, documents), crop: draft.rect }, targets),
  );
  useCropDraft.getState().clearDraft();
  return true;
}
