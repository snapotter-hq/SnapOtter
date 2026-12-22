import { beforeEach, describe, expect, it } from "vitest";
import {
  nextVisible,
  useSearchStore,
} from "../../../apps/web/src/components/pdf-editor/search-store.js";
import type { SearchHit } from "../../../apps/web/src/lib/pdf-editor/page-search.js";

const hit = (id: string, hidden = false): SearchHit => ({
  id,
  pageId: "p",
  pageIndex: 0,
  quad: [],
  before: "",
  match: id,
  after: "",
  target: { kind: "item", itemIndex: 0, start: 0, end: 1 },
  ...(hidden ? { hidden } : {}),
});

describe("matches hidden by a crop", () => {
  beforeEach(() => useSearchStore.getState().reset());

  it("steps over hidden matches in both directions and wraps", () => {
    const hits = [hit("a"), hit("b", true), hit("c", true), hit("d")];
    expect(nextVisible(hits, 0, 1)).toBe(3);
    expect(nextVisible(hits, 3, 1)).toBe(0);
    expect(nextVisible(hits, 0, -1)).toBe(3);
    expect(nextVisible(hits, -1, 1)).toBe(0);
    expect(nextVisible([hit("a", true)], -1, 1)).toBe(-1);
  });

  it("never makes a hidden match the current one", () => {
    const s = useSearchStore.getState();
    s.setResults([hit("a", true), hit("b"), hit("c", true)], "done");
    expect(useSearchStore.getState().active).toBe(1);
    useSearchStore.getState().step(1);
    useSearchStore.getState().step(1);
    expect(useSearchStore.getState().active).toBe(1);
    useSearchStore.getState().setResults([hit("a", true)], "done");
    expect(useSearchStore.getState().active).toBe(-1);
    useSearchStore.getState().step(1);
    expect(useSearchStore.getState().active).toBe(-1);
  });
});
