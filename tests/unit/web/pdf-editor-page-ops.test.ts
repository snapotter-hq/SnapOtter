import type { EditDocument, EditObject, PageRef } from "@snapotter/shared";
import { emptyEditDocument } from "@snapotter/shared";
import { describe, expect, it } from "vitest";
import { replacePage } from "../../../apps/web/src/lib/pdf-editor/doc-commands";
import {
  A4_SIZE,
  actionTargets,
  blankPageSize,
  clickSelection,
  dropIndex,
  EMPTY_PAGE_SELECTION,
  extractDocument,
  imagePageSize,
  LETTER_SIZE,
  pageHasEdits,
  pruneSelection,
  stepIndex,
  toPoints,
} from "../../../apps/web/src/lib/pdf-editor/page-ops";

const ORDER = ["a", "b", "c", "d", "e"];

function source(id: string, index: number): PageRef {
  return { id, kind: "source", source: "base", index, rotate: 0, cropBox: null };
}

function doc(): EditDocument {
  const base = emptyEditDocument(ORDER.map((id, i) => source(id, i)));
  const note = (id: string, pageId: string) =>
    ({
      id,
      pageId,
      type: "whiteout",
      rect: { x0: 0, y0: 0, x1: 10, y1: 10 },
      rotation: 0,
      color: "#ffffff",
    }) as unknown as EditObject;
  return { ...base, objects: [note("o1", "b"), note("o2", "d")] };
}

describe("clickSelection", () => {
  it("picks one page on a plain click", () => {
    expect(clickSelection({ ids: ["a", "c"], anchor: "a" }, ORDER, "d", "single")).toEqual({
      ids: ["d"],
      anchor: "d",
    });
  });

  it("toggles a page in and out, keeping document order", () => {
    const one = clickSelection({ ids: ["d"], anchor: "d" }, ORDER, "b", "toggle");
    expect(one).toEqual({ ids: ["b", "d"], anchor: "b" });
    expect(clickSelection(one, ORDER, "d", "toggle")).toEqual({ ids: ["b"], anchor: "d" });
  });

  it("selects a range from the anchor either way", () => {
    expect(clickSelection({ ids: ["b"], anchor: "b" }, ORDER, "d", "range").ids).toEqual([
      "b",
      "c",
      "d",
    ]);
    expect(clickSelection({ ids: ["d"], anchor: "d" }, ORDER, "a", "range").ids).toEqual([
      "a",
      "b",
      "c",
      "d",
    ]);
    // No anchor yet: the range is the clicked page alone.
    expect(clickSelection(EMPTY_PAGE_SELECTION, ORDER, "c", "range").ids).toEqual(["c"]);
  });

  it("prunes pages that left the document", () => {
    const pruned = pruneSelection({ ids: ["e", "b", "x"], anchor: "x" }, ORDER);
    expect(pruned).toEqual({ ids: ["b", "e"], anchor: null });
    const same = { ids: ["a"], anchor: "a" };
    expect(pruneSelection(same, ORDER)).toBe(same);
  });
});

describe("dropIndex", () => {
  it("lands after the target when dragging down and before it when dragging up", () => {
    expect(dropIndex(ORDER, ["a"], "a", "c")).toBe(2);
    expect(dropIndex(ORDER, ["d"], "d", "b")).toBe(1);
  });

  it("moves a selection together", () => {
    // b and c dragged onto e: rest is a, d, e, so after e is 3.
    expect(dropIndex(ORDER, ["b", "c"], "b", "e")).toBe(3);
    expect(dropIndex(ORDER, ["c", "d"], "d", "a")).toBe(0);
  });

  it("is a no-op on itself or on another moving page", () => {
    expect(dropIndex(ORDER, ["a"], "a", "a")).toBeNull();
    expect(dropIndex(ORDER, ["a", "b"], "a", "b")).toBeNull();
    expect(dropIndex(ORDER, ["a"], "a", "zz")).toBeNull();
  });
});

