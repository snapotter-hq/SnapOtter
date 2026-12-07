// @vitest-environment node
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The media engine reads these at call time. `SNAPOTTER_HW_ACCEL` picks the
 * encoder family (packages/media-engine/src/encoders.ts), and the two font
 * vars change which font burns into a subtitle or watermark
 * (packages/media-engine/src/fonts.ts).
 *
 * Biome's noUndeclaredEnvVars catches undeclared reads at the repo root but
 * never fires for files under apps/ or packages/, so these package reads went
 * unreported until #1094. This test is the guard for the media engine.
 */
const MEDIA_ENGINE_ENV = ["SNAPOTTER_FONT_FAMILY", "SNAPOTTER_FONT_FILE", "SNAPOTTER_HW_ACCEL"];

const ROOT = path.resolve(__dirname, "../../..");

function globalPassThroughEnv(): string[] {
  const turbo = JSON.parse(readFileSync(path.join(ROOT, "turbo.json"), "utf8")) as {
    globalPassThroughEnv?: string[];
  };
  return turbo.globalPassThroughEnv ?? [];
}

describe("turbo env declarations", () => {
  it("passes the media engine's runtime env vars through task boundaries", () => {
    expect(globalPassThroughEnv()).toEqual(expect.arrayContaining(MEDIA_ENGINE_ENV));
  });

  it("keeps globalPassThroughEnv free of duplicates", () => {
    const declared = globalPassThroughEnv();
    expect(new Set(declared).size).toBe(declared.length);
  });
});
