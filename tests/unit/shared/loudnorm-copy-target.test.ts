import { readFileSync } from "node:fs";
import { join } from "node:path";
import { en, SUPPORTED_LOCALES, TOOLS } from "@snapotter/shared";
import { load } from "js-yaml";
import { describe, expect, it } from "vitest";
import { TOOL_SEO } from "../../../apps/landing/src/data/tool-seo.js";

const root = join(import.meta.dirname, "../../..");
const read = (...parts: string[]) => readFileSync(join(root, ...parts), "utf8");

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

// Docs pages are localized; the English page is the source and lives at the root.
const DOCS_PAGES: Record<string, string> = {
  "video-loudnorm": "tools/video/video-loudnorm.md",
  "normalize-audio": "tools/audio/normalize-audio.md",
};

const landingCopy = (toolId: string) => {
  const seo = TOOL_SEO[toolId];
  if (!seo) throw new Error(`missing landing SEO for ${toolId}`);
  return [
    seo.longDescription,
    ...seo.useCases,
    ...seo.features,
    ...seo.faqs.flatMap((faq) => [faq.q, faq.a]),
  ].join("\n");
};

const LOCALES = SUPPORTED_LOCALES.map((locale) => locale.code).filter((code) => code !== "en");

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

  it("names that target in the docs pages and drops the broadcast claim", () => {
    for (const id of IDS) {
      const target = loudnormTarget(id);
      const docs = read("apps/docs", DOCS_PAGES[id]);
      expect(docs, `${id} docs`).toContain(`${target} LUFS`);
      expect(docs, `${id} docs`).not.toMatch(/broadcast/i);
      expect(docs, `${id} docs`).not.toMatch(/-14\s*LUFS/i);
    }
  });

  it("carries the target into every localized docs page", () => {
    for (const id of IDS) {
      const target = loudnormTarget(id);
      for (const locale of LOCALES) {
        const docs = read("apps/docs", locale, DOCS_PAGES[id]);
        expect(docs, `${id} docs ${locale}`).toContain(`${target} LUFS`);
        expect(docs, `${id} docs ${locale}`).not.toMatch(/-14\s*LUFS/i);
      }
    }
  });

  it("names that target in the landing SEO copy and drops the broadcast and -14 claims", () => {
    for (const id of IDS) {
      const target = loudnormTarget(id);
      const text = landingCopy(id);
      expect(text, `${id} landing SEO`).toContain(`${target} LUFS`);
      expect(text, `${id} landing SEO`).not.toMatch(/broadcast/i);
      expect(text, `${id} landing SEO`).not.toMatch(/-14\s*LUFS/i);
      expect(text, `${id} landing SEO`).toMatch(/streaming|podcast/i);
    }
  });
});
