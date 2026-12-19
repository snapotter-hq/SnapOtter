import { describe, expect, it } from "vitest";
import {
  DOWNLOADS_BASELINE,
  downloadsPerSecond,
} from "../../../apps/landing/src/lib/downloads-rate.js";

const DAY_MS = 86_400_000;

describe("downloadsPerSecond", () => {
  it("measures the average rate between the baseline and now", () => {
    const now = DOWNLOADS_BASELINE.at + 10 * DAY_MS;
    const total = DOWNLOADS_BASELINE.total + 100_000;
    expect(downloadsPerSecond(total, now)).toBeCloseTo(100_000 / (10 * 86_400), 6);
  });

  it("gives no rate over a window too short to trust", () => {
    const now = DOWNLOADS_BASELINE.at + 2 * DAY_MS;
    expect(downloadsPerSecond(DOWNLOADS_BASELINE.total + 50_000, now)).toBe(0);
  });

  it("gives no rate when the total has not grown", () => {
    const now = DOWNLOADS_BASELINE.at + 30 * DAY_MS;
    expect(downloadsPerSecond(DOWNLOADS_BASELINE.total, now)).toBe(0);
    expect(downloadsPerSecond(DOWNLOADS_BASELINE.total - 1, now)).toBe(0);
  });

  it("caps an absurd rate instead of racing the counter", () => {
    const now = DOWNLOADS_BASELINE.at + 4 * DAY_MS;
    expect(downloadsPerSecond(DOWNLOADS_BASELINE.total + 1e12, now)).toBe(5);
  });
});
