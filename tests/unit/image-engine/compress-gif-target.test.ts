import { createRequire } from "node:module";
import path from "node:path";
import { ToolInputError } from "@snapotter/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Target-size compression on GIF (#1183). Sharp's GIF encoder has no quality
 * setting, so the quality binary search re-encoded the same bytes up to seven
 * times per size step: 64 full animated encodes to give up on a 30-frame GIF.
 * GIF now gets one encode per size step, with the same results.
 */

// Counts toBuffer() calls made through the engine's own `import sharp`. The
// test's `require("sharp")` below resolves image-engine's own install, a
// different copy from the one the engine imports, so its calls don't count.
// `animated` counts only encodes opened with { animated: true }, so a
// single-frame WebP search probe doesn't look like a full animated encode.
const encodes = vi.hoisted(() => ({ n: 0, animated: 0 }));
vi.mock("sharp", async (importOriginal) => {
  type Instance = { toBuffer: (...args: unknown[]) => unknown };
  const real = ((await importOriginal()) as { default: (...args: unknown[]) => Instance }).default;
  const counted = (...args: unknown[]) => {
    const instance = real(...args);
    const isAnimated = (args[1] as { animated?: boolean } | undefined)?.animated === true;
    const toBuffer = instance.toBuffer.bind(instance);
    instance.toBuffer = (...a: unknown[]) => {
      encodes.n++;
      if (isAnimated) encodes.animated++;
      return toBuffer(...a);
    };
    return instance;
  };
  Object.assign(counted, real);
  return { default: counted };
});

// sharp is only installed in the image-engine package, so resolve it from there
const require = createRequire(
  path.resolve(__dirname, "../../../packages/image-engine/src/index.ts"),
);
const sharp = require("sharp") as typeof import("sharp").default;

import { compressDetailed } from "@snapotter/image-engine";

/** Noise frames barely compress, so a small target forces the downscale path. */
async function noisyGif(size: number, frames: number): Promise<Buffer> {
  let seed = 1234567;
  const pages = await Promise.all(
    Array.from({ length: frames }, () => {
      const raw = Buffer.alloc(size * size * 3);
      for (let i = 0; i < raw.length; i++) {
        seed = (seed * 1103515245 + 12345) & 0x7fffffff;
        raw[i] = seed & 0xff;
      }
      return sharp(raw, { raw: { width: size, height: size, channels: 3 } })
        .png()
        .toBuffer();
    }),
  );
  if (pages.length === 1) return sharp(pages[0]).gif().toBuffer();
  return sharp(pages, { join: { animated: true } })
    .gif({ delay: pages.map(() => 100), loop: 0 })
    .toBuffer();
}

/** The most aggressive GIF palette settings, used to find a real size floor. */
async function aggressiveGif(gif: Buffer): Promise<Buffer> {
  return sharp(gif, { animated: true })
    .gif({
      reuse: false,
      colours: 2,
      dither: 0,
      interFrameMaxError: 32,
      interPaletteMaxError: 128,
    })
    .toBuffer();
}

beforeEach(() => {
  encodes.n = 0;
  encodes.animated = 0;
});

