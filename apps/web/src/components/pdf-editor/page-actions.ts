import type { PageRef } from "@snapotter/shared";
import { uploadEditorAsset } from "@/lib/pdf-editor/assets";
import { unrotatedPageSize } from "@/lib/pdf-editor/crop";
import {
  makeBlankPage,
  makeImagePage,
  makeSourcePages,
  replacePage,
} from "@/lib/pdf-editor/doc-commands";
import { actionTargets, imagePageSize, pageHasEdits } from "@/lib/pdf-editor/page-ops";
import { withSessionRecovery } from "@/lib/pdf-editor/session-recovery";
import { normalizeRotation, rotatedSize } from "@/lib/pdf-editor/viewport-math";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { decodeImage, naturalSize, uploadableImage } from "./image-insert";
import { usePageSelection } from "./page-selection-store";
import type { LoadedPdf, LoadInsertedPdf, PdfDocuments } from "./pdf-documents-context";

export type InsertWhere = "before" | "after";

/** The pages an action works on: the panel's selection, else the current page. */
export function pageTargets(): string[] {
  const { doc, currentPage } = usePdfEditorStore.getState();
  return actionTargets(
    usePageSelection.getState().selection.ids,
    doc.pages.map((page) => page.id),
    currentPage,
  );
}

/** Where pages inserted before or after the targets land in doc.pages. */
export function insertionIndex(where: InsertWhere): number {
  const { pages } = usePdfEditorStore.getState().doc;
  const targets = new Set(pageTargets());
  const indexes = pages.flatMap((page, i) => (targets.has(page.id) ? [i] : []));
  if (indexes.length === 0) return pages.length;
  return where === "before" ? indexes[0] : (indexes.at(-1) as number) + 1;
}

export function rotateTargets(delta: 90 | -90): void {
  const ids = pageTargets();
  if (ids.length > 0) usePdfEditorStore.getState().rotatePages(ids, delta);
}

/** Duplicate the targets, each copy right after its page; the copies become the selection. */
export function duplicateTargets(): void {
  const ids = pageTargets();
  if (ids.length === 0) return;
  const before = new Set(usePdfEditorStore.getState().doc.pages.map((page) => page.id));
  usePdfEditorStore.getState().duplicatePages(ids);
  const copies = usePdfEditorStore
    .getState()
    .doc.pages.filter((page) => !before.has(page.id))
    .map((page) => page.id);
  usePageSelection.getState().set(copies);
}

/** How many of `ids` carry edits a deletion would drop. */
export function editedCount(ids: readonly string[]): number {
  const { doc } = usePdfEditorStore.getState();
  return ids.filter((id) => pageHasEdits(doc, id)).length;
}

/** Whether deleting `ids` would leave the document without pages. */
export function deletesEveryPage(ids: readonly string[]): boolean {
  const { pages } = usePdfEditorStore.getState().doc;
  return pages.every((page) => ids.includes(page.id));
}

export function deletePages(ids: readonly string[]): void {
  if (ids.length === 0 || deletesEveryPage(ids)) return;
  usePdfEditorStore.getState().removePages(ids);
  usePageSelection.getState().clear();
}

/** The current page's size as displayed (its own rotation applied), for "same as current". */
export function currentPageSize(documents: PdfDocuments): { width: number; height: number } {
  const { doc, currentPage } = usePdfEditorStore.getState();
  const ref = doc.pages[currentPage] ?? doc.pages[0];
  if (!ref) return { width: 612, height: 792 };
  const size = unrotatedPageSize(ref, documents);
  return rotatedSize(size.width, size.height, normalizeRotation(ref.rotate));
}

/** Insert pages at `at` and select them; returns the index of the first. */
function insertAndSelect(pages: PageRef[], at: number): number {
  const store = usePdfEditorStore.getState();
  const index = Math.max(0, Math.min(at, store.doc.pages.length));
  store.insertPages(pages, index);
  usePageSelection.getState().set(pages.map((page) => page.id));
  return index;
}

export function insertBlankPage(size: { width: number; height: number }): number {
  return insertAndSelect([makeBlankPage(size)], insertionIndex("after"));
}

/**
 * Upload a PDF to insert pages from and load it into pdf.js. The upload
 * checks it server side (opens, not locked, within the page limit).
 */
export async function addInsertedPdf(
  file: File,
  load: LoadInsertedPdf,
): Promise<{ assetId: string; loaded: LoadedPdf }> {
  const { assetId } = await withSessionRecovery((sessionId) =>
    uploadEditorAsset(sessionId, file, "pdf"),
  );
  const loaded = await load(assetId, file);
  return { assetId, loaded };
}

function sourceRefs(assetId: string, loaded: LoadedPdf, indexes: readonly number[]): PageRef[] {
  return makeSourcePages(
    assetId,
    indexes,
    indexes.map((index) => normalizeRotation(loaded.pages[index]?.rotate ?? 0)),
  );
}

/** Insert pages of an uploaded PDF before or after the targets; returns the first's index. */
export function insertPdfPages(
  assetId: string,
  loaded: LoadedPdf,
  indexes: readonly number[],
  where: InsertWhere,
): number | null {
  if (indexes.length === 0) return null;
  return insertAndSelect(sourceRefs(assetId, loaded, indexes), insertionIndex(where));
}

/** Put page `index` of an uploaded PDF in the place of page `pageId`, as one step. */
export function replaceWithPdfPage(
  pageId: string,
  assetId: string,
  loaded: LoadedPdf,
  index: number,
): void {
  const [ref] = sourceRefs(assetId, loaded, [index]);
  if (!ref) return;
  usePdfEditorStore.getState().runCommand((doc) => replacePage(doc, pageId, ref));
  usePageSelection.getState().set([ref.id]);
}

/** A picture's pixel size, read before the page size is chosen. */
export async function imagePixels(file: Blob): Promise<{ width: number; height: number }> {
  return naturalSize(await decodeImage(file));
}

/**
 * Upload a picture and insert it as a page after the targets, sized at 150
 * dpi or as an A4 page. Returns the new page's index.
 */
export async function insertImagePage(file: File, mode: "dpi" | "a4"): Promise<number> {
  const img = await decodeImage(file);
  const size = imagePageSize(naturalSize(img), mode);
  const upload = await uploadableImage(file, img, size);
  const { assetId } = await withSessionRecovery((sessionId) =>
    uploadEditorAsset(sessionId, upload, "image"),
  );
  return insertAndSelect([makeImagePage(assetId, size)], insertionIndex("after"));
}
