import { describe, expect, it } from "vitest";
import {
  batesItem,
  batesLabel,
  fillTokens,
  headerFooterItems,
  marksFrame,
  parsePageRange,
  resolveTitle,
  selectedPages,
  tileOrigins,
  todayIso,
  turnedSize,
  watermarkImageSize,
  watermarkPlacements,
  watermarkTextSize,
} from "@/lib/pdf-editor/page-marks";

const font = { family: "noto-sans", bold: false, italic: false };
const headerFooter = {
  header: { left: "", center: "{title}", right: "" },
  footer: { left: "{date}", center: "", right: "Page {page} of {pages}" },
  font,
  size: 10,
  color: "#000000",
  margin: 24,
  pages: "all" as const,
  skipFirst: false,
};

describe("selectedPages", () => {
  it("selects every page, or a clamped 1-based range", () => {
    expect(selectedPages("all", 4)).toEqual([0, 1, 2, 3]);
    expect(selectedPages({ from: 2, to: 3 }, 4)).toEqual([1, 2]);
    expect(selectedPages({ from: 3, to: 99 }, 4)).toEqual([2, 3]);
    expect(selectedPages({ from: 5, to: 9 }, 4)).toEqual([]);
  });

  it("skips output page 1 only when asked", () => {
    expect(selectedPages("all", 3, true)).toEqual([1, 2]);
    expect(selectedPages({ from: 1, to: 2 }, 3, true)).toEqual([1]);
  });
});

describe("fillTokens", () => {
  const values = { page: 2, pages: 5, date: "2026-12-22", title: "Contract" };

  it("replaces the four tokens and leaves other braces alone", () => {
    expect(fillTokens("{page}/{pages} {date} {title} {other}", values)).toBe(
      "2/5 2026-12-22 Contract {other}",
    );
  });

  it("does not expand tokens that appear in a replacement", () => {
    expect(fillTokens("{title} {page}", { ...values, title: "{page}" })).toBe("{page} 2");
  });
});

describe("todayIso and resolveTitle", () => {
  it("formats the UTC date the API sends", () => {
    expect(todayIso(new Date("2026-12-22T23:59:00Z"))).toBe("2026-12-22");
  });

  it("prefers the metadata op over the file's title", () => {
    const meta = { title: "New", author: "", subject: "", keywords: "" };
    expect(resolveTitle({ metadata: meta }, "Old")).toBe("New");
    expect(resolveTitle({ metadata: null }, "Old")).toBe("Old");
  });
});

describe("batesLabel", () => {
  it("zero pads and counts selected pages from start", () => {
    const spec = { prefix: "ABC", suffix: "-x", start: 7, digits: 6 };
    expect(batesLabel(spec, 0)).toBe("ABC000007-x");
    expect(batesLabel(spec, 2)).toBe("ABC000009-x");
  });

  it("does not truncate a number wider than the digits", () => {
    expect(batesLabel({ prefix: "", suffix: "", start: 12345, digits: 3 }, 0)).toBe("12345");
  });
});

describe("headerFooterItems", () => {
  it("places the bands from the displayed page edges and drops empty cells", () => {
    const items = headerFooterItems(
      headerFooter,
      { width: 600, height: 800 },
      { page: 3, pages: 9, date: "2026-12-22", title: "T" },
    );
    expect(items.map((i) => [i.key, i.text])).toEqual([
      ["header-center", "T"],
      ["footer-left", "2026-12-22"],
      ["footer-right", "Page 3 of 9"],
    ]);
    const header = items[0];
    expect([header.x, header.y, header.width]).toEqual([24, 24, 552]);
    // line = 10 * 1.2 * 1.5 = 18; footer top = 800 - 24 - 18
    expect(items[1].y).toBe(758);
    expect(items[2].align).toBe("right");
  });

  it("keeps a swapped (rotated) frame upright: sizes come from the displayed frame", () => {
    const items = headerFooterItems(
      { ...headerFooter, header: { left: "H", center: "", right: "" } },
      { width: 800, height: 600 },
      { page: 1, pages: 1, date: "", title: "" },
    );
    expect(items[0].width).toBe(752);
    expect(items.at(-1)?.y).toBe(558);
  });
});

describe("batesItem", () => {
  const spec = {
    prefix: "",
    suffix: "",
    start: 1,
    digits: 6,
    position: "top-right" as const,
    font,
    size: 12,
    color: "#000000",
    margin: 20,
    pages: "all" as const,
  };

  it("anchors to the chosen corner", () => {
    const top = batesItem(spec, { width: 500, height: 700 }, "X");
    expect([top.align, top.y, top.x, top.width]).toEqual(["right", 20, 20, 460]);
    const bottom = batesItem(
      { ...spec, position: "bottom-left" },
      { width: 500, height: 700 },
      "X",
    );
    // line = 12 * 1.2 * 1.5 = 21.6
    expect(bottom.align).toBe("left");
    expect(bottom.y).toBeCloseTo(700 - 20 - 21.6);
  });
});

