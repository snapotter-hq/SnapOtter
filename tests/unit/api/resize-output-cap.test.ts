/**
 * #4403: the Resize tool refused any output above 67,108,864 total pixels with
 * a hardcoded constant. The cap is MAX_RESIZE_OUTPUT_PIXELS now, defaulting to
 * the old value, and 0 lifts it.
 */

import { describe, expect, it } from "vitest";
import { loadEnv } from "../../../apps/api/src/lib/env.js";

function parsed(value: string) {
  return loadEnv({ ...process.env, MAX_RESIZE_OUTPUT_PIXELS: value }).MAX_RESIZE_OUTPUT_PIXELS;
}

describe("MAX_RESIZE_OUTPUT_PIXELS (#4403)", () => {
  it("defaults to the old hardcoded cap", () => {
    expect(loadEnv({ ...process.env, MAX_RESIZE_OUTPUT_PIXELS: "" }).MAX_RESIZE_OUTPUT_PIXELS).toBe(
      67_108_864,
    );
  });

  it("accepts a raised cap", () => {
    expect(parsed("144000000")).toBe(144_000_000);
  });

  it("treats 0 as unlimited", () => {
    expect(parsed("0")).toBe(0);
  });

  it("rejects a negative value at boot", () => {
    expect(() => parsed("-1")).toThrow();
  });
});
