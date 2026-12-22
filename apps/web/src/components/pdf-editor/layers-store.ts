import { create } from "zustand";

interface LayersState {
  /** Bumps on every visibility change so rendered pages know to redraw. */
  version: number;
  /** Visibility by layer xref once the user has touched layers; absent means the file's default. */
  states: Map<number, boolean>;
  apply: (states: Map<number, boolean>) => void;
  reset: () => void;
}

export const useLayersStore = create<LayersState>((set) => ({
  version: 0,
  states: new Map(),
  apply: (states) => set((s) => ({ version: s.version + 1, states })),
  reset: () => set({ version: 0, states: new Map() }),
}));
