import type { EditObject } from "@snapotter/shared";
import { create } from "zustand";

/*
 * The object a drawing tool is drawing right now (a stroke, a rubber-banded
 * shape). It is not in the document and never undone or saved; the tool adds
 * the finished object to the editor store on release.
 */

interface DrawState {
  draft: EditObject | null;
  setDraft: (draft: EditObject | null) => void;
}

export const useDrawStore = create<DrawState>()((set) => ({
  draft: null,
  setDraft: (draft) => set({ draft }),
}));
