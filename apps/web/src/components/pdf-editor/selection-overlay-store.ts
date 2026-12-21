import type { EditObject, Rect } from "@snapotter/shared";
import { create } from "zustand";

/*
 * Transient state of a select-tool gesture: the objects as they would be if
 * the drag ended now, snap guides and the marquee. Nothing here is undoable
 * or saved; the gesture commits to the editor store once, on release.
 */

export interface SnapGuideLines {
  pageId: string;
  /** U-space x of a vertical guide, y of a horizontal one. */
  x: number | null;
  y: number | null;
}

export interface MarqueeBox {
  pageId: string;
  rect: Rect;
}

export interface ContextMenuAt {
  clientX: number;
  clientY: number;
}

interface SelectionOverlayState {
  /** Objects mid-drag, by id; the layer draws these in place of the stored ones. */
  preview: ReadonlyMap<string, EditObject> | null;
  /** The page the preview's objects are on, so other pages ignore it. */
  previewPageId: string | null;
  guides: SnapGuideLines | null;
  marquee: MarqueeBox | null;
  menu: ContextMenuAt | null;
  setPreview: (objects: readonly EditObject[] | null, guides?: SnapGuideLines | null) => void;
  setMarquee: (marquee: MarqueeBox | null) => void;
  openMenu: (at: ContextMenuAt) => void;
  closeMenu: () => void;
  reset: () => void;
}

export const useSelectionOverlay = create<SelectionOverlayState>()((set) => ({
  preview: null,
  previewPageId: null,
  guides: null,
  marquee: null,
  menu: null,
  setPreview: (objects, guides = null) =>
    set({
      preview: objects ? new Map(objects.map((object) => [object.id, object])) : null,
      previewPageId: objects?.[0]?.pageId ?? null,
      guides,
    }),
  setMarquee: (marquee) => set({ marquee }),
  openMenu: (menu) => set({ menu }),
  closeMenu: () => set((state) => (state.menu ? { menu: null } : state)),
  reset: () => set({ preview: null, previewPageId: null, guides: null, marquee: null }),
}));
