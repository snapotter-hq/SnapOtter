import { create } from "zustand";
import type { BatesSpec, HeaderFooterSpec, WatermarkSpec } from "@/lib/pdf-editor/page-marks";

/*
 * View state of the page-mark dialogs: which one is open, and the values
 * being edited in it. The page overlay previews the draft while a dialog is
 * open and the saved document op otherwise; the document only changes when
 * the dialog applies.
 */

export type PageMarkKind = "headerFooter" | "bates" | "watermark";

interface PageMarksState {
  open: PageMarkKind | null;
  draftHeaderFooter: HeaderFooterSpec | null;
  draftBates: BatesSpec | null;
  draftWatermark: WatermarkSpec | null;
  openDialog: (kind: PageMarkKind) => void;
  closeDialog: () => void;
  setDraft: <K extends PageMarkKind>(kind: K, spec: DraftFor<K> | null) => void;
}

type DraftFor<K extends PageMarkKind> = K extends "headerFooter"
  ? HeaderFooterSpec
  : K extends "bates"
    ? BatesSpec
    : WatermarkSpec;

export const usePageMarksStore = create<PageMarksState>()((set) => ({
  open: null,
  draftHeaderFooter: null,
  draftBates: null,
  draftWatermark: null,
  openDialog: (open) => set({ open }),
  closeDialog: () =>
    set({ open: null, draftHeaderFooter: null, draftBates: null, draftWatermark: null }),
  setDraft: (kind, spec) =>
    set(
      kind === "headerFooter"
        ? { draftHeaderFooter: spec as HeaderFooterSpec | null }
        : kind === "bates"
          ? { draftBates: spec as BatesSpec | null }
          : { draftWatermark: spec as WatermarkSpec | null },
    ),
}));
