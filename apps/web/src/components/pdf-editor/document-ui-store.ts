import { create } from "zustand";
import type { OutlinePath } from "@/lib/pdf-editor/outline";

export type DocumentDialog = "metadata" | "pageLabels";

interface DocumentUiState {
  dialog: DocumentDialog | null;
  /**
   * The selected bookmark. Kept here, not in the panel, because the phone's
   * panel sheet unmounts every time it closes (a jump closes it).
   */
  outlineSelection: OutlinePath | null;
  openDialog: (dialog: DocumentDialog) => void;
  closeDialog: () => void;
  selectBookmark: (path: OutlinePath | null) => void;
  reset: () => void;
}

export const useDocumentUi = create<DocumentUiState>((set) => ({
  dialog: null,
  outlineSelection: null,
  openDialog: (dialog) => set({ dialog }),
  closeDialog: () => set({ dialog: null }),
  selectBookmark: (outlineSelection) => set({ outlineSelection }),
  reset: () => set({ dialog: null, outlineSelection: null }),
}));
