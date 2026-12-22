import type { Point } from "@snapotter/shared";
import { create } from "zustand";
import { hasRedactions, type RedactSearchSpec } from "@/lib/pdf-editor/redaction";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";

/*
 * Redaction view state: whether marks preview as the filled boxes they become,
 * where pending "redact all matches" entries hit (found by the client search,
 * a preview of what the server will find), and the once-per-session save
 * confirmation. Never undone or saved.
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
  /** The session whose redaction save the user already confirmed. */
  acknowledgedSession: string | null;
  /** Set while the save confirmation is on screen; answer with true to save. */
  confirmSave: ((go: boolean) => void) | null;
  setPreview: (preview: boolean) => void;
  setSearchPreview: (preview: RedactSearchPreview | null) => void;
  reset: () => void;
}

const initial = {
  preview: false,
  searchPreview: null as RedactSearchPreview | null,
  acknowledgedSession: null as string | null,
  confirmSave: null as ((go: boolean) => void) | null,
};

export const useRedactionUi = create<RedactionUiState>()((set) => ({
  ...initial,
  setPreview: (preview) => set({ preview }),
  setSearchPreview: (searchPreview) => set({ searchPreview }),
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
 * "Redactions permanently remove content": asked before the first save of a
 * session that carries redactions. Resolves true to go ahead.
 */
export function confirmSaveWithRedactions(): Promise<boolean> {
  const store = usePdfEditorStore.getState();
  if (!hasRedactions(store.doc)) return Promise.resolve(true);
  const sessionId = store.session?.id ?? null;
  const ui = useRedactionUi.getState();
  if (sessionId !== null && ui.acknowledgedSession === sessionId) return Promise.resolve(true);
  ui.confirmSave?.(false);
  return new Promise((resolve) => {
    useRedactionUi.setState({
      confirmSave: (go) => {
        useRedactionUi.setState({
          confirmSave: null,
          ...(go && sessionId ? { acknowledgedSession: sessionId } : {}),
        });
        resolve(go);
      },
    });
  });
}
