import { describe, expect, it } from "vitest";
import { loadEnv } from "../../../apps/api/src/lib/env.js";

// #4365: the content-aware input/output pixel cap and the caire timeout
// multiplier were hardcoded. Both are env vars now, with the old values as
// defaults and 0 meaning unlimited.
describe("content-aware resize limits", () => {
  it("defaults to the 25 MP cap and 80 s per source megapixel (#6137)", () => {
    const env = loadEnv({});
    expect(env.CONTENT_AWARE_MAX_PIXELS).toBe(25_000_000);
    expect(env.CONTENT_AWARE_TIMEOUT_S_PER_MP).toBe(80);
  });

  it("parses raised values", () => {
    const env = loadEnv({
      CONTENT_AWARE_MAX_PIXELS: "30000000",
      CONTENT_AWARE_TIMEOUT_S_PER_MP: "30",
    });
    expect(env.CONTENT_AWARE_MAX_PIXELS).toBe(30_000_000);
    expect(env.CONTENT_AWARE_TIMEOUT_S_PER_MP).toBe(30);
  });

  it("treats 0 as unlimited", () => {
    const env = loadEnv({
      CONTENT_AWARE_MAX_PIXELS: "0",
      CONTENT_AWARE_TIMEOUT_S_PER_MP: "0",
    });
    expect(env.CONTENT_AWARE_MAX_PIXELS).toBe(0);
    expect(env.CONTENT_AWARE_TIMEOUT_S_PER_MP).toBe(0);
  });

  it("treats a blank value as unset", () => {
    const env = loadEnv({
      CONTENT_AWARE_MAX_PIXELS: "",
      CONTENT_AWARE_TIMEOUT_S_PER_MP: "  ",
    });
    expect(env.CONTENT_AWARE_MAX_PIXELS).toBe(25_000_000);
    expect(env.CONTENT_AWARE_TIMEOUT_S_PER_MP).toBe(80);
  });

  it("rejects a negative value at boot", () => {
    expect(() => loadEnv({ CONTENT_AWARE_MAX_PIXELS: "-1" })).toThrow();
    expect(() => loadEnv({ CONTENT_AWARE_TIMEOUT_S_PER_MP: "-1" })).toThrow();
  });
});
