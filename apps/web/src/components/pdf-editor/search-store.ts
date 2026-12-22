import { create } from "zustand";
import type { PendingReplacement, SearchHit } from "@/lib/pdf-editor/page-search";

/*
 * Find and replace state shared by the search panel, the find and replace
 * dialog and the page highlights. View state only: a replacement changes the
 * document through the editor store.
 */

export type SearchStatus = "idle" | "searching" | "done";
/** Where find fields live: the side panel tab, or the floating find and replace dialog. */
export type SearchSurface = "panel" | "dialog";

const EMPTY_HITS: readonly SearchHit[] = Object.freeze([]);
const EMPTY_PREVIEWS: readonly PendingReplacement[] = Object.freeze([]);

interface SearchState {
  query: string;
  replacement: string;
  caseSensitive: boolean;
  wholeWord: boolean;
  status: SearchStatus;
  hits: readonly SearchHit[];
  hitsByPage: ReadonlyMap<string, readonly SearchHit[]>;
  /** Index into hits of the current match, or -1. */
  active: number;
  /** The current match has been shown; until then, "next" shows it instead of moving on. */
  revealed: boolean;
  previewsByPage: ReadonlyMap<string, readonly PendingReplacement[]>;
  dialogOpen: boolean;
  /** Bumped to ask a surface's find field to take focus. */
  focusRequest: { surface: SearchSurface; n: number };

  setQuery: (query: string) => void;
  setReplacement: (replacement: string) => void;
  setOptions: (patch: { caseSensitive?: boolean; wholeWord?: boolean }) => void;
  setResults: (hits: SearchHit[], status: SearchStatus) => void;
  setPreviews: (previews: PendingReplacement[]) => void;
  setActive: (index: number) => void;
  step: (delta: 1 | -1) => void;
  openDialog: () => void;
  closeDialog: () => void;
  requestFocus: (surface: SearchSurface) => void;
  reset: () => void;
}

/** The next match in `delta`'s direction that is not hidden by a crop, wrapping; -1 when none. */
export function nextVisible(hits: readonly SearchHit[], active: number, delta: 1 | -1): number {
  const from = active < 0 ? (delta > 0 ? -1 : 0) : active;
  for (let i = 1; i <= hits.length; i++) {
    const index = (((from + delta * i) % hits.length) + hits.length) % hits.length;
    if (!hits[index].hidden) return index;
  }
  return -1;
}

function byPage<T extends { pageId: string }>(items: readonly T[]): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const item of items) {
    const list = out.get(item.pageId);
    if (list) list.push(item);
    else out.set(item.pageId, [item]);
  }
  return out;
}

const initial = {
  query: "",
  replacement: "",
  caseSensitive: false,
  wholeWord: false,
  status: "idle" as SearchStatus,
  hits: EMPTY_HITS,
  hitsByPage: new Map<string, readonly SearchHit[]>() as ReadonlyMap<string, readonly SearchHit[]>,
  active: -1,
  revealed: false,
  previewsByPage: new Map() as ReadonlyMap<string, readonly PendingReplacement[]>,
  dialogOpen: false,
  focusRequest: { surface: "panel" as SearchSurface, n: 0 },
};

export const useSearchStore = create<SearchState>()((set, get) => ({
  ...initial,
  setQuery: (query) => set({ query, revealed: false }),
  setReplacement: (replacement) => set({ replacement }),
  setOptions: (patch) => set({ ...patch, revealed: false }),
  setResults: (hits, status) =>
    set((state) => {
      // Keep the current match when it survives a re-run (an edit elsewhere).
      const currentId = state.hits[state.active]?.id;
      const kept = currentId ? hits.findIndex((hit) => hit.id === currentId) : -1;
      let active =
        hits.length === 0
          ? -1
          : kept >= 0
            ? kept
            : Math.min(Math.max(state.active, 0), hits.length - 1);
      // Matches outside a crop are never the current one.
      if (active >= 0 && hits[active].hidden) active = hits.findIndex((hit) => !hit.hidden);
      return { hits, hitsByPage: byPage(hits), status, active };
    }),
  setPreviews: (previews) =>
    set({ previewsByPage: previews.length === 0 ? new Map() : byPage(previews) }),
  setActive: (active) => set({ active, revealed: true }),
  step: (delta) => {
    const { hits, active, revealed } = get();
    if (hits.length === 0) return;
    if (!revealed && active >= 0 && !hits[active].hidden) {
      set({ revealed: true });
      return;
    }
    const next = nextVisible(hits, active, delta);
    if (next >= 0) set({ active: next, revealed: true });
  },
  openDialog: () =>
    set((s) => ({
      dialogOpen: true,
      focusRequest: { surface: "dialog", n: s.focusRequest.n + 1 },
    })),
  closeDialog: () => set({ dialogOpen: false }),
  requestFocus: (surface) => set((s) => ({ focusRequest: { surface, n: s.focusRequest.n + 1 } })),
  reset: () => set(initial),
}));

export function selectPageHits(pageId: string) {
  return (state: SearchState) => state.hitsByPage.get(pageId) ?? EMPTY_HITS;
}

export function selectPagePreviews(pageId: string) {
  return (state: SearchState) => state.previewsByPage.get(pageId) ?? EMPTY_PREVIEWS;
}

export function selectActiveHit(state: SearchState): SearchHit | undefined {
  return state.hits[state.active];
}