describe("stepIndex", () => {
  it("moves pages one place either way and stops at the ends", () => {
    expect(stepIndex(ORDER, ["c"], -1)).toBe(1);
    expect(stepIndex(ORDER, ["c"], 1)).toBe(3);
    expect(stepIndex(ORDER, ["a"], -1)).toBeNull();
    expect(stepIndex(ORDER, ["e"], 1)).toBeNull();
    // b and c move as a block: rest is a, d, e.
    expect(stepIndex(ORDER, ["b", "c"], 1)).toBe(2);
    expect(stepIndex(ORDER, ["zz"], 1)).toBeNull();
  });
});

describe("actionTargets", () => {
  it("uses the selection in document order, else the current page", () => {
    expect(actionTargets(["d", "a"], ORDER, 0)).toEqual(["a", "d"]);
    expect(actionTargets([], ORDER, 2)).toEqual(["c"]);
    expect(actionTargets([], ORDER, 99)).toEqual(["e"]);
  });
});

describe("page sizes", () => {
  it("converts units to points", () => {
    expect(toPoints(1, "in")).toBe(72);
    expect(toPoints(25.4, "mm")).toBeCloseTo(72);
    expect(toPoints(2.54, "cm")).toBeCloseTo(72);
  });

  it("sizes a blank page from the choice", () => {
    const current = { width: 400, height: 300 };
    expect(blankPageSize({ kind: "current" }, current)).toEqual(current);
    expect(blankPageSize({ kind: "a4" }, current)).toEqual(A4_SIZE);
    expect(blankPageSize({ kind: "letter" }, current)).toEqual(LETTER_SIZE);
    expect(blankPageSize({ kind: "custom", width: 210, height: 297, unit: "mm" }, current)).toEqual(
      { width: 595.28, height: 841.89 },
    );
    expect(blankPageSize({ kind: "custom", width: 0, height: 10, unit: "in" }, current)).toBeNull();
    expect(
      blankPageSize({ kind: "custom", width: 300, height: 10, unit: "in" }, current),
    ).toBeNull();
  });

  it("sizes an image page at 150 dpi or as an A4 page turned to the picture", () => {
    expect(imagePageSize({ width: 1500, height: 3000 }, "dpi")).toEqual({
      width: 720,
      height: 1440,
    });
    expect(imagePageSize({ width: 200, height: 150 }, "a4")).toEqual({
      width: A4_SIZE.height,
      height: A4_SIZE.width,
    });
    expect(imagePageSize({ width: 100, height: 200 }, "a4")).toEqual(A4_SIZE);
  });
});

describe("extractDocument", () => {
  it("keeps only the chosen pages and their objects, leaving the input alone", () => {
    const input = doc();
    const out = extractDocument(input, ["d", "b"]);
    expect(out?.pages.map((p) => p.id)).toEqual(["b", "d"]);
    expect(out?.objects.map((o) => o.id)).toEqual(["o1", "o2"]);
    const single = extractDocument(input, ["d"]);
    expect(single?.objects.map((o) => o.id)).toEqual(["o2"]);
    expect(input.pages).toHaveLength(5);
    expect(extractDocument(input, ["nope"])).toBeNull();
    expect(extractDocument(input, ORDER)).toBe(input);
  });

  it("knows which pages carry edits", () => {
    expect(pageHasEdits(doc(), "b")).toBe(true);
    expect(pageHasEdits(doc(), "a")).toBe(false);
  });
});

describe("replacePage", () => {
  it("swaps a page in place with its objects removed, undoable as one step", () => {
    const input = doc();
    const replacement: PageRef = {
      id: "n",
      kind: "source",
      source: "asset-1",
      index: 0,
      rotate: 0,
      cropBox: null,
    };
    const command = replacePage(input, "b", replacement);
    expect(command).not.toBeNull();
    if (!command) return;
    const out = command.apply(input);
    expect(out.pages.map((p) => p.id)).toEqual(["a", "n", "c", "d", "e"]);
    expect(out.objects.map((o) => o.id)).toEqual(["o2"]);
    const back = command.revert(out);
    expect(back.pages.map((p) => p.id)).toEqual(ORDER);
    expect(back.objects.map((o) => o.id)).toEqual(["o1", "o2"]);
    expect(replacePage(input, "zz", replacement)).toBeNull();
  });
});
