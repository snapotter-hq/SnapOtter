import { create } from "zustand";
import type { Encryption } from "@/lib/pdf-editor/export-options";

interface ExportUiState {
  open: boolean;
  /**
   * Protection chosen in the export dialog for the certificate dialog's save,
   * so one save can both encrypt and sign. Memory only: it is cleared when
   * that dialog closes, and nothing here reaches the document or a draft.
   */
  pendingEncrypt: Encryption | null;
  openDialog: () => void;
  closeDialog: () => void;
  setPendingEncrypt: (encrypt: Encryption | null) => void;
}

export const useExportUi = create<ExportUiState>((set) => ({
  open: false,
  pendingEncrypt: null,
  openDialog: () => set({ open: true }),
  closeDialog: () => set({ open: false }),
  setPendingEncrypt: (pendingEncrypt) => set({ pendingEncrypt }),
}));
