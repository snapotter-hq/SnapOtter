import { emptyEditDocument, type PageRef, type Quad } from "@snapotter/shared";
import { describe, expect, it } from "vitest";
import {
  areaRedaction,
  hasNewRedactions,
  hasRedactions,
  marksByPage,
  overlayFontSize,
  overlayTextColor,
  quadRedactions,
  redactionKeys,
  redactionStyle,
  redactionSummary,
  redactMode,
  redactSearchSpec,
  specCoversPage,
} from "../../../apps/web/src/lib/pdf-editor/redaction.js";

const page = (id: string): PageRef => ({
  id,
  kind: "blank",
  width: 612,
  height: 792,
  rotate: 0,
  cropBox: null,
});

const quad = (x0: number, y0: number, x1: number, y1: number): Quad => [
  { x: x0, y: y0 },
  { x: x1, y: y0 },
  { x: x0, y: y1 },
  { x: x1, y: y1 },
];

function ids() {
  let n = 0;
  return () => `r${++n}`;
}

describe("redaction tool options", () => {
  it("defaults to area marks in black with no overlay", () => {
    expect(redactMode({})).toBe("area");
    expect(redactionStyle({})).toEqual({ fill: "#000000", overlayText: "" });
  });

  it("reads a chosen mode, fill and overlay, and rejects junk", () => {
    expect(redactMode({ redactMode: "text" })).toBe("text");
    expect(redactMode({ redactMode: "other" })).toBe("area");
    expect(redactionStyle({ redactFill: "#FF0000", redactOverlay: "REDACTED" })).toEqual({
      fill: "#ff0000",
      overlayText: "REDACTED",
    });
    expect(redactionStyle({ redactFill: "red", redactOverlay: 5 })).toEqual({
      fill: "#000000",
      overlayText: "",
    });
    expect(redactionStyle({ redactOverlay: "x".repeat(300) }).overlayText).toHaveLength(200);
  });
});

describe("building marks", () => {
  const style = { fill: "#000000", overlayText: "REDACTED" };

  it("makes one mark over a dragged box", () => {
    const rect = { x0: 10, y0: 20, x1: 110, y1: 60 };
    expect(areaRedaction("p1", rect, style, "a")).toEqual({
      id: "a",
      pageId: "p1",
      type: "redaction",
      rects: [rect],
      source: "area",
      fill: "#000000",
      overlayText: "REDACTED",
    });
  });

  it("makes one mark per page from quads, a box per quad, skipping empty quads", () => {
    const marks = quadRedactions(
      [
        { pageId: "p1", quads: [quad(10, 100, 60, 114), quad(10, 120, 40, 134)] },
        { pageId: "p2", quads: [quad(5, 5, 5, 20)] },
        { pageId: "p3", quads: [quad(1, 2, 3, 4)] },
      ],
      style,
      ids(),
    );
    expect(marks).toHaveLength(2);
    expect(marks[0]).toMatchObject({
      id: "r1",
      pageId: "p1",
      source: "text",
      rects: [
        { x0: 10, y0: 100, x1: 60, y1: 114 },
        { x0: 10, y0: 120, x1: 40, y1: 134 },
      ],
    });
    expect(marks[1]).toMatchObject({ pageId: "p3", rects: [{ x0: 1, y0: 2, x1: 3, y1: 4 }] });
  });

  it("bounds a turned quad", () => {
    const [mark] = quadRedactions(
      [
        {
          pageId: "p1",
          quads: [
            [
              { x: 50, y: 10 },
              { x: 60, y: 20 },
              { x: 40, y: 20 },
              { x: 50, y: 30 },
            ],
          ],
        },
      ],
      style,
      ids(),
    );
    expect(mark.rects).toEqual([{ x0: 40, y0: 10, x1: 60, y1: 30 }]);
  });
});

describe("redact all matches", () => {
  const options = { caseSensitive: false, wholeWord: true };

  it("adds a trimmed query over every page", () => {
    expect(redactSearchSpec([], "  secret ", options, "#000000")).toEqual({
      query: "secret",
      caseSensitive: false,
      wholeWord: true,
      pageIds: "all",
      fill: "#000000",
    });
  });

  it("refuses a blank query and a duplicate", () => {
    expect(redactSearchSpec([], "   ", options, "#000000")).toBeNull();
    const first = redactSearchSpec([], "secret", options, "#000000");
    if (!first) throw new Error("expected a spec");
    expect(redactSearchSpec([first], "secret", options, "#ff0000")).toBeNull();
    const looser = redactSearchSpec([first], "secret", { ...options, wholeWord: false }, "#000000");
    expect(looser?.wholeWord).toBe(false);
  });

  it("knows the pages a spec covers", () => {
    const spec = { query: "a", caseSensitive: false, wholeWord: false, fill: "#000000" };
    expect(specCoversPage({ ...spec, pageIds: "all" }, "p9")).toBe(true);
    expect(specCoversPage({ ...spec, pageIds: ["p1"] }, "p1")).toBe(true);
    expect(specCoversPage({ ...spec, pageIds: ["p1"] }, "p2")).toBe(false);
  });
});

