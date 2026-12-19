/**
 * The pure pieces of Product Photo Finish (#1195) on synthetic buffers: the
 * subject box scan, the luminance measurement, the exposure and black-backdrop
 * rules, and the lookup table that applies them.
 */

import sharp from "sharp";
import { describe, expect, it } from "vitest";
import {
  alphaBoundingBox,
  applyLut,
  buildLut,
  chooseFinish,
  finishPixels,
  lumaOfRaw,
  measureLuminance,
  withAlpha,
} from "../../../apps/api/src/lib/product-photo.js";

function alphaPlane(width: number, height: number, fill: (x: number, y: number) => number) {
  const plane = new Uint8Array(width * height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) plane[y * width + x] = fill(x, y);
  return plane;
}

describe("alphaBoundingBox", () => {
  it("finds a subject at a known place", () => {
    const alpha = alphaPlane(100, 80, (x, y) => (x >= 30 && x < 70 && y >= 10 && y < 50 ? 255 : 0));
    expect(alphaBoundingBox(alpha, 100, 80)).toEqual({ left: 30, top: 10, width: 40, height: 40 });
  });

  it("ignores a soft edge below the threshold and keeps one at it", () => {
    // A halo of alpha 39 around the subject is shadow; 40 is subject.
    const halo = alphaPlane(100, 80, (x, y) => {
      if (x >= 30 && x < 70 && y >= 10 && y < 50) return 255;
      return x >= 20 && x < 80 && y >= 5 && y < 60 ? 39 : 0;
    });
    expect(alphaBoundingBox(halo, 100, 80)).toEqual({ left: 30, top: 10, width: 40, height: 40 });

    const edge = alphaPlane(100, 80, (x, y) => (x >= 20 && x < 80 && y >= 5 && y < 60 ? 40 : 0));
    expect(alphaBoundingBox(edge, 100, 80)).toEqual({ left: 20, top: 5, width: 60, height: 55 });
  });

  it("reaches the last row and column", () => {
    const alpha = alphaPlane(10, 10, (x, y) => (x === 9 && y === 9 ? 255 : 0));
    expect(alphaBoundingBox(alpha, 10, 10)).toEqual({ left: 9, top: 9, width: 1, height: 1 });
  });

  it("returns null when nothing reaches the threshold", () => {
    expect(
      alphaBoundingBox(
        alphaPlane(10, 10, () => 39),
        10,
        10,
      ),
    ).toBeNull();
  });
});

describe("lumaOfRaw", () => {
  function grey(width: number, height: number, fill: (x: number, y: number) => number) {
    const data = new Uint8Array(width * height * 3);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++)
        data.fill(fill(x, y), (y * width + x) * 3, (y * width + x) * 3 + 3);
    }
    return data;
  }

  it("takes the border median from the outer ring and the centre mean from the middle half", () => {
    // 40 x 40: 230 backdrop, 100 in the middle half (x and y 10..29).
    const data = grey(40, 40, (x, y) => (x >= 10 && x < 30 && y >= 10 && y < 30 ? 100 : 230));
    const lum = lumaOfRaw(data, 40, 40, 3);
    expect(lum.border).toBeCloseTo(230, 0);
    expect(lum.centre).toBeCloseTo(100, 0);
  });

  it("is not thrown by a few bright pixels on the border", () => {
    const data = grey(40, 40, (x, y) => (y === 0 && x < 4 ? 255 : 100));
    expect(lumaOfRaw(data, 40, 40, 3).border).toBeCloseTo(100, 0);
  });
});

describe("measureLuminance", () => {
  it("measures a dark subject on a bright sweep", async () => {
    const subject = await sharp({
      create: { width: 600, height: 400, channels: 3, background: "#646464" },
    })
      .png()
      .toBuffer();
    const image = await sharp({
      create: { width: 1200, height: 800, channels: 3, background: "#e6e6e6" },
    })
      .composite([{ input: subject, left: 300, top: 200 }])
      .png()
      .toBuffer();
    const lum = await measureLuminance(image);
    expect(lum.border).toBeCloseTo(230, 0);
    expect(lum.centre).toBeLessThan(105);
    expect(lum.centre).toBeGreaterThan(98);
  });
});

