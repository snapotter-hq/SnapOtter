import type { EditObject } from "@snapotter/shared";
import {
  type AlignMode,
  alignOffsets,
  type DistributeAxis,
  distributeOffsets,
} from "@/lib/pdf-editor/align";
import type { ZOrderMove } from "@/lib/pdf-editor/doc-commands";
import {
  cloneObjects,
  copyToClipboard,
  hasClipboardObjects,
  PASTE_OFFSET,
  takeClipboardForPaste,
} from "@/lib/pdf-editor/object-clipboard";
import { displayDeltaToU, objectCaps, translateObject } from "@/lib/pdf-editor/object-transform";
import { displayRotation } from "@/lib/pdf-editor/page-geometry";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";

/*
 * Selection commands shared by the keyboard, the context menu and the
 * properties panel. Each reads and writes the editor store directly.
 */

type Store = ReturnType<typeof usePdfEditorStore.getState>;

export function selectedObjects(state: Store = usePdfEditorStore.getState()): EditObject[] {
  const byId = new Map(state.doc.objects.map((object) => [object.id, object]));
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
  state.removeObjects(state.selection);
  return true;
}

export function copySelection(): boolean {
  return copyToClipboard(selectedObjects()) > 0;
}

export function cutSelection(): boolean {
  if (!copySelection()) return false;
  return deleteSelection();
}

export function canPaste(): boolean {
  return hasClipboardObjects();
}

/** Paste onto the page the viewport shows, cascading each paste down and right. */
export function pasteClipboard(): boolean {
  const state = usePdfEditorStore.getState();
  const page = state.doc.pages[state.currentPage];
  if (!page || !hasClipboardObjects()) return false;
  const rotation = pageDisplayRotation(page.id, state);
  const copies = takeClipboardForPaste(page.id, (steps) =>
    displayDeltaToU(PASTE_OFFSET * steps, PASTE_OFFSET * steps, rotation),
  );
  if (copies.length === 0) return false;
  state.addObjects(copies, { select: true });
  return true;
}

export function duplicateSelection(): boolean {
  const state = usePdfEditorStore.getState();
  const objects = selectedObjects(state);
  if (objects.length === 0) return false;
  const copies = objects.flatMap((object) =>
    cloneObjects(
      [object],
      object.pageId,
      displayDeltaToU(PASTE_OFFSET, PASTE_OFFSET, pageDisplayRotation(object.pageId, state)),
    ),
  );
  if (copies.length === 0) return false;
  state.addObjects(copies, { select: true });
  return true;
}

/** Select every selectable object on the page the viewport shows. */
export function selectAllOnPage(): boolean {
  const state = usePdfEditorStore.getState();
  const page = state.doc.pages[state.currentPage];
  if (!page) return false;
  const ids = state.doc.objects
    .filter((object) => object.pageId === page.id && objectCaps(object).selectable)
    .map((object) => object.id);
  state.select(ids);
  return true;
}

/** Move the selection by points in the directions the user sees. */
export function nudgeSelection(dx: number, dy: number): boolean {
  const state = usePdfEditorStore.getState();
  const movable = selectedObjects(state).filter((object) => objectCaps(object).movable);
  if (movable.length === 0) return false;
  state.updateObjects(
    movable.map((object) => {
      const d = displayDeltaToU(dx, dy, pageDisplayRotation(object.pageId, state));
      return { id: object.id, patch: translateObject(object, d.x, d.y) };
    }),
    // Held or repeated arrow presses are one undo step.
    { coalesceKey: "selection.nudge" },
  );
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