describe("GIF target-size compression (#1183)", () => {
  it("rests on Sharp's GIF encoder ignoring quality", async () => {
    // If Sharp ever grows a GIF quality knob, this fails and the search should come back.
    const gif = await noisyGif(24, 3);
    const low = await sharp(gif, { animated: true }).toFormat("gif", { quality: 1 }).toBuffer();
    const high = await sharp(gif, { animated: true }).toFormat("gif", { quality: 100 }).toBuffer();
    expect(low.equals(high)).toBe(true);
  });

  it("probes the palette floor once per size step instead of searching quality", async () => {
    const gif = await noisyGif(64, 3);

    await expect(
      compressDetailed(sharp(gif, { animated: true }), {
        targetSizeBytes: 64,
        format: "gif",
        animated: true,
      }),
    ).rejects.toBeInstanceOf(ToolInputError);

    // Richest and most aggressive presets at full size, then the most
    // aggressive preset at each of the 8 downscale steps. A reachable step
    // costs a few more encodes to pick the richest palette that fits.
    expect(encodes.n).toBeGreaterThan(0);
    expect(encodes.n).toBeLessThanOrEqual(10);
  });

  it("applies to a still GIF too", async () => {
    const still = await noisyGif(64, 1);

    await expect(
      compressDetailed(sharp(still), { targetSizeBytes: 64, format: "gif" }),
    ).rejects.toBeInstanceOf(ToolInputError);

    expect(encodes.n).toBeGreaterThan(0);
    expect(encodes.n).toBeLessThanOrEqual(10);
  });

  it("still reports no resize when the full-size GIF already fits", async () => {
    const gif = await noisyGif(32, 3);

    const result = await compressDetailed(sharp(gif, { animated: true }), {
      targetSizeBytes: gif.length * 2,
      format: "gif",
      animated: true,
    });

    expect(result.resizedTo).toBeUndefined();
    expect(result.buffer).toBeInstanceOf(Buffer);
    expect(encodes.n).toBe(1);
    const out = result.buffer as Buffer;
    expect(out.length).toBeLessThanOrEqual(gif.length * 2);
    expect((await sharp(out).metadata()).pages).toBe(3);
  });

  it("uses GIF's palette levers at full size instead of scaling down (#1380)", async () => {
    const gif = await noisyGif(64, 3);
    const fullSize = await sharp(gif, { animated: true }).gif({ reuse: false }).toBuffer();
    const paletteFloor = await aggressiveGif(gif);
    expect(paletteFloor.length).toBeLessThan(fullSize.length);

    // Reachable with a reduced palette, not with the richest one, so the old
    // code had no choice but to shrink the image.
    const target = Math.floor((fullSize.length + paletteFloor.length) / 2);

    const result = await compressDetailed(sharp(gif, { animated: true }), {
      targetSizeBytes: target,
      format: "gif",
      animated: true,
    });

    expect(result.resizedTo).toBeUndefined();
    const out = result.buffer as Buffer;
    expect(out.length).toBeLessThanOrEqual(target);
    expect(out.length).toBeLessThan(fullSize.length);
    // The lazy pipeline must produce the bytes the search measured, not the
    // richest preset it started from.
    expect((await result.image.toBuffer()).equals(out)).toBe(true);
    const meta = await sharp(out, { animated: true }).metadata();
    expect(meta.pages).toBe(3);
    expect(meta.width).toBe(64);
  });

  it("still downscales a GIF when even the palette floor can't reach the target", async () => {
    const gif = await noisyGif(64, 3);
    const target = Math.floor((await aggressiveGif(gif)).length / 4);

    const result = await compressDetailed(sharp(gif, { animated: true }), {
      targetSizeBytes: target,
      format: "gif",
      animated: true,
    });

    expect(result.resizedTo).toBeDefined();
    expect(result.buffer).toBeInstanceOf(Buffer);
    expect(encodes.n).toBeGreaterThan(1);
    expect(encodes.n).toBeLessThanOrEqual(12);
    const out = result.buffer as Buffer;
    expect(out.length).toBeLessThanOrEqual(target);
    const meta = await sharp(out, { animated: true }).metadata();
    expect(meta.pages).toBe(3);
    expect(meta.width).toBe(result.resizedTo?.width);
  });

  it("searches animated WebP quality on one frame, not every frame (#1380)", async () => {
    const webp = await sharp(await noisyGif(64, 6), { animated: true })
      .webp({ quality: 90 })
      .toBuffer();
    const target = Math.round(webp.length / 2);

    const result = await compressDetailed(sharp(webp, { animated: true }), {
      targetSizeBytes: target,
      format: "webp",
      animated: true,
    });

    const out = result.buffer as Buffer;
    expect(out.length).toBeLessThanOrEqual(target);
    // At most one verified full encode plus a few correction passes, rather
    // than a full animated encode per binary-search step.
    expect(encodes.animated).toBeGreaterThan(0);
    expect(encodes.animated).toBeLessThanOrEqual(4);
    expect((await sharp(out, { animated: true }).metadata()).pages).toBe(6);
  });

  it("bounds full animated WebP encodes when the target needs downscaling (#1380)", async () => {
    const webp = await sharp(await noisyGif(64, 6), { animated: true })
      .webp({ quality: 90 })
      .toBuffer();
    const target = Math.round(webp.length / 10);

    const result = await compressDetailed(sharp(webp, { animated: true }), {
      targetSizeBytes: target,
      format: "webp",
      animated: true,
    });

    const out = result.buffer as Buffer;
    expect(out.length).toBeLessThanOrEqual(target);
    expect(result.resizedTo).toBeDefined();
    // A binary search on every frame would be roughly 7 encodes per size step.
    expect(encodes.animated).toBeLessThanOrEqual(16);
    expect((await sharp(out, { animated: true }).metadata()).pages).toBe(6);
  });

  it("encodes LZW TIFF once per size step and preserves 4-channel alpha (#2607)", async () => {
    const size = 32;
    const raw = Buffer.alloc(size * size * 4);
    let seed = 7654321;
    for (let i = 0; i < raw.length; i += 4) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      raw[i] = seed & 0xff;
      raw[i + 1] = (seed >> 8) & 0xff;
      raw[i + 2] = (seed >> 16) & 0xff;
      raw[i + 3] = i < size * 4 * 4 ? 0 : 255;
    }
    const tiff = await sharp(raw, { raw: { width: size, height: size, channels: 4 } })
      .tiff({ compression: "lzw" })
      .toBuffer();

    const low = await sharp(tiff).toFormat("tiff", { compression: "lzw", quality: 1 }).toBuffer();
    const high = await sharp(tiff)
      .toFormat("tiff", { compression: "lzw", quality: 100 })
      .toBuffer();
    expect(low.equals(high)).toBe(true);

    encodes.n = 0;
    const fitResult = await compressDetailed(sharp(tiff), {
      targetSizeBytes: tiff.length * 2,
      format: "tiff",
    });
    expect(encodes.n).toBe(1);
    expect(fitResult.resizedTo).toBeUndefined();
    const fitBuf = fitResult.buffer as Buffer;
    const fitMeta = await sharp(fitBuf).metadata();
    expect(fitMeta.format).toBe("tiff");
    expect(fitMeta.channels).toBe(4);
    expect(fitMeta.hasAlpha).toBe(true);

    encodes.n = 0;
    const scaledResult = await compressDetailed(sharp(tiff), {
      targetSizeBytes: tiff.length - 1,
      format: "tiff",
    });
    expect(encodes.n).toBe(2);
    expect(scaledResult.resizedTo).toEqual({ width: 24, height: 24 });
    const scaledMeta = await sharp(scaledResult.buffer as Buffer).metadata();
    expect(scaledMeta.channels).toBe(4);
    expect(scaledMeta.hasAlpha).toBe(true);

    encodes.n = 0;
    await expect(
      compressDetailed(sharp(tiff), { targetSizeBytes: 64, format: "tiff" }),
    ).rejects.toBeInstanceOf(ToolInputError);
    expect(encodes.n).toBeGreaterThan(0);
    expect(encodes.n).toBeLessThanOrEqual(9);
  });
});
