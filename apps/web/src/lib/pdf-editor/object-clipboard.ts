import type { EditObject, Point, Rect } from "@snapotter/shared";
import { isCopyableObject } from "./doc-commands";
import { objectBounds, unionRects } from "./hit-test";
import { type IdFactory, newId } from "./ids";
import { translateObject } from "./object-transform";

/** Points each paste or duplicate shifts the copies by, right and down as displayed. */
export const PASTE_OFFSET = 10;

/**
 * Copies of `objects` on `pageId` with new ids, each moved by `offset`
 * (already in U-space). Objects that cannot be copied are left out.
 */
export function cloneObjects(
  objects: readonly EditObject[],
  pageId: string,
  offset: Point,
  ids: IdFactory = newId,
): EditObject[] {
  return objects.filter(isCopyableObject).map((object) => {
    const copy = structuredClone(object);
    return translateObject({ ...copy, id: ids(), pageId }, offset.x, offset.y);
  });
}

interface ClipboardState {
  objects: EditObject[];
  /** Pastes since the last copy, so repeated pastes cascade instead of stacking. */
  pastes: number;
}

// The editor's own clipboard: object copies never leave the tab, and the
// system clipboard stays free for text copied from the text layer.
let clipboard: ClipboardState = { objects: [], pastes: 0 };

export function copyToClipboard(objects: readonly EditObject[]): number {
  const copyable = objects.filter(isCopyableObject).map((object) => structuredClone(object));
  if (copyable.length === 0) return 0;
  clipboard = { objects: copyable, pastes: 0 };
  return copyable.length;
}

export function hasClipboardObjects(): boolean {
  return clipboard.objects.length > 0;
}

/**
 * The clipboard's objects for pasting onto `pageId`. `offsetFor(n, bounds)`
 * turns the nth paste's displayed offset into U-space for that page, given
 * the copied objects' bounds before the offset.
 */
export function takeClipboardForPaste(
  pageId: string,
  offsetFor: (steps: number, bounds: Rect | null) => Point,
  ids: IdFactory = newId,
): EditObject[] {
  if (clipboard.objects.length === 0) return [];
  clipboard = { ...clipboard, pastes: clipboard.pastes + 1 };
  const bounds = unionRects(clipboard.objects.flatMap((object) => objectBounds(object) ?? []));
  return cloneObjects(clipboard.objects, pageId, offsetFor(clipboard.pastes, bounds), ids);
}

export function clearClipboard(): void {
  clipboard = { objects: [], pastes: 0 };
}
