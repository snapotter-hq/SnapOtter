// @vitest-environment node
import type { FastifyInstance } from "fastify";
import { beforeAll, describe, expect, it } from "vitest";
import { getToolConfig } from "../../../apps/api/src/routes/tool-factory.js";
import { registerResize } from "../../../apps/api/src/routes/tools/resize.js";
import { SOCIAL_MEDIA_PRESETS } from "../../../packages/shared/src/index.js";

const app = {
  post: () => undefined,
} as unknown as FastifyInstance;

beforeAll(() => {
  registerResize(app);
});

function parse(settings: Record<string, unknown>) {
  const config = getToolConfig("resize");
  if (!config) throw new Error("resize must be registered");
  return config.settingsSchema.safeParse(settings);
}

function parsed(settings: Record<string, unknown>) {
  const result = parse(settings);
  if (!result.success) throw new Error(result.error.message);
  return result.data as Record<string, unknown>;
}

describe("resize social media presets (#1071)", () => {
  it.each(SOCIAL_MEDIA_PRESETS)("resolves $id to its platform canvas", (preset) => {
    expect(parsed({ preset: preset.id })).toMatchObject({
      preset: preset.id,
      width: preset.width,
      height: preset.height,
      fit: "cover",
    });
  });

  it("keeps an explicit fit instead of the preset cover default", () => {
    expect(parsed({ preset: "linkedin-banner", fit: "contain" })).toMatchObject({
      width: 1584,
      height: 396,
      fit: "contain",
    });
    expect(parsed({ preset: "linkedin-banner", fit: "fill" })).toMatchObject({ fit: "fill" });
  });

  it("accepts a contain background colour and rejects a malformed one", () => {
    expect(parsed({ preset: "x-header", fit: "contain", background: "#112233" })).toMatchObject({
      background: "#112233",
    });
    expect(parse({ preset: "x-header", background: "white" }).success).toBe(false);
  });

  it("rejects a preset mixed with explicit dimensions", () => {
    for (const extra of [{ width: 100 }, { height: 100 }, { percentage: 50 }]) {
      expect(parse({ preset: "instagram-story", ...extra }).success).toBe(false);
    }
  });

  it("rejects an unknown preset and still requires a size without one", () => {
    expect(parse({ preset: "myspace-top-eight" }).success).toBe(false);
    expect(parse({}).success).toBe(false);
  });

  it("leaves the existing custom resize contract alone", () => {
    expect(parsed({ width: 100 })).toMatchObject({ width: 100, fit: "contain" });
    expect(parsed({ height: 100, fit: "cover" })).toMatchObject({ height: 100, fit: "cover" });
    expect(parsed({ percentage: 50 })).toMatchObject({ percentage: 50, fit: "contain" });
  });
});
