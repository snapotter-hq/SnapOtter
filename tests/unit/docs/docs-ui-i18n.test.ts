// @vitest-environment node
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { OVERRIDES } from "../../../apps/docs/.vitepress/i18n/overrides.mjs";
import { EN } from "../../../apps/docs/.vitepress/i18n/ui.mjs";
import { SUPPORTED_LOCALES } from "../../../packages/shared/src/i18n/index.js";

const ROOT = path.resolve(__dirname, "../../..");
const CONFIG = path.join(ROOT, "apps/docs/.vitepress/config.mts");
const LOCALES = SUPPORTED_LOCALES.map((l) => l.code).filter((c) => c !== "en");

describe("docs site UI strings", () => {
  it("has a translation for every catalog key in every non-English locale", () => {
    const keys = Object.keys(EN);
    for (const locale of LOCALES) {
      const catalog = (OVERRIDES as Record<string, Record<string, string>>)[locale] ?? {};
      const missing = keys.filter((key) => !catalog[key]?.trim());
      expect(missing, `${locale} is missing docs UI keys: ${missing.join(", ")}`).toEqual([]);
    }
  });

  it("localizes search, theme chrome, sidebar, and component labels through the catalog", () => {
    const config = readFileSync(CONFIG, "utf8");
    expect(config).toContain('t(l.code, "search.placeholder")');
    expect(config).toContain('t(l.code, "search.emptyText")');
    expect(config).toContain('t(l.code, "search.heading")');
    expect(config).toContain("...themeLabels(l.code)");
    expect(config).toContain('"Low-resource setups": "sidebar.guide.lowResource"');
    expect(config).toContain('"Error codes": "sidebar.sec.errorCodes"');
    expect(config).not.toContain('placeholder: "Search tools, guides, and the API…"');
    const docsHome = readFileSync(
      path.join(ROOT, "apps/docs/.vitepress/theme/DocsHome.vue"),
      "utf8",
    );
    expect(docsHome).toContain("pageHref(l.href)");
    expect(docsHome).toContain("pageHref(m.href)");
    expect(docsHome).toContain("landingHref('/enterprise')");
  });
});
