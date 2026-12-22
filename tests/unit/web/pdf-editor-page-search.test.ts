import type { Matrix } from "@snapotter/shared";
import { describe, expect, it } from "vitest";
import {
  type PageSearchInput,
  pendingReplacements,
  searchPage,
} from "@/lib/pdf-editor/page-search";
import { itemQuad, lineQuad, quadCenter } from "@/lib/pdf-editor/page-text";
import { newSpanEdit } from "@/lib/pdf-editor/text-edit";

const FONT = { fontFamily: "serif", fontWeight: "normal", fontStyle: "normal" } as const;

// A Letter page: PDF user space has y up from the bottom, U-space y down from the top.
const PAGE: Matrix = [1, 0, 0, -1, 0, 792];

function item(str: string, x: number, baseline: number, size = 12) {
  // Equal-width characters at 0.5 em each.
  return {
    str,
    transform: [size, 0, 0, size, x, 792 - baseline] as Matrix,
    width: str.length * size * 0.5,
    fontFamily: "sans-serif",
  };
}

function input(overrides: Partial<PageSearchInput> = {}): PageSearchInput {
  return {
    pageId: "p1",
    pageIndex: 0,
    items: [item("Invoice 1001", 72, 100), item("Invoices archive", 72, 140)],
    pageTransform: PAGE,
    edits: [],
    replaceSpecs: [],
    ...overrides,
  };
}

describe("searchPage", () => {
  it("finds matches with their place on the page and some context", () => {
    const hits = searchPage(input(), "invoice", { caseSensitive: false, wholeWord: true });
    expect(hits).toHaveLength(1);
    const [hit] = hits;
    expect(hit).toMatchObject({ before: "", match: "Invoice", after: " 1001" });
    const center = quadCenter(hit.quad);
    expect(center.x).toBeCloseTo(72 + 3.5 * 6, 0);
    expect(center.y).toBeGreaterThan(88);
    expect(center.y).toBeLessThan(100);
  });

  it("searches an edited span's new text instead of the original under it", () => {
    const span = {
      id: "0:0:0:0",
      text: "Invoice 1001",
      bbox: { x0: 72, y0: 89, x1: 144, y1: 103 },
      origin: { x: 72, y: 100 },
      dir: [1, 0] as [number, number],
      font: {
        name: "Helvetica",
        xref: 5,
        flags: 0,
        size: 12,
        color: "#000000",
        embedded: true,
        ascender: 0.9,
        descender: -0.2,
      },
      invisible: false,
      lineId: "0:0:0",
    };
    const edit = newSpanEdit("e1", "p1", span, "Receipt for Invoice 7");
    const hits = searchPage(input({ edits: [edit] }), "Invoice", {
      caseSensitive: true,
      wholeWord: true,
    });
    expect(hits).toHaveLength(1);
    expect(hits[0].target).toEqual({ kind: "edit", objectId: "e1", start: 12, end: 19 });
  });

  it("drops matches a pending replace-all entry will change, and previews the result", () => {
    const spec = { find: "Invoice", replace: "Receipt", caseSensitive: false, wholeWord: true };
    const withSpec = input({ replaceSpecs: [spec] });
    expect(searchPage(withSpec, "Invoice", { caseSensitive: false, wholeWord: false })).toEqual([
      expect.objectContaining({ match: "Invoice", after: "s archive" }),
    ]);
    const previews = pendingReplacements(withSpec);
    expect(previews).toHaveLength(1);
    expect(previews[0]).toMatchObject({ text: "Receipt 1001", size: 12, angle: 0 });
    expect(previews[0].origin).toEqual({ x: 72, y: 100 });
  });
});

describe("pending replacement look", () => {
  const spec = { find: "Invoice", replace: "Receipt", caseSensitive: false, wholeWord: true };

  it("takes the colour and weight of the span the run belongs to", () => {
    const red = {
      id: "0:0:0:0",
      text: "Invoice 1001",
      bbox: { x0: 72, y0: 89, x1: 144, y1: 103 },
      origin: { x: 72, y: 100 },
      dir: [1, 0] as [number, number],
      font: {
        name: "Times-BoldItalic",
        xref: 5,
        flags: 4 | 16 | 2,
        size: 12,
        color: "#cc0000",
        embedded: true,
        ascender: 0.9,
        descender: -0.2,
      },
      invisible: false,
      lineId: "0:0:0",
    };
    const [preview] = pendingReplacements(input({ replaceSpecs: [spec], spans: [red] }));
    expect(preview).toMatchObject({ color: "#cc0000", fontWeight: "bold", fontStyle: "italic" });
    expect(preview.fontFamily).toMatch(/serif$/);
  });

  it("falls back to black in the run's family before the page is inspected", () => {
    const [preview] = pendingReplacements(input({ replaceSpecs: [spec] }));
    expect(preview).toMatchObject({
      color: "#000000",
      fontFamily: "sans-serif",
      fontWeight: "normal",
      fontStyle: "normal",
    });
  });
});

describe("itemQuad", () => {
  it("follows a run turned a quarter", () => {
    const run = { str: "abcd", transform: [0, 12, -12, 0, 100, 500] as Matrix, width: 24 };
    const quad = itemQuad(run, 0, 4, PAGE);
    const center = quadCenter(quad);
    // The run goes up the page from (100, 500): in U-space that is up from y = 292.
    expect(center.y).toBeCloseTo(292 - 12, 0);
    expect(center.x).toBeLessThan(100);
  });
});

describe("match geometry from glyph widths", () => {
  // A proportional face: "i" and "l" are narrow, "W" and "M" wide, the rest average.
  const widths: Record<string, number> = { i: 0.25, l: 0.25, W: 1, M: 1 };
  const stub = (text: string) => [...text].reduce((sum, c) => sum + (widths[c] ?? 0.5), 0);
  const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

  it("places a match in a run by the widths of the text before it", () => {
    // "illWM" measures 2.75 em; "ill" 0.75 and "illW" 1.75 of it, of a run 27.5 wide.
    const run = { str: "illWM", transform: [10, 0, 0, 10, 0, 0] as Matrix, width: 27.5 };
    const quad = itemQuad(run, 3, 4, IDENTITY, stub);
    expect(quad[0].x).toBeCloseTo(7.5);
    expect(quad[1].x).toBeCloseTo(17.5);
  });

  it("scales the measured widths to the run's advance from pdf.js", () => {
    const run = { str: "illWM", transform: [10, 0, 0, 10, 0, 0] as Matrix, width: 55 };
    const quad = itemQuad(run, 3, 4, IDENTITY, stub);
    expect(quad[0].x).toBeCloseTo(15);
    expect(quad[1].x).toBeCloseTo(35);
  });

  it("falls back to equal widths when nothing can be measured", () => {
    const run = { str: "illWM", transform: [10, 0, 0, 10, 0, 0] as Matrix, width: 25 };
    const quad = itemQuad(run, 3, 4, IDENTITY, () => null);
    expect(quad[0].x).toBeCloseTo(15);
    expect(quad[1].x).toBeCloseTo(20);
  });

  it("places a match in an edit's new text at the size it is drawn", () => {
    const quad = lineQuad({ x: 100, y: 50 }, [1, 0], 12, "WiW", 1, 2, FONT, stub);
    expect(quad[0].x).toBeCloseTo(112);
    expect(quad[1].x).toBeCloseTo(115);
  });
});
