import { TOOLS, toolSection } from "@snapotter/shared";
import { describe, expect, it } from "vitest";
import { TOOL_SEO, type ToolSeo } from "../../../apps/landing/src/data/tool-seo.js";
import { isNoindexPath } from "../../../apps/landing/src/lib/index-policy.js";

const INDEXABLE_TOOLS = TOOLS.filter(
  (tool) => !isNoindexPath(`/tools/${toolSection(tool)}/${tool.id}/`),
);
const ENTRY_STRINGS = (seo: ToolSeo): string[] => [
  seo.searchTitle,
  ...(seo.h1 ? [seo.h1] : []),
  seo.longDescription,
  ...seo.useCases,
  ...seo.features,
  ...seo.faqs.flatMap((faq) => [faq.q, faq.a]),
];

describe("indexable tool page SEO coverage", () => {
  it("gives every indexable tool page its own TOOL_SEO entry", () => {
    const missing = INDEXABLE_TOOLS.filter((tool) => !TOOL_SEO[tool.id]).map((tool) => tool.id);
    expect(missing).toEqual([]);
  });

  it("fills the fields the tool page template renders", () => {
    for (const tool of INDEXABLE_TOOLS) {
      const seo = TOOL_SEO[tool.id];
      expect(seo, tool.id).toBeDefined();
      if (!seo) continue;
      expect(seo.searchTitle.trim().length, tool.id).toBeGreaterThan(0);
      expect(seo.longDescription.trim().length, tool.id).toBeGreaterThan(seo.searchTitle.length);
      expect(seo.useCases.length, tool.id).toBeGreaterThan(2);
      expect(seo.features.length, tool.id).toBeGreaterThan(2);
      expect(seo.faqs.length, tool.id).toBeGreaterThan(2);
      for (const entry of ENTRY_STRINGS(seo)) {
        expect(entry.trim().length, tool.id).toBeGreaterThan(0);
        expect(entry, tool.id).not.toMatch(/[\u2013\u2014]| -- /);
      }
    }
  });

  it("keeps search titles and long descriptions unique across indexable pages", () => {
    const titles = INDEXABLE_TOOLS.map((tool) => TOOL_SEO[tool.id]?.searchTitle.trim());
    const descriptions = INDEXABLE_TOOLS.map((tool) => TOOL_SEO[tool.id]?.longDescription.trim());
    expect(new Set(titles).size).toBe(INDEXABLE_TOOLS.length);
    expect(new Set(descriptions).size).toBe(INDEXABLE_TOOLS.length);
  });
});
