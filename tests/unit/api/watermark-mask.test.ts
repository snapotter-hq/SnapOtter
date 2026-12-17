/**
 * Watermark mask building (#779): normalized regions scale to any image size,
 * detected boxes are filtered by sensitivity and region, and the result is the
 * white-on-black mask the inpaint sidecar reads.
 */

import sharp from "sharp";
import { describe, expect, it } from "vitest";
import {
  buildMaskPng,
  growRect,
  MAX_WATERMARK_REGIONS,
  regionToPixels,
  selectTextBoxes,
} from "../../../apps/api/src/lib/watermark-mask";

const box = (left: number, top: number, width: number, height: number, confidence = 90) => ({
  left,
  top,
  width,
  height,
  confidence,
});

describe("regionToPixels", () => {
  it("scales one region to different image sizes", () => {
    const region = { x: 0.5, y: 0.8, width: 0.4, height: 0.1 };
    expect(regionToPixels(region, 1000, 500)).toEqual({
      left: 500,
      top: 400,
      width: 400,
      height: 50,
    });
    expect(regionToPixels(region, 200, 100)).toEqual({ left: 100, top: 80, width: 80, height: 10 });
  });

  it("never returns an empty or out-of-bounds rect", () => {
    const rect = regionToPixels({ x: 0.999, y: 0.999, width: 0.001, height: 0.001 }, 100, 100);
    expect(rect.width).toBeGreaterThanOrEqual(1);
    expect(rect.height).toBeGreaterThanOrEqual(1);
    expect(rect.left + rect.width).toBeLessThanOrEqual(100);
    expect(rect.top + rect.height).toBeLessThanOrEqual(100);
  });
});

describe("selectTextBoxes", () => {
  const boxes = [box(10, 10, 50, 20, 95), box(10, 100, 50, 20, 40), box(200, 100, 50, 20, 10)];

  it("keeps boxes at or above the confidence the sensitivity allows", () => {
    expect(selectTextBoxes(boxes, [], 400, 200, 10)).toHaveLength(1);
    expect(selectTextBoxes(boxes, [], 400, 200, 50)).toHaveLength(1);
    expect(selectTextBoxes(boxes, [], 400, 200, 70)).toHaveLength(2);
    expect(selectTextBoxes(boxes, [], 400, 200, 100)).toHaveLength(3);
  });

  it("still finds ordinary text at the lowest sensitivity", () => {
    // Tesseract scores clean text 80-95, never 100.
    const normal = [box(10, 10, 50, 20, 85), box(10, 50, 50, 20, 60)];
    expect(selectTextBoxes(normal, [], 400, 200, 0)).toEqual([normal[0]]);
  });

  it("limits detection to the regions", () => {
    const bottom = { x: 0, y: 0.5, width: 1, height: 0.5 };
    const kept = selectTextBoxes(boxes, [bottom], 400, 200, 100);
    expect(kept).toEqual([boxes[1], boxes[2]]);
  });

  it("keeps a box straddling the region edge when most of it is inside", () => {
    const region = { x: 0, y: 0, width: 1, height: 0.5 }; // y 0-100 of 200
    // Rows 70-100 of 70-110 sit inside: 75 percent of the area.
    const mostlyInside = box(0, 70, 40, 40);
    expect(selectTextBoxes([mostlyInside], [region], 400, 200, 100)).toEqual([mostlyInside]);
    // Center sits on the edge (outside), but half the area is inside.
    const centerOutside = box(0, 80, 40, 40 * 0.5 + 20);
    expect(selectTextBoxes([centerOutside], [region], 400, 200, 100)).toEqual([centerOutside]);
  });

  it("skips a box with under half its area inside the region", () => {
    const region = { x: 0, y: 0, width: 1, height: 0.5 };
    const mostlyOutside = box(0, 90, 40, 30); // 10 of 30 rows inside
    expect(selectTextBoxes([mostlyOutside], [region], 400, 200, 100)).toEqual([]);
  });
});

describe("growRect", () => {
  it("pads by a percent of the box height and clamps to the image", () => {
    expect(growRect({ left: 10, top: 10, width: 40, height: 20 }, 50, 400, 200)).toEqual({
      left: 0,
      top: 0,
      width: 60,
      height: 40,
    });
  });

  it("is the identity at zero padding", () => {
    const rect = { left: 5, top: 6, width: 7, height: 8 };
    expect(growRect(rect, 0, 100, 100)).toEqual(rect);
  });
});

describe("buildMaskPng", () => {
  it("paints the rects white on black at the image size", async () => {
    const png = await buildMaskPng(20, 10, [{ left: 5, top: 2, width: 4, height: 3 }]);
    const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
    expect(info.width).toBe(20);
    expect(info.height).toBe(10);
    const at = (x: number, y: number) => data[(y * 20 + x) * info.channels];
    expect(at(5, 2)).toBe(255);
    expect(at(8, 4)).toBe(255);
    expect(at(9, 4)).toBe(0);
    expect(at(5, 5)).toBe(0);
    expect(at(0, 0)).toBe(0);
  });

  it("caps the region count constant at a small bounded number", () => {
    expect(MAX_WATERMARK_REGIONS).toBeGreaterThan(0);
    expect(MAX_WATERMARK_REGIONS).toBeLessThanOrEqual(16);
  });
});
