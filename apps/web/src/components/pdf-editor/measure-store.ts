import { create } from "zustand";

/** Where the scale dialog is: closed, open, or hidden while a known-length line is drawn on the page. */
interface MeasureUiState {
  dialogOpen: boolean;
  calibrating: boolean;
  /** Length of the line drawn to calibrate, in PDF points. */
  drawnPoints: number | null;
  openDialog: () => void;
  closeDialog: () => void;
  startCalibration: () => void;
  cancelCalibration: () => void;
  finishCalibration: (points: number) => void;
}

export const useMeasureUi = create<MeasureUiState>()((set) => ({
  dialogOpen: false,
  calibrating: false,
  drawnPoints: null,
  openDialog: () => set({ dialogOpen: true, calibrating: false }),
  closeDialog: () => set({ dialogOpen: false, calibrating: false, drawnPoints: null }),
  startCalibration: () => set({ dialogOpen: false, calibrating: true, drawnPoints: null }),
  cancelCalibration: () => set({ dialogOpen: true, calibrating: false }),
  finishCalibration: (drawnPoints) => set({ dialogOpen: true, calibrating: false, drawnPoints }),
}));
