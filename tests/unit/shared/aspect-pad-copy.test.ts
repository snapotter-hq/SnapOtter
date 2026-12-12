import { readFileSync } from "node:fs";
import { join } from "node:path";
import { SUPPORTED_LOCALES } from "@snapotter/shared";
import { describe, expect, it } from "vitest";
import { TOOL_SEO } from "../../../apps/landing/src/data/tool-seo.js";

const root = join(import.meta.dirname, "../../..");
const read = (...parts: string[]) => readFileSync(join(root, ...parts), "utf8");

const DOCS_PAGE = "tools/video/aspect-pad.md";
const LOCALES = SUPPORTED_LOCALES.map((locale) => locale.code).filter((code) => code !== "en");

const PRESETS = ["9:16", "4:5", "1:1", "16:9"];
const FILLS = ["pad", "blur", "crop"];

const landingCopy = () => {
  const seo = TOOL_SEO["aspect-pad"];
  if (!seo) throw new Error("missing landing SEO for aspect-pad");
  return [
    seo.longDescription,
    ...seo.useCases,
    ...seo.features,
    ...seo.faqs.flatMap((faq) => [faq.q, faq.a]),
  ].join("\n");
};

describe("aspect-pad copy covers the presets and fill modes", () => {
  it("matches the route's target and fill enums", () => {
    const route = read("apps/api/src/routes/tools/aspect-pad.ts");
    const targetEnum = route.match(/target: z\.enum\(\[([^\]]+)\]\)/)?.[1] ?? "";
    const fillEnum = route.match(/fill: z\.enum\(\[([^\]]+)\]\)/)?.[1] ?? "";

    for (const preset of PRESETS) expect(targetEnum, preset).toContain(`"${preset}"`);
    expect(targetEnum).toContain('"custom"');
    for (const fill of FILLS) expect(fillEnum, fill).toContain(`"${fill}"`);
  });

  it("documents every preset, the custom ratio, and every fill mode", () => {
    const docs = read("apps/docs", DOCS_PAGE);
    for (const preset of PRESETS) expect(docs, preset).toContain(`\`${preset}\``);
    expect(docs).toContain("`custom`");
    expect(docs).toContain("`ratioW`");
    expect(docs).toContain("`ratioH`");
    for (const fill of FILLS) expect(docs, fill).toContain(`\`${fill}\``);
    expect(docs).toMatch(/never upscales/i);
  });

  it("carries the presets and fill modes into every localized page", () => {
    for (const locale of LOCALES) {
      const docs = read("apps/docs", locale, DOCS_PAGE);
      for (const preset of PRESETS) expect(docs, `${locale} ${preset}`).toContain(`\`${preset}\``);
      for (const fill of FILLS) expect(docs, `${locale} ${fill}`).toContain(`\`${fill}\``);
    }
  });

  it("mentions 4:5, crop, and blur in the landing SEO copy", () => {
    const text = landingCopy();
    for (const token of ["4:5", "crop", "blur"]) {
      expect(text, token).toMatch(new RegExp(token, "i"));
    }
    expect(text).not.toMatch(/solid-color bars \(letterbox or pillarbox\)/i);
  });
});
