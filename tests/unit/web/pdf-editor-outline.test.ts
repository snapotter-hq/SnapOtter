import {
  type Bookmark,
  emptyEditDocument,
  type OutlineItem,
  type PageRef,
} from "@snapotter/shared";
import { describe, expect, it } from "vitest";
import {
  canIndent,
  countBookmarks,
  findBookmark,
  flattenOutline,
  getNode,
  indentBookmark,
  insertBookmark,
  MAX_OUTLINE_DEPTH,
  moveBookmark,
  outdentBookmark,
  outlineToBookmarks,
  pruneBookmarks,
  REMOVED_PAGE_ID,
  removeBookmark,
  renameBookmark,
  withoutDeadPageRefs,
  withoutPlaceholders,
} from "../../../apps/web/src/lib/pdf-editor/outline.js";

function page(id: string, index: number, source = "base"): PageRef {
  return { id, kind: "source", source, index, rotate: 0, cropBox: null };
}

function bm(title: string, pageId = "a", children: Bookmark[] = []): Bookmark {
  return { title, pageId, children };
}

function titles(tree: Bookmark[]): string[] {
  return flattenOutline(tree).map((r) => `${"-".repeat(r.depth - 1)}${r.node.title}`);
}

describe("outlineToBookmarks", () => {
  const outline: OutlineItem[] = [
    {
      title: "One",
      page: 0,
      y: 120,
      children: [{ title: "Sub", page: 2, y: null, children: [] }],
    },
    { title: "Gone", page: 5, y: 0, children: [] },
    { title: "Nowhere", page: -1, y: null, children: [] },
  ];

  it("names pages by the first PageRef of each base page, after a reorder", () => {
    const pages = [page("c", 2), page("a", 0), page("a2", 0), page("b", 1)];
    const tree = outlineToBookmarks(outline, pages);
    expect(tree[0].pageId).toBe("a");
    expect(tree[0].y).toBe(120);
    expect(tree[0].children[0]).toEqual({ title: "Sub", pageId: "c", children: [] });
  });

  it("marks entries whose page was deleted or never existed, and strips them on commit", () => {
    const tree = outlineToBookmarks(outline, [page("a", 0), page("c", 2)]);
    expect(tree[1].pageId).toBe(REMOVED_PAGE_ID);
    expect(tree[2].pageId).toBe(REMOVED_PAGE_ID);
    expect(titles(withoutPlaceholders(tree))).toEqual(["One", "-Sub"]);
  });

  it("ignores pages from inserted PDFs", () => {
    const tree = outlineToBookmarks(outline.slice(0, 1), [page("x", 0, "asset9"), page("a", 0)]);
    expect(tree[0].pageId).toBe("a");
  });

  it("promotes the children of a dropped entry", () => {
    const tree = outlineToBookmarks(
      [
        {
          title: "Parent",
          page: -1,
          y: null,
          children: [{ title: "Kid", page: 0, y: 5, children: [] }],
        },
      ],
      [page("a", 0)],
    );
    expect(titles(withoutPlaceholders(tree))).toEqual(["Kid"]);
  });
});

describe("outline edits", () => {
  const tree = [bm("A", "a", [bm("A1"), bm("A2")]), bm("B"), bm("C")];

  it("inserts after the selection, or at the end", () => {
    const after = insertBookmark(tree, [0, 0], bm("new"));
    expect(titles(after?.tree ?? [])).toEqual(["A", "-A1", "-new", "-A2", "B", "C"]);
    expect(after?.path).toEqual([0, 1]);
    const end = insertBookmark(tree, null, bm("new"));
    expect(titles(end?.tree ?? []).at(-1)).toBe("new");
    expect(end?.path).toEqual([3]);
  });

  it("renames and deletes with children promoted or removed", () => {
    expect(getNode(renameBookmark(tree, [0, 1], "X"), [0, 1])?.title).toBe("X");
    expect(titles(removeBookmark(tree, [0], "promote"))).toEqual(["A1", "A2", "B", "C"]);
    expect(titles(removeBookmark(tree, [0], "delete"))).toEqual(["B", "C"]);
  });

  it("reorders among siblings and stops at the ends", () => {
    expect(titles(moveBookmark(tree, [1], -1)?.tree ?? [])).toEqual(["B", "A", "-A1", "-A2", "C"]);
    expect(moveBookmark(tree, [1], -1)?.path).toEqual([0]);
    expect(moveBookmark(tree, [0], -1)).toBeNull();
    expect(moveBookmark(tree, [2], 1)).toBeNull();
  });

  it("nests under the previous sibling and brings its children along", () => {
    const edit = indentBookmark(tree, [1]);
    expect(titles(edit?.tree ?? [])).toEqual(["A", "-A1", "-A2", "-B", "C"]);
    expect(edit?.path).toEqual([0, 2]);
    expect(indentBookmark(tree, [0])).toBeNull();
  });

  it("moves out one level to sit after the parent", () => {
    const edit = outdentBookmark(tree, [0, 0]);
    expect(titles(edit?.tree ?? [])).toEqual(["A", "-A2", "A1", "B", "C"]);
    expect(edit?.path).toEqual([1]);
    expect(outdentBookmark(tree, [1])).toBeNull();
  });

  it("refuses to nest past the depth cap", () => {
    let deep: Bookmark = bm("leaf");
    for (let i = 0; i < MAX_OUTLINE_DEPTH - 1; i++) deep = bm(`n${i}`, "a", [deep]);
    const forest = [bm("first"), deep];
    expect(countBookmarks(forest)).toBe(MAX_OUTLINE_DEPTH + 1);
    expect(canIndent(forest, [1])).toBe(false);
    expect(indentBookmark(forest, [1])).toBeNull();
  });

  it("finds a node by predicate", () => {
    expect(findBookmark(tree, (n) => n.title === "A2")).toEqual([0, 1]);
  });
});

describe("dead page references", () => {
  it("drops bookmarks on deleted pages (children move up) and labels starting there", () => {
    const doc = emptyEditDocument([page("a", 0), page("c", 2)]);
    doc.document.bookmarks = [bm("Gone", "b", [bm("Kid", "c")]), bm("Stay", "a")];
    doc.document.pageLabels = [
      { startPageId: "a", style: "r", prefix: "", firstNumber: 1 },
      { startPageId: "b", style: "D", prefix: "", firstNumber: 1 },
    ];
    const out = withoutDeadPageRefs(doc);
    expect(titles(out.document.bookmarks ?? [])).toEqual(["Kid", "Stay"]);
    expect(out.document.pageLabels).toHaveLength(1);
  });

  it("returns the same document when nothing dangles", () => {
    const doc = emptyEditDocument([page("a", 0)]);
    doc.document.bookmarks = [bm("Stay", "a")];
    expect(withoutDeadPageRefs(doc)).toBe(doc);
    expect(pruneBookmarks(doc.document.bookmarks, () => true)).toEqual(doc.document.bookmarks);
  });
});
