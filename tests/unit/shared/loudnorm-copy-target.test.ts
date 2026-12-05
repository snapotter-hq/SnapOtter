import { readFileSync } from "node:fs";
import { join } from "node:path";
import { en, TOOLS } from "@snapotter/shared";
import { load } from "js-yaml";
import { describe, expect, it } from "vitest";

const root = join(import.meta.dirname, "../../..");

const routeSource = (toolId: string) =>
  readFileSync(join(root, "apps/api/src/routes/tools", `${toolId}.ts`), "utf8");

// The ffmpeg filter is the source of truth for the target; the copy must name it.
const loudnormTarget = (toolId: string) => routeSource(toolId).match(/loudnorm=I=(-?\d+)/)?.[1];

const API_PATHS: Record<string, string> = {
  "video-loudnorm": "/api/v1/tools/video/video-loudnorm",
  "normalize-audio": "/api/v1/tools/audio/normalize-audio",
};

const spec = load(readFileSync(join(root, "apps/api/src/openapi.yaml"), "utf8")) as {
  paths: Record<string, { post: { description: string } }>;
};

const IDS = ["video-loudnorm", "normalize-audio"] as const;

describe("loudnorm copy matches the DSP target", () => {
  it("keeps both tools at the -16 LUFS streaming target", () => {
    for (const id of IDS) expect(loudnormTarget(id), id).toBe("-16");
  });

  it("names that target in the card, settings hint, and API description", () => {
    for (const id of IDS) {
      const target = loudnormTarget(id);
      const description = TOOLS.find((tool) => tool.id === id)?.description ?? "";
      const hint = (en.toolSettings as Record<string, { hint?: string }>)[id]?.hint ?? "";
      const apiDescription = spec.paths[API_PATHS[id]]?.post?.description ?? "";

      for (const [surface, text] of [
        ["card", description],
        ["settings hint", hint],
        ["API description", apiDescription],
      ] as const) {
        expect(text, `${id} ${surface}`).toContain(`${target} LUFS`);
        expect(text, `${id} ${surface}`).not.toMatch(/broadcast/i);
      }
      expect(description).toMatch(/streaming|podcast/i);
    }
  });
});
