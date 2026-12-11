import { createRequire } from "node:module";
import path from "node:path";
import { describe, expect, it } from "vitest";

// sharp is only installed in the image-engine package, so resolve it from there
const require = createRequire(
  path.resolve(__dirname, "../../../packages/image-engine/src/index.ts"),
);
const sharp = require("sharp") as typeof import("sharp").default;

import { increaseToMinSize } from "@snapotter/image-engine";

/** Random noise barely compresses, so a JPEG built from it has a normal size. */
async function noisyJpeg(width: number, height: number, quality: number): Promise<Buffer> {
  const raw = Buffer.alloc(width * height * 3);
  let seed = 1234567;
  for (let i = 0; i < raw.length; i++) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    raw[i] = seed & 0xff;
  }
  return await sharp(raw, { raw: { width, height, channels: 3 } })
    .jpeg({ quality })
    .toBuffer();
}

describe("increaseToMinSize (#1065)", () => {
  it("raises a below-floor JPEG by quality alone, close to the floor", async () => {
    const input = await noisyJpeg(200, 150, 40);
    const floor = 20_000;
    expect(input.length).toBeLessThan(floor);

    const result = await increaseToMinSize(input, { minSizeBytes: floor, format: "jpeg" });

    expect(result.buffer.length).toBeGreaterThanOrEqual(floor);
    // The quality search lands near the floor rather than jumping to quality 100.
    expect(result.buffer.length).toBeLessThanOrEqual(floor + 4_000);
    expect(result.upscaledTo).toBeUndefined();
    expect(result.padded).toBe(false);
    const meta = await sharp(result.buffer).metadata();
    expect(meta.format).toBe("jpeg");
    expect({ width: meta.width, height: meta.height }).toEqual({ width: 200, height: 150 });
  });

  it("returns an image that already clears the floor byte for byte", async () => {
    const input = await noisyJpeg(400, 300, 90);
    const floor = Math.floor(input.length / 2);

    const result = await increaseToMinSize(input, { minSizeBytes: floor, format: "jpeg" });

    expect(result.alreadyAbove).toBe(true);
    expect(result.padded).toBe(false);
    expect(result.buffer).toBe(input);
  });

  it("upscales and then pads a tiny JPEG to a floor quality alone cannot reach", async () => {
    const input = await sharp({
      create: { width: 400, height: 300, channels: 3, background: "#884422" },
    })
      .jpeg({ quality: 60 })
      .toBuffer();
    const floor = 20_000;

    const result = await increaseToMinSize(input, { minSizeBytes: floor, format: "jpeg" });

    expect(result.buffer.length).toBeGreaterThanOrEqual(floor);
    expect(result.padded).toBe(true);
    expect(result.upscaledTo).toBeDefined();
    const meta = await sharp(result.buffer).metadata();
    expect(meta.format).toBe("jpeg");
    expect({ width: meta.width, height: meta.height }).toEqual(result.upscaledTo);
  });

  it("refuses a floor no lever can reach with a clear error", async () => {
    const input = await sharp({
      create: { width: 200, height: 150, channels: 3, background: "#336699" },
    })
      .png()
      .toBuffer();

    const attempt = increaseToMinSize(input, {
      minSizeBytes: 50 * 1024 * 1024,
      format: "png",
    });

    await expect(attempt).rejects.toMatchObject({
      name: "ToolInputError",
      isToolInputError: true,
      code: "MIN_SIZE_UNREACHABLE",
    });
    await expect(attempt).rejects.toThrow(/Couldn't raise this image to/);
  });

  it("rejects a non-positive floor", async () => {
    const input = await noisyJpeg(10, 10, 80);

    await expect(
      increaseToMinSize(input, { minSizeBytes: 0, format: "jpeg" }),
    ).rejects.toMatchObject({ code: "INVALID_SETTINGS" });
  });
});
