import { create } from "zustand";

/** Whether the compare view covers the editor. View state only: the document is untouched. */
interface CompareUiState {
  open: boolean;
  openCompare: () => void;
  closeCompare: () => void;
}

export const useCompareUi = create<CompareUiState>((set) => ({
  open: false,
  openCompare: () => set({ open: true }),
  closeCompare: () => set({ open: false }),
}));
