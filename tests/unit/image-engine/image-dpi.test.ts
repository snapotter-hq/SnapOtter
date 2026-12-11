import { createRequire } from "node:module";
import path from "node:path";
import { describe, expect, it } from "vitest";

const require = createRequire(
  path.resolve(__dirname, "../../../packages/image-engine/src/index.ts"),
);
const sharp = require("sharp") as typeof import("sharp").default;

import { setImageDpi } from "@snapotter/image-engine";
import { fixtures, readFixture } from "../../fixtures/index.js";

const PNG = readFixture(fixtures.image.base.png200);
const JPG_72 = readFixture(fixtures.image.base.jpg100);
const MULTIPAGE_TIFF = readFixture(fixtures.image.multipageTiff);

async function encode(
  pipeline: Awaited<ReturnType<typeof setImageDpi>>["image"],
  format: "png" | "jpeg",
) {
  return pipeline.toFormat(format).toBuffer();
}

describe("setImageDpi", () => {
  it("writes the density and keeps the pixel grid in metadataOnly mode", async () => {
    const { image, result } = await setImageDpi(sharp(PNG), { dpi: 300, mode: "metadataOnly" });
    const meta = await sharp(await encode(image, "png")).metadata();

    expect(result).toMatchObject({
      inputDpi: null,
      dpi: 300,
      resampled: false,
      width: 200,
      height: 150,
      sourceWidth: 200,
      sourceHeight: 150,
    });
    expect(meta.density).toBe(300);
    expect(meta.width).toBe(200);
    expect(meta.height).toBe(150);
  });

  it("scales the pixels by target / source in resample mode", async () => {
    const { image, result } = await setImageDpi(sharp(JPG_72), { dpi: 150, mode: "resample" });
    const meta = await sharp(await encode(image, "jpeg")).metadata();

    expect(result).toMatchObject({ inputDpi: 72, dpi: 150, resampled: true });
    expect(result.width).toBe(Math.round((100 * 150) / 72));
    expect(meta.width).toBe(result.width);
    expect(meta.height).toBe(result.height);
    expect(meta.density).toBe(150);
  });

  it("treats a missing source DPI as tag-only even when resample is asked for", async () => {
    const { result } = await setImageDpi(sharp(PNG), { dpi: 300, mode: "resample" });
    expect(result.resampled).toBe(false);
    expect(result.width).toBe(200);
    expect(result.height).toBe(150);
  });

  it("leaves the pixels alone when the target already matches the source", async () => {
    const { result } = await setImageDpi(sharp(JPG_72), { dpi: 72, mode: "resample" });
    expect(result.resampled).toBe(false);
    expect(result.width).toBe(100);
  });

  it("refuses to resample a multi-page image", async () => {
    await expect(
      setImageDpi(sharp(MULTIPAGE_TIFF), { dpi: 300, mode: "resample" }),
    ).rejects.toThrow(/multi-page/i);
  });

  it("rejects a DPI outside 1..MAX_IMAGE_DPI", async () => {
    await expect(setImageDpi(sharp(PNG), { dpi: 0, mode: "metadataOnly" })).rejects.toThrow(
      /DPI must be/,
    );
    await expect(setImageDpi(sharp(PNG), { dpi: 2401, mode: "metadataOnly" })).rejects.toThrow(
      /DPI must be/,
    );
  });

  it("refuses a resample that would blow the pixel budget", async () => {
    await expect(
      setImageDpi(sharp(JPG_72), { dpi: 2400, mode: "resample", maxOutputPixels: 10_000 }),
    ).rejects.toThrow(/pixel limit/);
  });
});
