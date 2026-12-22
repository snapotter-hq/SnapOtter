import type { EditObject, Point, Rect } from "@snapotter/shared";
import {
  type AlignMode,
  alignOffsets,
  type DistributeAxis,
  distributeOffsets,
} from "@/lib/pdf-editor/align";
import { dataUrlBlob, registerAsset } from "@/lib/pdf-editor/assets";
import type { ZOrderMove } from "@/lib/pdf-editor/doc-commands";
import { appearanceStamp } from "@/lib/pdf-editor/existing-annots";
import { objectBounds, unionRects } from "@/lib/pdf-editor/hit-test";
import { newId } from "@/lib/pdf-editor/ids";
import {
  cloneObjects,
  copyToClipboard,
  hasClipboardObjects,
  PASTE_OFFSET,
  takeClipboardForPaste,
} from "@/lib/pdf-editor/object-clipboard";
import { displayDeltaToU, objectCaps, translateObject } from "@/lib/pdf-editor/object-transform";
import { displayRotation } from "@/lib/pdf-editor/page-geometry";
import { cascadeOffset, clampDelta } from "@/lib/pdf-editor/snapping";
import {
  selectEditableObjects,
  selectExistingDisplayMap,
  usePdfEditorStore,
} from "@/stores/pdf-editor-store";

/*
 * Selection commands shared by the keyboard, the context menu and the
 * properties panel. Each reads and writes the editor store directly.
 */

type Store = ReturnType<typeof usePdfEditorStore.getState>;

export function selectedObjects(state: Store = usePdfEditorStore.getState()): EditObject[] {
  const byId = new Map(selectEditableObjects(state).map((object) => [object.id, object]));
  return state.selection.flatMap((id) => {
    const object = byId.get(id);
    return object ? [object] : [];
  });
}

/** How a page is shown: its own /Rotate plus the view rotation. */
export function pageDisplayRotation(
  pageId: string,
  state: Store = usePdfEditorStore.getState(),
): 0 | 90 | 180 | 270 {
  const page = state.doc.pages.find((p) => p.id === pageId);
  return displayRotation(page?.rotate ?? 0, state.viewRotation);
}

export function deleteSelection(): boolean {
  const state = usePdfEditorStore.getState();
  if (state.selection.length === 0) return false;
  state.deleteObjects(state.selection);
  return true;
}

/**
 * The selection as copy and duplicate take it. An annotation of the PDF the
 * editor cannot redraw (FreeText, Stamp...) is copied as an image stamp of its
 * appearance, its bytes kept as a client asset that goes up with the save.
 */
function copyableSelection(state: Store = usePdfEditorStore.getState()): EditObject[] {
  const displays = selectExistingDisplayMap(state);
  return selectedObjects(state).flatMap((object) => {
    if (object.type !== "annotPatch") return [object];
    const png = displays.get(object.id)?.annot.appearance;
    if (!png) return [];
    const assetId = newId();
    registerAsset(assetId, { blob: dataUrlBlob(png), kind: "image", filename: "annotation.png" });
    const stamp = appearanceStamp(object, assetId);
    return stamp ? [stamp] : [];
  });
}

export function copySelection(): boolean {
  return copyToClipboard(copyableSelection()) > 0;
}

export function cutSelection(): boolean {
  if (!copySelection()) return false;
  return deleteSelection();
}

export function canPaste(): boolean {
  return hasClipboardObjects();
}

function boundsOf(objects: readonly EditObject[]): Rect | null {
  return unionRects(objects.flatMap((object) => objectBounds(object) ?? []));
}

/** Shift a copy by `offset`, turned back on an axis where it would leave the page. */
function copyOffset(bounds: Rect | null, offset: Point, page: Rect | undefined): Point {
  return bounds && page ? cascadeOffset(bounds, offset, page) : offset;
}

/** Paste onto the page the viewport shows, cascading each paste down and right. */
export function pasteClipboard(): boolean {
  const state = usePdfEditorStore.getState();
  const page = state.doc.pages[state.currentPage];
  if (!page || !hasClipboardObjects()) return false;
  const rotation = pageDisplayRotation(page.id, state);
  const copies = takeClipboardForPaste(page.id, (steps, bounds) =>
    copyOffset(
      bounds,
      displayDeltaToU(PASTE_OFFSET * steps, PASTE_OFFSET * steps, rotation),
      state.pageBounds.get(page.id),
    ),
  );
  if (copies.length === 0) return false;
  state.addObjects(copies, { select: true });
  return true;
}

