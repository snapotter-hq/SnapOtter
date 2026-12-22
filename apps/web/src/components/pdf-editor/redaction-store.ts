import type { Point } from "@snapotter/shared";
import { create } from "zustand";
import {
  hasNewRedactions,
  hasRedactions,
  type RedactSearchSpec,
  redactionKeys,
} from "@/lib/pdf-editor/redaction";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";

/*
 * Redaction view state: whether marks preview as the filled boxes they become,
 * where pending "redact all matches" entries hit (found by the client search,
 * a preview of what the server will find), and the save confirmation, asked
 * again whenever marks or search entries were added since the last answer.
 * Never undone or saved.
 */

export interface RedactSearchMark {
  quad: readonly Point[];
  fill: string;
}

const EMPTY_MARKS: readonly RedactSearchMark[] = Object.freeze([]);

export interface RedactSearchPreview {
  /** The entries these results were computed for (the document's array, by reference). */
  specs: readonly RedactSearchSpec[];
  /** Matches per entry, in entry order. */
  counts: readonly number[];
  /** Matches per page id, every entry together, each with its entry's fill. */
  marksByPage: ReadonlyMap<string, readonly RedactSearchMark[]>;
}

interface RedactionUiState {
  /** Marks drawn as the filled boxes the save will paint, instead of outlines. */
  preview: boolean;
  searchPreview: RedactSearchPreview | null;
  /** What the last confirmed save covered (redactionKeys), per session. */
  acknowledged: { sessionId: string; keys: ReadonlySet<string> } | null;
  /**
   * The user picked "Also remove document metadata" (in the panel or the
   * confirmation). Until then the confirmation offers it switched on.
   */
  scrubChosen: boolean;
  /** Set while the save confirmation is on screen; answer with true to save. */
  confirmSave: ((go: boolean) => void) | null;
  setPreview: (preview: boolean) => void;
  setSearchPreview: (preview: RedactSearchPreview | null) => void;
  setScrubChosen: () => void;
  reset: () => void;
}

const initial = {
  preview: false,
  searchPreview: null as RedactSearchPreview | null,
  acknowledged: null as { sessionId: string; keys: ReadonlySet<string> } | null,
  scrubChosen: false,
  confirmSave: null as ((go: boolean) => void) | null,
};

export const useRedactionUi = create<RedactionUiState>()((set) => ({
  ...initial,
  setPreview: (preview) => set({ preview }),
  setSearchPreview: (searchPreview) => set({ searchPreview }),
  setScrubChosen: () => set({ scrubChosen: true }),
  reset: () => set(initial),
}));

export function selectPageRedactMarks(pageId: string) {
  return (state: RedactionUiState) => state.searchPreview?.marksByPage.get(pageId) ?? EMPTY_MARKS;
}

/** Client match count of a pending entry, or null while it has not been searched yet. */
export function redactSearchCount(
  preview: RedactSearchPreview | null,
  specs: readonly RedactSearchSpec[],
  index: number,
): number | null {
  if (!preview || preview.specs !== specs) return null;
  return preview.counts[index] ?? null;
}

/**
 * "Redactions permanently remove content": asked before a save that carries
 * redactions the user has not confirmed yet in this session. Resolves true
 * to go ahead.
 */
export function confirmSaveWithRedactions(): Promise<boolean> {
  const store = usePdfEditorStore.getState();
  if (!hasRedactions(store.doc)) return Promise.resolve(true);
  const sessionId = store.session?.id ?? null;
  const ui = useRedactionUi.getState();
  const acknowledged = ui.acknowledged;
  if (
    sessionId !== null &&
    acknowledged?.sessionId === sessionId &&
    !hasNewRedactions(store.doc, acknowledged.keys)
  ) {
    return Promise.resolve(true);
  }
  ui.confirmSave?.(false);
  return new Promise((resolve) => {
    useRedactionUi.setState({
      confirmSave: (go) => {
        useRedactionUi.setState({
          confirmSave: null,
          ...(go && sessionId
            ? {
                acknowledged: {
                  sessionId,
                  keys: new Set(redactionKeys(usePdfEditorStore.getState().doc)),
                },
              }
            : {}),
        });
        resolve(go);
      },
    });
  });
}
