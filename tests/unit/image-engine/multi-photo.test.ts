import sharp from "sharp";
import { describe, expect, it } from "vitest";
import {
  detectPhotoRects,
  type MultiPhotoRect,
} from "../../../packages/image-engine/src/operations/multi-photo.js";

/** A white album page with the given solid blocks composited at exact offsets. */
async function page(
  width: number,
  height: number,
  blocks: { left: number; top: number; width: number; height: number; grey: number }[],
): Promise<Buffer> {
  const layers = await Promise.all(
    blocks.map((block) =>
      sharp({
        create: {
          width: block.width,
          height: block.height,
          channels: 3,
          background: { r: block.grey, g: block.grey, b: block.grey },
        },
      })
        .png()
        .toBuffer()
        .then((input) => ({ input, left: block.left, top: block.top })),
    ),
  );
  return sharp({ create: { width, height, channels: 3, background: "#ffffff" } })
    .composite(layers)
    .png()
    .toBuffer();
}

function close(actual: MultiPhotoRect, expected: MultiPhotoRect) {
  expect(actual.left).toBeCloseTo(expected.left, -1);
  expect(actual.top).toBeCloseTo(expected.top, -1);
  expect(actual.width).toBeCloseTo(expected.width, -1);
  expect(actual.height).toBeCloseTo(expected.height, -1);
}

const PHOTO = { grey: 40 };

describe("detectPhotoRects", () => {
  it("finds each separate photo on a white page and ignores specks", async () => {
    const scan = await page(600, 400, [
      { left: 40, top: 30, width: 220, height: 150, ...PHOTO },
      { left: 330, top: 30, width: 220, height: 150, ...PHOTO },
      { left: 40, top: 230, width: 220, height: 140, ...PHOTO },
      { left: 500, top: 300, width: 6, height: 6, ...PHOTO },
    ]);

    const result = await detectPhotoRects(scan);

    expect(result.width).toBe(600);
    expect(result.height).toBe(400);
    expect(result.photos).toHaveLength(3);
    close(result.photos[0], { left: 40, top: 30, width: 220, height: 150 });
    close(result.photos[1], { left: 330, top: 30, width: 220, height: 150 });
    close(result.photos[2], { left: 40, top: 230, width: 220, height: 140 });
  });

  it("orders photos in reading order, not by area", async () => {
    const scan = await page(500, 400, [
      { left: 260, top: 20, width: 200, height: 120, ...PHOTO },
      { left: 20, top: 20, width: 100, height: 120, ...PHOTO },
    ]);

    const result = await detectPhotoRects(scan);

    expect(result.photos.map((photo) => photo.left)).toEqual([20, 260]);
  });

  it("returns nothing for a page with no photos", async () => {
    const scan = await page(400, 300, []);
    const result = await detectPhotoRects(scan);
    expect(result.photos).toEqual([]);
  });

  it("uses the background tolerance to include or skip a pale photo", async () => {
    const scan = await page(400, 300, [{ left: 60, top: 60, width: 200, height: 120, grey: 232 }]);

    expect((await detectPhotoRects(scan, { backgroundTolerance: 40 })).photos).toHaveLength(0);
    expect((await detectPhotoRects(scan, { backgroundTolerance: 12 })).photos).toHaveLength(1);
  });

  it("caps the number of returned photos", async () => {
    const scan = await page(600, 400, [
      { left: 20, top: 20, width: 150, height: 150, ...PHOTO },
      { left: 220, top: 20, width: 150, height: 150, ...PHOTO },
      { left: 420, top: 20, width: 150, height: 150, ...PHOTO },
    ]);

    const result = await detectPhotoRects(scan, { maxPhotos: 2 });

    expect(result.photos).toHaveLength(2);
  });

  it("filters out slivers and sparse noise by aspect ratio and fill", async () => {
    const scan = await page(600, 400, [
      { left: 20, top: 20, width: 300, height: 8, ...PHOTO },
      { left: 20, top: 200, width: 160, height: 160, ...PHOTO },
    ]);
    const result = await detectPhotoRects(scan);
    expect(result.photos).toHaveLength(1);
    close(result.photos[0], { left: 20, top: 200, width: 160, height: 160 });
  });

  it("scales detection boxes back to a large page", async () => {
    const scan = await page(2000, 1200, [
      { left: 300, top: 200, width: 700, height: 500, ...PHOTO },
      { left: 1200, top: 600, width: 500, height: 400, ...PHOTO },
    ]);

    const result = await detectPhotoRects(scan);

    expect(result.photos).toHaveLength(2);
    close(result.photos[0], { left: 300, top: 200, width: 700, height: 500 });
    close(result.photos[1], { left: 1200, top: 600, width: 500, height: 400 });
  });

  it("reports the oriented frame for an EXIF-rotated scan", async () => {
    const stored = await page(600, 400, [{ left: 40, top: 30, width: 220, height: 150, ...PHOTO }]);
    const rotated = await sharp(stored).withMetadata({ orientation: 6 }).jpeg().toBuffer();

    const result = await detectPhotoRects(rotated);

    // Orientation 6 rotates the stored 600x400 frame by 90 degrees.
    expect(result.width).toBe(400);
    expect(result.height).toBe(600);
    expect(result.photos).toHaveLength(1);
    const photo = result.photos[0];
    expect(photo.left + photo.width).toBeLessThanOrEqual(result.width);
    expect(photo.top + photo.height).toBeLessThanOrEqual(result.height);
  });
});
