import { create } from "zustand";

interface SignInDialogState {
  open: boolean;
  openDialog: () => void;
  closeDialog: () => void;
}

/**
 * One in-place sign-in dialog for optional-auth instances. The top nav, the
 * mobile bottom nav, and Settings all open the same dialog, so signing in does
 * not navigate away from the page and the work already there survives (#132).
 */
export const useSignInDialogStore = create<SignInDialogState>((set) => ({
  open: false,
  openDialog: () => set({ open: true }),
  closeDialog: () => set({ open: false }),
}));
