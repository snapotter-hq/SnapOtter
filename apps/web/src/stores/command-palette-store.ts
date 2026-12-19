import { create } from "zustand";

interface CommandPaletteState {
  open: boolean;
  openPalette: () => void;
  closePalette: () => void;
}

/**
 * One palette for the whole app. RootLayout mounts it once and the global
 * shortcut and the top-nav button both open it through this store, so no page
 * owns a second copy or has to coordinate with another.
 */
export const useCommandPaletteStore = create<CommandPaletteState>((set) => ({
  open: false,
  openPalette: () => set({ open: true }),
  closePalette: () => set({ open: false }),
}));
