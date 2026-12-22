import type { Rect } from "@snapotter/shared";
import { create } from "zustand";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";

/**
 * The crop being drawn: one page's rectangle (U-space) that has not been
 * applied yet. View state, never undone or saved; Apply turns it into a
 * document change.
 */
interface CropDraftState {
  draft: { pageId: string; rect: Rect } | null;
  setDraft: (pageId: string, rect: Rect) => void;
  clearDraft: () => void;
}

export const useCropDraft = create<CropDraftState>()((set) => ({
  draft: null,
  setDraft: (pageId, rect) => set({ draft: { pageId, rect } }),
  clearDraft: () => set({ draft: null }),
}));

// Opening another document drops an unapplied crop. Leaving the crop tool keeps
// it: the crop prompt offers to apply or discard it.
usePdfEditorStore.subscribe((state, previous) => {
  if (state.session?.id !== previous.session?.id && useCropDraft.getState().draft) {
    useCropDraft.getState().clearDraft();
  }
});

export const CROP_SCOPE_OPTION = "cropScope";
export const CROP_RANGE_OPTION = "cropRange";
export const CROP_UNIT_OPTION = "cropUnit";