describe("summaries", () => {
  it("groups marks by page in page order and counts pending searches", () => {
    const doc = emptyEditDocument([page("p1"), page("p2"), page("p3")]);
    const style = { fill: "#000000", overlayText: "" };
    const box = { x0: 0, y0: 0, x1: 10, y1: 10 };
    doc.objects = [
      areaRedaction("p3", box, style, "c"),
      { id: "w", pageId: "p1", type: "whiteout", rect: box, color: "#ffffff" },
      areaRedaction("p1", box, style, "a"),
      areaRedaction("p3", box, style, "d"),
    ];
    expect(marksByPage(doc).map((p) => [p.pageId, p.pageIndex, p.marks.map((m) => m.id)])).toEqual([
      ["p1", 0, ["a"]],
      ["p3", 2, ["c", "d"]],
    ]);
    expect(redactionSummary(doc)).toEqual({ marks: 3, markedPages: 2, searches: 0 });
    expect(hasRedactions(doc)).toBe(true);
  });

  it("has no redactions in a fresh document, and some with only a search", () => {
    const doc = emptyEditDocument([page("p1")]);
    expect(hasRedactions(doc)).toBe(false);
    doc.document.redactSearch = [
      { query: "x", caseSensitive: false, wholeWord: false, pageIds: "all", fill: "#000000" },
    ];
    expect(redactionSummary(doc)).toEqual({ marks: 0, markedPages: 0, searches: 1 });
    expect(hasRedactions(doc)).toBe(true);
  });
});

describe("overlay look", () => {
  it("writes white on dark fills and black on light ones", () => {
    expect(overlayTextColor("#000000")).toBe("#ffffff");
    expect(overlayTextColor("#ffffff")).toBe("#000000");
    expect(overlayTextColor("#dc2626")).toBe("#ffffff");
    expect(overlayTextColor("#fef3c7")).toBe("#000000");
  });

  it("sizes the label to the box like the server, between 4 and 11 pt", () => {
    expect(overlayFontSize({ x0: 0, y0: 0, x1: 100, y1: 2 })).toBe(4);
    expect(overlayFontSize({ x0: 0, y0: 0, x1: 100, y1: 10 })).toBe(8);
    expect(overlayFontSize({ x0: 0, y0: 0, x1: 100, y1: 100 })).toBe(11);
  });
});

describe("what a save confirmation covered", () => {
  const style = { fill: "#000000", overlayText: "" };
  const box = { x0: 0, y0: 0, x1: 10, y1: 10 };
  const spec = {
    query: "secret",
    caseSensitive: false,
    wholeWord: false,
    pageIds: "all" as const,
    fill: "#000000",
  };

  it("keys every mark and every search entry", () => {
    const doc = emptyEditDocument([page("p1")]);
    doc.objects = [areaRedaction("p1", box, style, "a")];
    doc.document.redactSearch = [spec];
    expect(redactionKeys(doc)).toEqual(["mark:a", 'search:["secret",false,false,"all"]']);
  });

  it("asks again only for redactions the confirmation did not cover", () => {
    const doc = emptyEditDocument([page("p1")]);
    doc.objects = [areaRedaction("p1", box, style, "a")];
    const seen = new Set(redactionKeys(doc));
    expect(hasNewRedactions(doc, seen)).toBe(false);
    // Removing a mark needs no new answer.
    expect(hasNewRedactions({ ...doc, objects: [] }, seen)).toBe(false);
    // A new mark, or a search entry, does.
    expect(
      hasNewRedactions(
        { ...doc, objects: [...doc.objects, areaRedaction("p1", box, style, "b")] },
        seen,
      ),
    ).toBe(true);
    expect(
      hasNewRedactions({ ...doc, document: { ...doc.document, redactSearch: [spec] } }, seen),
    ).toBe(true);
    expect(
      hasNewRedactions(
        { ...doc, document: { ...doc.document, redactSearch: [{ ...spec, wholeWord: true }] } },
        new Set([
          ...seen,
          ...redactionKeys({ ...doc, document: { ...doc.document, redactSearch: [spec] } }),
        ]),
      ),
    ).toBe(true);
  });
});
