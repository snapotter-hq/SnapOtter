import { describe, expect, it } from "vitest";
import {
  resolveContentAwareTarget,
  resolveContentAwareTimeoutMs,
} from "../../../packages/shared/src/content-aware-limits.js";

// #4365: 6000 x 4500 (27 MP) was refused by a fixed 25 MP cap. The cap is
// operator-configurable now, and 0 lifts it. The timeout is likewise a
// configurable seconds-per-megapixel budget, 0 meaning no per-image timeout.
const MP_27 = { width: 6000, height: 4500 };

describe("resolveContentAwareTarget pixel cap", () => {
  it("keeps the 25 MP default", () => {
    expect(() => resolveContentAwareTarget(MP_27.width, MP_27.height, { width: 3000 })).toThrow(
      /27\.0 MP, max 25 MP/,
    );
  });

  it("accepts a 27 MP input once the cap is raised", () => {
    expect(
      resolveContentAwareTarget(
        MP_27.width,
        MP_27.height,
        { width: 3000 },
        {
          maxPixels: 30_000_000,
        },
      ),
    ).toEqual({ width: 3000, height: MP_27.height });
  });

  it("treats 0 as no pixel cap", () => {
    expect(
      resolveContentAwareTarget(MP_27.width, MP_27.height, { width: 3000 }, { maxPixels: 0 }),
    ).toEqual({ width: 3000, height: MP_27.height });
  });

  it("names the configured limit in the input error", () => {
    expect(() =>
      resolveContentAwareTarget(
        MP_27.width,
        MP_27.height,
        { width: 3000 },
        {
          maxPixels: 26_000_000,
        },
      ),
    ).toThrow(/27\.0 MP, max 26 MP/);
  });

  it("applies the same cap to the target size and names it", () => {
    // 5000 x 4000 = 20 MP source; the target stays inside the 2x ceiling but
    // the product is 25.6 MP.
    expect(() =>
      resolveContentAwareTarget(
        5000,
        4000,
        { width: 8000, height: 3200 },
        {
          maxPixels: 25_000_000,
        },
      ),
    ).toThrow(/target size 8000 x 3200.*25000000 pixel.*25 MP/i);
  });

  it("accepts a target over the default once the cap is raised", () => {
    expect(
      resolveContentAwareTarget(
        5000,
        4000,
        { width: 8000, height: 3200 },
        {
          maxPixels: 25_600_000,
        },
      ),
    ).toEqual({ width: 8000, height: 3200 });
  });

  it("leaves the 2x enlargement ceiling intact when the pixel cap is lifted", () => {
    expect(() => resolveContentAwareTarget(800, 500, { width: 1601 }, { maxPixels: 0 })).toThrow(
      /at most 2x/,
    );
  });
});

describe("resolveContentAwareTimeoutMs", () => {
  it("defaults to 80 s per source megapixel with a 120 s floor (#6137)", () => {
    expect(resolveContentAwareTimeoutMs(20_000_000)).toBe(1_600_000);
    expect(resolveContentAwareTimeoutMs(12_000_000)).toBe(960_000);
    expect(resolveContentAwareTimeoutMs(1_000_000)).toBe(120_000);
  });

  it("accepts a raised seconds-per-megapixel budget", () => {
    expect(resolveContentAwareTimeoutMs(20_000_000, 30)).toBe(600_000);
  });

  it("treats 0 as no per-image timeout", () => {
    expect(resolveContentAwareTimeoutMs(20_000_000, 0)).toBe(0);
  });

  it("treats a negative budget as no timeout", () => {
    expect(resolveContentAwareTimeoutMs(20_000_000, -1)).toBe(0);
  });
});
