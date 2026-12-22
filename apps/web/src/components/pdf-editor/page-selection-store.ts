import { create } from "zustand";
import {
  clickSelection,
  EMPTY_PAGE_SELECTION,
  type PageSelection,
  pruneSelection,
} from "@/lib/pdf-editor/page-ops";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";

/**
 * The pages panel's selection. View state, never undone or saved. On touch a
 * long press starts selecting: until the selection is cleared, taps add or
 * drop pages instead of opening them.
 */
interface PageSelectionState {
  selection: PageSelection;
  touchSelecting: boolean;
  click: (id: string, mode: "single" | "toggle" | "range") => void;
  set: (ids: readonly string[]) => void;
  startTouchSelecting: (id: string) => void;
  clear: () => void;
}

const order = () => usePdfEditorStore.getState().doc.pages.map((page) => page.id);

export const usePageSelection = create<PageSelectionState>()((set, get) => ({
  selection: EMPTY_PAGE_SELECTION,
  touchSelecting: false,
  click: (id, mode) => {
    const selection = clickSelection(get().selection, order(), id, mode);
    set({ selection, touchSelecting: get().touchSelecting && selection.ids.length > 0 });
  },
  set: (ids) => set({ selection: pruneSelection({ ids, anchor: ids.at(-1) ?? null }, order()) }),
  startTouchSelecting: (id) => {
    const { selection, touchSelecting } = get();
    const ids = touchSelecting ? selection.ids : [];
    set({
      touchSelecting: true,
      selection: ids.includes(id)
        ? selection
        : clickSelection({ ids, anchor: selection.anchor }, order(), id, "toggle"),
    });
  },
  clear: () => set({ selection: EMPTY_PAGE_SELECTION, touchSelecting: false }),
}));

// Pages removed (deleted, undone insert) leave the selection; another document clears it.
usePdfEditorStore.subscribe((state, previous) => {
  if (state.session?.id !== previous.session?.id) {
    usePageSelection.getState().clear();
    return;
  }
  if (state.doc.pages === previous.doc.pages) return;
  const { selection } = usePageSelection.getState();
  const next = pruneSelection(
    selection,
    state.doc.pages.map((page) => page.id),
  );
  if (next !== selection) {
    usePageSelection.setState({
      selection: next,
      ...(next.ids.length === 0 ? { touchSelecting: false } : {}),
    });
  }
});
