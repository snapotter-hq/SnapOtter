import type { Point } from "@snapotter/shared";
import { create } from "zustand";

/** The Initials quick stamp asking for initials to be drawn once, for where to place them. */
interface StampUiState {
  initialsRequest: { pageId: string; point: Point } | null;
  askForInitials: (request: { pageId: string; point: Point }) => void;
  closeInitials: () => void;
}

export const useStampUi = create<StampUiState>()((set) => ({
  initialsRequest: null,
  askForInitials: (initialsRequest) => set({ initialsRequest }),
  closeInitials: () => set({ initialsRequest: null }),
}));
