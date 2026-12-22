import { describe, expect, it } from "vitest";
import {
  assemblePageText,
  diffKeys,
  diffText,
  MAX_LCS_CELLS,
  tokenize,
} from "@/lib/pdf-editor/compare";
import {
  DIFF_SCALE,
  DIFF_THRESHOLD,
  diffPixels,
  diffScale,
  MAX_DIFF_PIXELS,
} from "@/lib/pdf-editor/pixel-diff";

function run(str: string, x: number, y = 700, width = str.length * 6, size = 12) {
  return { str, transform: [size, 0, 0, size, x, y] as const, width };
}

describe("tokenize", () => {
  it("splits on whitespace and keeps punctuation with the word", () => {
    expect(tokenize("Hello,  world.\nBye").map((t) => t.text)).toEqual(["Hello,", "world.", "Bye"]);
  });

  it("reports character offsets into the source", () => {
    const tokens = tokenize("ab  cd");
    expect(tokens).toEqual([
      { text: "ab", start: 0, end: 2 },
      { text: "cd", start: 4, end: 6 },
    ]);
  });

  it("makes each CJK, kana and Hangul character its own token", () => {
    expect(tokenize("今日は晴れ").map((t) => t.text)).toEqual(["今", "日", "は", "晴", "れ"]);
    expect(tokenize("안녕 abc").map((t) => t.text)).toEqual(["안", "녕", "abc"]);
  });

  it("splits a Latin word from adjacent CJK", () => {
    expect(tokenize("PDF文書").map((t) => t.text)).toEqual(["PDF", "文", "書"]);
  });
});

describe("assemblePageText", () => {
  it("adds a space between runs that do not touch, none between runs that do", () => {
    const { text, spans } = assemblePageText([
      run("Hel", 10, 700, 18),
      run("lo", 28, 700, 12),
      run("world", 60, 700, 30),
    ]);
    expect(text).toBe("Hello world");
    expect(spans).toEqual([
      { run: 0, start: 0, end: 3 },
      { run: 1, start: 3, end: 5 },
      { run: 2, start: 6, end: 11 },
    ]);
  });

  it("separates runs on different lines and skips empty runs", () => {
    const { text } = assemblePageText([run("one", 10, 700), run("", 40, 700), run("two", 10, 680)]);
    expect(text).toBe("one two");
  });
});

describe("diffKeys", () => {
  it("returns nothing for equal lists", () => {
    expect(diffKeys(["a", "b"], ["a", "b"])).toEqual([]);
  });

  it("finds a replaced word", () => {
    expect(diffKeys(["a", "x", "b"], ["a", "y", "b"])).toEqual([
      { aStart: 1, aEnd: 2, bStart: 1, bEnd: 2 },
    ]);
  });

  it("finds insertions and deletions in separate places", () => {
    const a = ["the", "quick", "brown", "fox", "jumps"];
    const b = ["the", "brown", "fox", "really", "jumps"];
    expect(diffKeys(a, b)).toEqual([
      { aStart: 1, aEnd: 2, bStart: 1, bEnd: 1 },
      { aStart: 4, aEnd: 4, bStart: 3, bEnd: 4 },
    ]);
  });

  it("handles an empty side", () => {
    expect(diffKeys([], ["a"])).toEqual([{ aStart: 0, aEnd: 0, bStart: 0, bEnd: 1 }]);
    expect(diffKeys(["a"], [])).toEqual([{ aStart: 0, aEnd: 1, bStart: 0, bEnd: 0 }]);
  });

  it("reports one replacement when the table would be too large", () => {
    const side = Math.ceil(Math.sqrt(MAX_LCS_CELLS)) + 1;
    const a = Array.from({ length: side }, (_, i) => `a${i}`);
    const b = Array.from({ length: side }, (_, i) => `b${i}`);
    expect(diffKeys(a, b)).toEqual([{ aStart: 0, aEnd: side, bStart: 0, bEnd: side }]);
  });
});