describe("turnedSize", () => {
  it("returns the bounding box of the turned box", () => {
    const quarter = turnedSize(100, 40, 90);
    expect(quarter.width).toBeCloseTo(40);
    expect(quarter.height).toBeCloseTo(100);
    const diagonal = turnedSize(100, 100, 45);
    expect(diagonal.width).toBeCloseTo(141.42, 1);
  });
});

describe("watermark sizes", () => {
  it("pads the longest line and counts lines", () => {
    const size = watermarkTextSize("ab\nabcd", 10, (line) => line.length * 5);
    expect(size).toEqual({ width: 40, height: 2 * 10 * 1.2 + 6 });
  });

  it("fits an image to 60 percent of the page, or a quarter of the short side when tiled", () => {
    const view = { width: 600, height: 800 };
    expect(watermarkImageSize({ width: 300, height: 100 }, view, "center")).toEqual({
      width: 360,
      height: 120,
    });
    const tile = watermarkImageSize({ width: 300, height: 100 }, view, "tile");
    expect(tile.width).toBeCloseTo(150);
    expect(tile.height).toBeCloseTo(50);
  });
});

describe("tileOrigins", () => {
  it("matches the server grid", () => {
    const origins = tileOrigins({ width: 612, height: 792 }, { width: 100, height: 50 }, 24);
    expect(origins).toHaveLength(72);
    expect(origins.slice(0, 3)).toEqual([
      { x: -116, y: -73 },
      { x: 8, y: -73 },
      { x: 132, y: -73 },
    ]);
  });

  it("widens the spacing instead of exceeding the tile cap", () => {
    const origins = tileOrigins({ width: 612, height: 792 }, { width: 20, height: 10 }, 4);
    expect(origins).toHaveLength(420);
    expect(origins[0].x).toBeCloseTo(-36.41, 1);
    expect(origins[0].y).toBeCloseTo(-24.51, 1);
  });
});

describe("watermarkPlacements", () => {
  const spec = { kind: "text" as const, size: 10, rotation: 0 };

  it("centers a single instance", () => {
    expect(
      watermarkPlacements(
        { ...spec, position: "center" },
        { width: 600, height: 800 },
        { width: 100, height: 20 },
      ),
    ).toEqual([{ cx: 300, cy: 400 }]);
  });

  it("returns instance centers for a tiled grid, one cell center per origin", () => {
    const places = watermarkPlacements(
      { ...spec, position: "tile" },
      { width: 612, height: 792 },
      { width: 100, height: 50 },
    );
    // text gap = max(size * 2, 24) = 24, so the cell grid is the one above
    expect(places).toHaveLength(72);
    expect(places[0]).toEqual({ cx: -116 + 50, cy: -73 + 25 });
  });
});

describe("parsePageRange", () => {
  it("accepts a range inside the document", () => {
    expect(parsePageRange("2", "4", 5)).toEqual({ from: 2, to: 4 });
  });

  it("rejects empty, reversed and out-of-range input", () => {
    expect(parsePageRange("", "4", 5)).toBeNull();
    expect(parsePageRange("4", "2", 5)).toBeNull();
    expect(parsePageRange("0", "2", 5)).toBeNull();
    expect(parsePageRange("1", "6", 5)).toBeNull();
  });
});

describe("marksFrame", () => {
  const apply = (m: number[], x: number, y: number) => ({
    x: m[0] * x + m[2] * y + m[4],
    y: m[1] * x + m[3] * y + m[5],
  });
  const crop = { x0: 100, y0: 150, x1: 500, y1: 650 };

  it("lays out in the crop box, not the whole page", () => {
    const { size, toU } = marksFrame(crop, 0);
    expect(size).toEqual({ width: 400, height: 500 });
    expect(apply(toU, 24, 24)).toEqual({ x: 124, y: 174 });
  });

  it("turns the frame with the page's own rotation", () => {
    const r90 = marksFrame(crop, 90);
    expect(r90.size).toEqual({ width: 500, height: 400 });
    // Displayed top-left of a page turned 90 degrees clockwise is the unrotated bottom-left.
    expect(apply(r90.toU, 0, 0)).toEqual({ x: 100, y: 650 });
    expect(apply(r90.toU, 500, 0)).toEqual({ x: 100, y: 150 });
    const r180 = marksFrame(crop, 180);
    expect(apply(r180.toU, 0, 0)).toEqual({ x: 500, y: 650 });
    const r270 = marksFrame(crop, -90);
    expect(r270.size).toEqual({ width: 500, height: 400 });
    expect(apply(r270.toU, 0, 0)).toEqual({ x: 500, y: 150 });
  });
});
