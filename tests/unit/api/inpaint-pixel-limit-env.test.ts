import { describe, expect, it } from "vitest";
import { loadEnv } from "../../../apps/api/src/lib/env.js";

// #6431: the Object Eraser pixel cap was hardcoded to nothing at all. It now
// reads from MAX_INPAINT_INPUT_PIXELS with the same blank-is-unset and
// 0-is-unlimited rules the other MAX_* limits follow.
describe("MAX_INPAINT_INPUT_PIXELS", () => {
  it("defaults to 40,000,000 pixels", () => {
    expect(loadEnv({}).MAX_INPAINT_INPUT_PIXELS).toBe(40_000_000);
  });

  it("parses an explicit limit", () => {
    expect(loadEnv({ MAX_INPAINT_INPUT_PIXELS: "12000000" }).MAX_INPAINT_INPUT_PIXELS).toBe(
      12_000_000,
    );
  });

  it("treats a blank value as unset", () => {
    expect(loadEnv({ MAX_INPAINT_INPUT_PIXELS: "" }).MAX_INPAINT_INPUT_PIXELS).toBe(40_000_000);
    expect(loadEnv({ MAX_INPAINT_INPUT_PIXELS: "  " }).MAX_INPAINT_INPUT_PIXELS).toBe(40_000_000);
  });

  it("accepts 0 as no inpainting-specific limit", () => {
    expect(loadEnv({ MAX_INPAINT_INPUT_PIXELS: "0" }).MAX_INPAINT_INPUT_PIXELS).toBe(0);
  });

  it("rejects a negative limit at boot", () => {
    expect(() => loadEnv({ MAX_INPAINT_INPUT_PIXELS: "-1" })).toThrow();
  });
});