/** The selection grouped by page, so offsets and clamps apply per page. */
function byPage(objects: readonly EditObject[]): EditObject[][] {
  const groups = new Map<string, EditObject[]>();
  for (const object of objects) {
    const group = groups.get(object.pageId);
    if (group) group.push(object);
    else groups.set(object.pageId, [object]);
  }
  return [...groups.values()];
}

export function duplicateSelection(): boolean {
  const state = usePdfEditorStore.getState();
  const objects = copyableSelection(state);
  if (objects.length === 0) return false;
  const copies = byPage(objects).flatMap((group) => {
    const pageId = group[0].pageId;
    const offset = copyOffset(
      boundsOf(group),
      displayDeltaToU(PASTE_OFFSET, PASTE_OFFSET, pageDisplayRotation(pageId, state)),
      state.pageBounds.get(pageId),
    );
    return cloneObjects(group, pageId, offset);
  });
  if (copies.length === 0) return false;
  state.addObjects(copies, { select: true });
  return true;
}

/** Select every selectable object on the page the viewport shows. */
export function selectAllOnPage(): boolean {
  const state = usePdfEditorStore.getState();
  const page = state.doc.pages[state.currentPage];
  if (!page) return false;
  const ids = selectEditableObjects(state)
    .filter((object) => object.pageId === page.id && objectCaps(object).selectable)
    .map((object) => object.id);
  state.select(ids);
  return true;
}

/** Move the selection by points in the directions the user sees, stopping at the page edge. */
export function nudgeSelection(dx: number, dy: number): boolean {
  const state = usePdfEditorStore.getState();
  const movable = selectedObjects(state).filter((object) => objectCaps(object).movable);
  if (movable.length === 0) return false;
  const updates = byPage(movable).flatMap((group) => {
    const pageId = group[0].pageId;
    let d = displayDeltaToU(dx, dy, pageDisplayRotation(pageId, state));
    const page = state.pageBounds.get(pageId);
    const bounds = boundsOf(group);
    if (page && bounds) {
      const clamped = clampDelta(bounds, d.x, d.y, page);
      d = { x: clamped.dx, y: clamped.dy };
    }
    return group.map((object) => ({ id: object.id, patch: translateObject(object, d.x, d.y) }));
  });
  // Held or repeated arrow presses are one undo step.
  state.updateObjects(updates, { coalesceKey: "selection.nudge" });
  return true;
}

export function reorderSelection(move: ZOrderMove): boolean {
  const state = usePdfEditorStore.getState();
  if (state.selection.length === 0) return false;
  state.reorderObjects(state.selection, move);
  return true;
}

function applyOffsets(objects: EditObject[], offsets: Map<string, { x: number; y: number }>) {
  const updates = objects.flatMap((object) => {
    const d = offsets.get(object.id);
    return d ? [{ id: object.id, patch: translateObject(object, d.x, d.y) }] : [];
  });
  if (updates.length > 0) usePdfEditorStore.getState().updateObjects(updates);
}

function movableOnOnePage(): { objects: EditObject[]; rotation: 0 | 90 | 180 | 270 } | null {
  const state = usePdfEditorStore.getState();
  const objects = selectedObjects(state).filter((object) => objectCaps(object).movable);
  if (objects.length === 0 || objects.some((object) => object.pageId !== objects[0].pageId)) {
    return null;
  }
  return { objects, rotation: pageDisplayRotation(objects[0].pageId, state) };
}

export function alignSelection(mode: AlignMode): void {
  const group = movableOnOnePage();
  if (group) applyOffsets(group.objects, alignOffsets(group.objects, mode, group.rotation));
}

export function distributeSelection(axis: DistributeAxis): void {
  const group = movableOnOnePage();
  if (group) applyOffsets(group.objects, distributeOffsets(group.objects, axis, group.rotation));
}