describe("diffText", () => {
  it("describes a replaced word with its context and place", () => {
    const hunks = diffText("The quick brown fox jumps", "The slow brown fox jumps");
    expect(hunks).toHaveLength(1);
    const [hunk] = hunks;
    expect(hunk.kind).toBe("replace");
    expect(hunk.deleted).toBe("quick");
    expect(hunk.inserted).toBe("slow");
    expect(hunk.a).toEqual({ start: 4, end: 9 });
    expect(hunk.b).toEqual({ start: 4, end: 8 });
    expect(hunk.before).toBe("The");
    expect(hunk.after).toBe("brown fox jumps");
  });

  it("anchors an insertion to the word after it in the other page", () => {
    const [hunk] = diffText("a b c", "a b X c");
    expect(hunk.kind).toBe("insert");
    expect(hunk.a).toBeNull();
    expect(hunk.inserted).toBe("X");
    expect(hunk.aAnchor).toEqual({ start: 4, end: 5 });
    expect(hunk.bAnchor).toBeNull();
  });

  it("anchors a deletion at the end to the last word of the other page", () => {
    const [hunk] = diffText("a b c", "a b");
    expect(hunk.kind).toBe("delete");
    expect(hunk.deleted).toBe("c");
    expect(hunk.bAnchor).toEqual({ start: 2, end: 3 });
  });

  it("compares CJK text by character", () => {
    const [hunk] = diffText("今日は晴れです", "今日は雨です");
    expect(hunk.deleted).toBe("晴れ");
    expect(hunk.inserted).toBe("雨");
    expect(hunk.kind).toBe("replace");
  });

  it("treats compatibility forms as equal", () => {
    expect(diffText("ﬁne print", "fine print")).toEqual([]);
  });

  it("returns nothing for identical text", () => {
    expect(diffText("same words here", "same   words here")).toEqual([]);
  });
});

describe("diffPixels", () => {
  const px = (r: number, g: number, b: number, a = 255) => [r, g, b, a];
  const raster = (...pixels: number[][]) => new Uint8ClampedArray(pixels.flat());

  it("marks only the pixels that moved past the threshold", () => {
    const a = raster(px(255, 255, 255), px(0, 0, 0), px(100, 100, 100));
    const b = raster(px(255, 255, 255), px(255, 255, 255), px(100 + DIFF_THRESHOLD, 100, 100));
    const { overlay, changed } = diffPixels(a, b);
    expect(changed).toBe(1);
    expect([...overlay.slice(0, 4)]).toEqual([0, 0, 0, 0]);
    expect(overlay[4]).toBeGreaterThan(150);
    expect(overlay[7]).toBeGreaterThan(0);
    expect(overlay[11]).toBe(0);
  });

  it("counts a change in any single channel", () => {
    const { changed } = diffPixels(raster(px(10, 10, 10)), raster(px(10, 10, 200)));
    expect(changed).toBe(1);
  });

  it("ignores differences at or under a custom threshold", () => {
    const { changed } = diffPixels(raster(px(0, 0, 0)), raster(px(30, 30, 30)), 30);
    expect(changed).toBe(0);
  });

  it("rejects rasters of different sizes", () => {
    expect(() => diffPixels(raster(px(0, 0, 0)), raster(px(0, 0, 0), px(0, 0, 0)))).toThrow(
      RangeError,
    );
  });
});

describe("diffScale", () => {
  it("keeps 96 dpi for ordinary pages", () => {
    expect(diffScale([{ width: 612, height: 792 }])).toBe(DIFF_SCALE);
  });

  it("caps a large sheet's raster by pixel count, sized by the larger page of the pair", () => {
    // ISO A0 (2384 x 3370 pt) would be about 14 MP at 96 dpi.
    const scale = diffScale([
      { width: 2384, height: 1000 },
      { width: 800, height: 3370 },
    ]);
    expect(scale).toBeLessThan(DIFF_SCALE);
    const pixels = Math.floor(2384 * scale) * Math.floor(3370 * scale);
    expect(pixels).toBeLessThanOrEqual(MAX_DIFF_PIXELS);
    expect(pixels).toBeGreaterThan(MAX_DIFF_PIXELS * 0.99);
  });
});