describe("chooseFinish", () => {
  it("lifts a dark subject on a bright backdrop with g = 0.62 + 0.0011 * centre", () => {
    const finish = chooseFinish({ border: 230, centre: 111 }, 1);
    expect(finish.kind).toBe("lift");
    if (finish.kind === "lift") expect(finish.gamma).toBeCloseTo(0.62 + 0.0011 * 111, 6);
  });

  it("lifts a dark subject more than a bright one", () => {
    const dark = chooseFinish({ border: 240, centre: 97 }, 1);
    const bright = chooseFinish({ border: 238, centre: 200 }, 1);
    if (dark.kind !== "lift" || bright.kind !== "lift") throw new Error("expected lifts");
    expect(dark.gamma).toBeLessThan(bright.gamma);
  });

  it("clamps the gamma to 0.66 and 0.88", () => {
    const veryDark = chooseFinish({ border: 240, centre: 0 }, 1);
    const veryBright = chooseFinish({ border: 240, centre: 255 }, 1);
    if (veryDark.kind !== "lift" || veryBright.kind !== "lift") throw new Error("expected lifts");
    expect(veryDark.gamma).toBeCloseTo(0.66, 6);
    expect(veryBright.gamma).toBeCloseTo(0.88, 6);
  });

  it("scales the lift, not the gamma, by the strength", () => {
    const base = chooseFinish({ border: 230, centre: 111 }, 1);
    const none = chooseFinish({ border: 230, centre: 111 }, 0);
    const double = chooseFinish({ border: 230, centre: 111 }, 2);
    if (base.kind !== "lift" || none.kind !== "lift" || double.kind !== "lift") {
      throw new Error("expected lifts");
    }
    expect(none.gamma).toBe(1);
    expect(1 - double.gamma).toBeCloseTo(2 * (1 - base.gamma), 6);
  });

  it("never lifts a black backdrop, whatever the strength", () => {
    for (const strength of [0, 1, 2]) {
      expect(chooseFinish({ border: 14, centre: 32 }, strength).kind).toBe("black-point");
    }
  });

  it("treats 59 as black and 60 as a normal backdrop", () => {
    expect(chooseFinish({ border: 59, centre: 100 }, 1).kind).toBe("black-point");
    expect(chooseFinish({ border: 60, centre: 100 }, 1).kind).toBe("lift");
  });

  it("pulls the black point a quarter of the way, capped at the prototype's 20", () => {
    const pull = (border: number) => {
      const finish = chooseFinish({ border, centre: 40 }, 1);
      if (finish.kind !== "black-point") throw new Error("expected black point");
      return finish.blackPoint;
    };
    expect(pull(0)).toBe(0);
    expect(pull(14)).toBe(4);
    expect(pull(59)).toBe(15);
  });
});

describe("buildLut and applyLut", () => {
  it("fixes black and white for a lift and brightens the midtones", () => {
    const lut = buildLut({ kind: "lift", gamma: 0.742 });
    expect(lut[0]).toBe(0);
    expect(lut[255]).toBe(255);
    // 111 -> about 138, where the hand edit landed (139).
    expect(lut[111]).toBeGreaterThanOrEqual(137);
    expect(lut[111]).toBeLessThanOrEqual(140);
  });

  it("is the identity at gamma 1", () => {
    const lut = buildLut({ kind: "lift", gamma: 1 });
    for (let v = 0; v < 256; v++) expect(lut[v]).toBe(v);
  });

  it("keeps a little grey on a black backdrop where the prototype's pull to 20 crushed it", () => {
    // Glassware on black: 14 border, 32 centre; the hand edit kept 15 and 34.
    const gentle = buildLut(chooseFinish({ border: 14, centre: 32 }, 1));
    const prototype = buildLut({ kind: "black-point", blackPoint: 20 });
    expect(prototype[14]).toBe(0);
    expect(prototype[32]).toBeLessThanOrEqual(20);
    expect(gentle[14]).toBeGreaterThanOrEqual(9);
    expect(gentle[14]).toBeLessThan(14);
    expect(gentle[32]).toBeGreaterThanOrEqual(27);
    expect(gentle[255]).toBe(255);
  });

  it("maps colour channels and leaves alpha alone", () => {
    const data = Uint8Array.from([10, 20, 30, 77, 40, 50, 60, 200]);
    const lut = new Uint8Array(256).map((_, v) => 255 - v);
    applyLut(data, 4, lut);
    expect([...data]).toEqual([245, 235, 225, 77, 215, 205, 195, 200]);
  });
});

