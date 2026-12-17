/**
 * The margin helper Smart Crop's trim mode (#1194) and Product Photo Finish
 * (#1195) share: percent of the box's own size, half on each side, each edge
 * stopping at the image border on its own.
 */

import { describe, expect, it } from "vitest";
import { growBoxByPercent } from "../../../apps/api/src/lib/crop-box.js";
import { growTrimBox } from "../../../apps/api/src/routes/tools/smart-crop.js";

describe("growBoxByPercent", () => {
  const box = { left: 60, top: 20, width: 50, height: 30 };

  it("returns the box unchanged at 0 percent", () => {
    expect(growBoxByPercent(box, 0, 200, 100)).toEqual(box);
  });

  it("adds half the percent of the box size on every side", () => {
    // 20% of 50 and 30 is 10 and 6, so 5 and 3 per side.
    expect(growBoxByPercent(box, 20, 200, 100)).toEqual({
      left: 55,
      top: 17,
      width: 60,
      height: 36,
    });
  });

  it("stops each edge at the image border without shifting the others", () => {
    expect(growBoxByPercent({ left: 2, top: 0, width: 50, height: 30 }, 40, 60, 40)).toEqual({
      left: 0,
      top: 0,
      width: 60,
      height: 36,
    });
  });

  it("is the same function Smart Crop trim mode uses", () => {
    expect(growTrimBox).toBe(growBoxByPercent);
  });
});
