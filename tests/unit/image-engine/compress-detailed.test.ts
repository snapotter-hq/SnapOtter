import { createRequire } from "node:module";
import path from "node:path";
import { describe, expect, it } from "vitest";

// sharp is only installed in the image-engine package, so resolve it from there
const require = createRequire(
  path.resolve(__dirname, "../../../packages/image-engine/src/index.ts"),
);
const sharp = require("sharp") as typeof import("sharp").default;

import { compressDetailed, convert, processImage } from "@snapotter/image-engine";

/** Random noise barely compresses, so a small target forces the downscale path. */
async function noisyPng(width: number, height: number): Promise<Buffer> {
  const raw = Buffer.alloc(width * height * 3);
  let seed = 1234567;
  for (let i = 0; i < raw.length; i++) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    raw[i] = seed & 0xff;
  }
  return await sharp(raw, { raw: { width, height, channels: 3 } })
    .png()
    .toBuffer();
}

describe("compressDetailed (#1272)", () => {
  it("reports no resize when quality alone reaches the target", async () => {
    const flat = await sharp({
      create: { width: 400, height: 300, channels: 3, background: "#884422" },
    })
      .jpeg({ quality: 95 })
      .toBuffer();

    const result = await compressDetailed(sharp(flat), { targetSizeBytes: 20_000, format: "jpg" });

    expect(result.resizedTo).toBeUndefined();
    expect(result.buffer).toBeInstanceOf(Buffer);
    const fromImage = await result.image.toBuffer();
    expect(result.buffer?.equals(fromImage)).toBe(true);
    const meta = await sharp(result.buffer).metadata();
    expect({ width: meta.width, height: meta.height }).toEqual({ width: 400, height: 300 });
  });

  it("reports the dimensions it shrank to when quality alone can't fit", async () => {
    // At quality 1 this noise is still ~7.6 KB, so 5 KB can't be reached at full size.
    const noise = await noisyPng(1200, 900);
    const targetBytes = 5_000;

    const result = await compressDetailed(sharp(noise), {
      targetSizeBytes: targetBytes,
      format: "jpg",
    });
    expect(result.buffer).toBeInstanceOf(Buffer);
    const out = result.buffer as Buffer;
    expect(out.equals(await result.image.toBuffer())).toBe(true);
    const meta = await sharp(out).metadata();

    expect(out.length).toBeLessThanOrEqual(targetBytes);
    expect(result.resizedTo).toBeDefined();
    expect(result.resizedTo?.width).toBeLessThan(1200);
    expect(result.resizedTo?.height).toBeLessThan(900);
    expect({ width: meta.width, height: meta.height }).toEqual(result.resizedTo);
  });

  it("refuses instead of shrinking when the caller forbids a resize (#6015)", async () => {
    // Same noise as above: 5 KB is only reachable by scaling down.
    const noise = await noisyPng(1200, 900);

    const attempt = compressDetailed(sharp(noise), {
      targetSizeBytes: 5_000,
      format: "jpg",
      allowResize: false,
    });

    await expect(attempt).rejects.toMatchObject({ code: "TARGET_SIZE_UNREACHABLE" });
    await expect(attempt).rejects.toThrow("Couldn't get this image under 5 KB at its full size.");
  });

  it("still returns the full-size result when resizing is forbidden but not needed", async () => {
    const flat = await sharp({
      create: { width: 400, height: 300, channels: 3, background: "#884422" },
    })
      .jpeg({ quality: 95 })
      .toBuffer();

    const result = await compressDetailed(sharp(flat), {
      targetSizeBytes: 20_000,
      format: "jpg",
      allowResize: false,
    });

    expect(result.resizedTo).toBeUndefined();
    expect(result.buffer?.length).toBeLessThanOrEqual(20_000);
  });

  it("leaves buffer undefined in quality mode so the Sharp pipeline stays lazy (#1379)", async () => {
    const flat = await sharp({
      create: { width: 100, height: 100, channels: 3, background: "#884422" },
    })
      .jpeg({ quality: 95 })
      .toBuffer();

    const result = await compressDetailed(sharp(flat), { quality: 60, format: "jpg" });

    expect(result.buffer).toBeUndefined();
    expect(result.resizedTo).toBeUndefined();
    const out = await result.image.toBuffer();
    expect(out.length).toBeGreaterThan(0);
  });

  it("explains an unreachable target in KB, not bytes", async () => {
    // A JPEG's headers alone outweigh 200 bytes, so no scale can get there.
    const noise = await noisyPng(200, 200);

    const attempt = compressDetailed(sharp(noise), { targetSizeBytes: 200, format: "jpg" });

    await expect(attempt).rejects.toThrow(
      "Couldn't get this image under 0.2 KB, even after scaling it down. Try a larger target, or crop the image first.",
    );
  });

  it("keeps the fractional part when the target isn't a whole KB", async () => {
    const noise = await noisyPng(200, 200);

    const attempt = compressDetailed(sharp(noise), { targetSizeBytes: 250, format: "jpg" });

    await expect(attempt).rejects.toThrow("under 0.25 KB");
  });

  it("preserves prior convert format when compress omits options.format (#3135)", async () => {
    const png = await noisyPng(600, 450);

    const viaEngine = await processImage(png, [
      { type: "convert", options: { format: "webp" } },
      { type: "compress", options: { quality: 60 } },
    ]);
    expect(viaEngine.info.format).toBe("webp");

    // Target small enough to force the downscale path while preserving the prior convert format.
    const viaDirectTarget = await compressDetailed(await convert(sharp(png), { format: "webp" }), {
      targetSizeBytes: 5_000,
    });
    expect(viaDirectTarget.buffer).toBeInstanceOf(Buffer);
    const out = viaDirectTarget.buffer as Buffer;
    expect(out.equals(await viaDirectTarget.image.toBuffer())).toBe(true);
    expect(out.length).toBeLessThanOrEqual(5_000);
    expect(viaDirectTarget.resizedTo).toBeDefined();
    const meta = await sharp(out).metadata();
    expect(meta.format).toBe("webp");
    expect({ width: meta.width, height: meta.height }).toEqual(viaDirectTarget.resizedTo);
  });
});
