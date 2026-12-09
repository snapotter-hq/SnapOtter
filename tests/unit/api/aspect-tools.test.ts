import { describe, expect, it } from "vitest";
import {
  aspectFillFilter,
  canvasFor,
  coverCanvasFor,
} from "../../../apps/api/src/lib/media-tool.js";

describe("canvasFor (pad canvas)", () => {
  it("wide source into tall ratio (landscape into 9:16)", () => {
    // 1920x1080 into 9:16
    const { cw, ch } = canvasFor(1920, 1080, 9, 16);
    // Source is wider than 9:16, so height expands: ch = round(1920*16/9) = 3414 (even: 3414)
    // cw stays 1920 (even)
    expect(cw % 2).toBe(0);
    expect(ch % 2).toBe(0);
    expect(cw).toBe(1920);
    expect(ch).toBe(Math.round((1920 * 16) / 9) + (Math.round((1920 * 16) / 9) % 2));
  });

  it("tall source into wide ratio (portrait into 16:9)", () => {
    // 1080x1920 into 16:9
    const { cw, ch } = canvasFor(1080, 1920, 16, 9);
    // Source is taller than 16:9, so width expands: cw = round(1920*16/9) = 3414 (even: 3414)
    // ch stays 1920 (even)
    expect(cw % 2).toBe(0);
    expect(ch % 2).toBe(0);
    expect(ch).toBe(1920);
    expect(cw).toBe(Math.round((1920 * 16) / 9) + (Math.round((1920 * 16) / 9) % 2));
  });

  it("already matching ratio returns same-ish dims (both even)", () => {
    const { cw, ch } = canvasFor(1920, 1080, 16, 9);
    expect(cw % 2).toBe(0);
    expect(ch % 2).toBe(0);
    expect(cw).toBe(1920);
    expect(ch).toBe(1080);
  });

  it("odd-dim source gets even output", () => {
    const { cw, ch } = canvasFor(101, 101, 1, 1);
    expect(cw % 2).toBe(0);
    expect(ch % 2).toBe(0);
    // 101 is odd, so cw should be 102
    expect(cw).toBe(102);
    expect(ch).toBe(102);
  });

  it("small source into 4:3", () => {
    const { cw, ch } = canvasFor(64, 48, 4, 3);
    expect(cw % 2).toBe(0);
    expect(ch % 2).toBe(0);
    expect(cw).toBe(64);
    expect(ch).toBe(48);
  });

  it("covers the 4:5 Instagram feed ratio", () => {
    // 64x64 square into 4:5 expands height to 80
    expect(canvasFor(64, 64, 4, 5)).toEqual({ cw: 64, ch: 80 });
  });
});

describe("coverCanvasFor (crop-to-fill canvas)", () => {
  it("keeps a landscape frame at full height and crops the sides to 9:16", () => {
    // 1920x1080 into 9:16: height stays, width becomes 608
    expect(coverCanvasFor(1920, 1080, 9, 16)).toEqual({ cw: 608, ch: 1080 });
  });

  it("keeps a portrait frame at full width and crops to 16:9", () => {
    // 1080x1920 into 16:9: width stays, height becomes 608
    expect(coverCanvasFor(1080, 1920, 16, 9)).toEqual({ cw: 1080, ch: 608 });
  });

  it("returns the source size when it already matches the ratio", () => {
    expect(coverCanvasFor(1920, 1080, 16, 9)).toEqual({ cw: 1920, ch: 1080 });
  });

  it("rounds the cropped side to an even number", () => {
    // 64x64 into 4:5: 64*4/5 = 51.2, rounds to 51, then up to 52
    expect(coverCanvasFor(64, 64, 4, 5)).toEqual({ cw: 52, ch: 64 });
  });
});

describe("aspectFillFilter", () => {
  it("pads with the requested colour", () => {
    const { filter, complex } = aspectFillFilter(64, 114, "pad", "#ff0000", 20);
    expect(complex).toBe(false);
    expect(filter).toBe("pad=64:114:(ow-iw)/2:(oh-ih)/2:color=0xff0000");
  });

  it("crops to fill by scaling up then centre-cropping", () => {
    const { filter, complex } = aspectFillFilter(36, 64, "crop", "#000000", 20);
    expect(complex).toBe(false);
    expect(filter).toBe("scale=36:64:force_original_aspect_ratio=increase,crop=36:64");
  });

  it("blurs a cover copy behind the untouched frame", () => {
    const { filter, complex } = aspectFillFilter(64, 114, "blur", "#000000", 30);
    expect(complex).toBe(true);
    expect(filter).toContain("[0:v]split[bg][fg]");
    expect(filter).toContain(
      "scale=64:114:force_original_aspect_ratio=increase,crop=64:114,gblur=sigma=30",
    );
    expect(filter).toContain("overlay=(W-w)/2:(H-h)/2[v]");
  });
});
