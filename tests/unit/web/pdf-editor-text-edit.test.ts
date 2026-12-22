import type { InspectSpan } from "@snapotter/shared";
import { describe, expect, it } from "vitest";
import { borderSamples, createColorCache, medianColor } from "@/lib/pdf-editor/bg-sample";
import {
  dirAngle,
  findSpanEdit,
  isRtlText,
  lineExtent,
  newSpanEdit,
  originalFontCss,
  runsIntoNextSpan,
} from "@/lib/pdf-editor/text-edit";

function span(overrides: Partial<InspectSpan> = {}): InspectSpan {
  return {
    id: "0:0:0:0",
    text: "Total: 100",
    bbox: { x0: 72, y0: 90, x1: 140, y1: 104 },
    origin: { x: 72, y: 101 },
    dir: [1, 0],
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
    ...overrides,
  };
}

describe("medianColor", () => {
  it("takes the median of each channel, so a few glyph pixels do not tint the mask", () => {
    const samples: [number, number, number][] = [
      [250, 250, 240],
      [250, 250, 240],
      [250, 250, 240],
      [0, 0, 0],
      [10, 10, 10],
    ];
    expect(medianColor(samples)).toBe("#fafaf0");
  });

  it("averages the middle pair for an even count", () => {
    expect(
      medianColor([
        [0, 0, 0],
        [10, 20, 30],
        [20, 40, 60],
        [255, 255, 255],
      ]),
    ).toBe("#0f1e2d");
  });

  it("is white when nothing was sampled", () => {
    expect(medianColor([])).toBe("#ffffff");
  });
});

describe("borderSamples", () => {
  it("reads only the ring around the box and treats transparency as white", () => {
    const width = 5;
    const height = 5;
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        const inner = x > 0 && x < 4 && y > 0 && y < 4;
        data.set(inner ? [0, 0, 0, 255] : [200, 100, 50, 255], i);
      }
    }
    data.set([0, 0, 0, 0], 0);
    const ring = borderSamples({ data, width, height }, { x0: 0, y0: 0, x1: 4, y1: 4 });
    expect(ring).toHaveLength(16);
    expect(ring).toContainEqual([255, 255, 255]);
    expect(ring).not.toContainEqual([0, 0, 0]);
    expect(medianColor(ring)).toBe("#c86432");
  });
});

describe("span edits", () => {
  it("keeps the span's font, size, colour and OCR flag", () => {
    const edit = newSpanEdit("e1", "p1", span({ invisible: true }), "Total: 250");
    expect(edit).toMatchObject({
      type: "textEdit",
      originalText: "Total: 100",
      text: "Total: 250",
      font: { family: "original" },
      originalFont: { name: "Helvetica", xref: 5, flags: 0 },
      size: 12,
      ocr: true,
    });
  });

  it("finds the existing edit of a span by page and box", () => {
    const s = span();
    const edit = newSpanEdit("e1", "p1", s, "x");
    expect(findSpanEdit([edit], "p1", s)?.id).toBe("e1");
    expect(findSpanEdit([edit], "p2", s)).toBeUndefined();
    expect(findSpanEdit([edit], "p1", span({ bbox: { ...s.bbox, x0: 80 } }))).toBeUndefined();
  });

  it("previews the original font class and style from the flags", () => {
    expect(originalFontCss(4 | 16).fontFamily).toMatch(/serif$/);
    expect(originalFontCss(4 | 16).fontWeight).toBe("bold");
    expect(originalFontCss(8).fontFamily).toMatch(/monospace$/);
    expect(originalFontCss(2).fontStyle).toBe("italic");
    expect(originalFontCss(0, { bold: true, italic: false }).fontWeight).toBe("bold");
  });

  it("turns the editor with the line direction", () => {
    expect(dirAngle([1, 0])).toBe(0);
    expect(dirAngle([0, -1])).toBe(-90);
    expect(dirAngle([0, 1])).toBe(90);
  });
});

describe("TEXT_OVERFLOW preview", () => {
  const edit = newSpanEdit("e1", "p1", span(), "Total: 250");
  const next = {
    origin: { x: 150, y: 101 },
    dir: [1, 0] as [number, number],
    bbox: { x0: 150, y0: 90, x1: 200, y1: 104 },
  };

  it("measures the original reach from the origin", () => {
    expect(lineExtent(edit)).toBeCloseTo(68);
  });

  it("is quiet while the new text fits the original span", () => {
    expect(runsIntoNextSpan(edit, 68.2, false, [next])).toBe(false);
  });

  it("flags longer text that reaches the next span on the line", () => {
    expect(runsIntoNextSpan(edit, 90, false, [next])).toBe(true);
  });

  it("ignores longer text with nothing after it on the line", () => {
    expect(runsIntoNextSpan(edit, 90, false, [])).toBe(false);
    const below = {
      ...next,
      origin: { x: 150, y: 130 },
      bbox: { x0: 150, y0: 119, x1: 200, y1: 133 },
    };
    expect(runsIntoNextSpan(edit, 90, false, [below])).toBe(false);
    const farther = {
      ...next,
      origin: { x: 300, y: 101 },
      bbox: { x0: 300, y0: 90, x1: 340, y1: 104 },
    };
    expect(runsIntoNextSpan(edit, 90, false, [farther])).toBe(false);
  });

  it("looks backwards for right-to-left text", () => {
    const before = {
      origin: { x: 20, y: 101 },
      dir: [1, 0] as [number, number],
      bbox: { x0: 20, y0: 90, x1: 60, y1: 104 },
    };
    expect(isRtlText("مرحبا")).toBe(true);
    expect(isRtlText("Hello مرحبا")).toBe(false);
    expect(runsIntoNextSpan(edit, 90, true, [before])).toBe(true);
    expect(runsIntoNextSpan(edit, 90, false, [before])).toBe(false);
  });
});

describe("mask colour cache", () => {
  it("keeps at most its limit, dropping the least recently used colour", () => {
    const cache = createColorCache(2);
    cache.set("a", "#000001");
    cache.set("b", "#000002");
    expect(cache.get("a")).toBe("#000001");
    cache.set("c", "#000003");
    expect(cache.get("b")).toBeUndefined();
    expect(cache.get("a")).toBe("#000001");
    expect(cache.get("c")).toBe("#000003");
    expect(cache.size()).toBe(2);
  });

  it("forgets everything on clear", () => {
    const cache = createColorCache(4);
    cache.set("a", "#000001");
    cache.clear();
    expect(cache.get("a")).toBeUndefined();
  });
});