describe("finishPixels", () => {
  async function pixelAt(png: Buffer, x: number, y: number) {
    const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
    const i = (y * info.width + x) * info.channels;
    return [...data.subarray(i, i + info.channels)];
  }

  it("lifts the pixels and keeps the size and the alpha channel", async () => {
    const image = await sharp({
      create: {
        width: 20,
        height: 10,
        channels: 4,
        background: { r: 111, g: 111, b: 111, alpha: 0.5 },
      },
    })
      .png()
      .toBuffer();
    const out = await finishPixels(image, { kind: "lift", gamma: 0.742 });
    const meta = await sharp(out).metadata();
    expect([meta.width, meta.height, meta.channels]).toEqual([20, 10, 4]);
    const [r, g, b, a] = await pixelAt(out, 5, 5);
    expect(r).toBeGreaterThan(130);
    expect(g).toBe(r);
    expect(b).toBe(r);
    expect(a).toBe(128);
  });

  it("does not add an alpha channel to an opaque image", async () => {
    const image = await sharp({
      create: { width: 8, height: 8, channels: 3, background: "#606060" },
    })
      .png()
      .toBuffer();
    const out = await finishPixels(image, { kind: "lift", gamma: 0.742 });
    expect((await sharp(out).metadata()).channels).toBe(3);
  });

  it("brightens a dark subject and leaves a black backdrop black-ish", async () => {
    const darkSubject = await sharp({
      create: { width: 8, height: 8, channels: 3, background: "#606060" },
    })
      .png()
      .toBuffer();
    const lifted = await finishPixels(darkSubject, chooseFinish({ border: 240, centre: 96 }, 1));
    expect((await pixelAt(lifted, 0, 0))[0]).toBeGreaterThan(0x60 + 15);

    const blackBackdrop = await sharp({
      create: { width: 8, height: 8, channels: 3, background: "#0e0e0e" },
    })
      .png()
      .toBuffer();
    const kept = await finishPixels(blackBackdrop, chooseFinish({ border: 14, centre: 32 }, 1));
    const [v] = await pixelAt(kept, 0, 0);
    expect(v).toBeLessThanOrEqual(14);
    expect(v).toBeGreaterThanOrEqual(9);
  });
});

describe("finishPixels at 16 bits", () => {
  async function sixteenBit(value: number) {
    const pixels = new Uint16Array(8 * 8 * 3).fill(value);
    return sharp(pixels, { raw: { width: 8, height: 8, channels: 3 } })
      .toColourspace("rgb16")
      .png()
      .toBuffer();
  }

  it("keeps a 16-bit source 16-bit instead of squeezing it to 8", async () => {
    const out = await finishPixels(await sixteenBit(20000), { kind: "lift", gamma: 0.742 });
    expect((await sharp(out).metadata()).depth).toBe("ushort");
  });

  it("maps the full 16-bit range through the same curve", async () => {
    const out = await finishPixels(await sixteenBit(20000), { kind: "lift", gamma: 0.742 });
    const { data } = await sharp(out)
      .toColourspace("rgb16")
      .raw({ depth: "ushort" })
      .toBuffer({ resolveWithObject: true });
    const expected = Math.round(65535 * (20000 / 65535) ** 0.742);
    expect(Math.abs(data.readUInt16LE(0) - expected)).toBeLessThanOrEqual(1);
    // An 8-bit round trip could only land on a multiple of 257.
    expect(data.readUInt16LE(0) % 257).not.toBe(0);
  });
});

describe("withAlpha", () => {
  it("keeps the image's colour and takes only the alpha plane", async () => {
    const image = await sharp({
      create: { width: 4, height: 2, channels: 3, background: "#336699" },
    })
      .png()
      .toBuffer();
    const alpha = Buffer.from([0, 10, 20, 30, 255, 200, 100, 50]);
    const out = await withAlpha(image, alpha);
    const { data, info } = await sharp(out).raw().toBuffer({ resolveWithObject: true });
    expect(info.channels).toBe(4);
    expect([...data.subarray(0, 4)]).toEqual([0x33, 0x66, 0x99, 0]);
    expect([...data.subarray(16, 20)]).toEqual([0x33, 0x66, 0x99, 255]);
    expect(data[4 * 7 + 3]).toBe(50);
  });
});
