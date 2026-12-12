import { readFileSync } from "node:fs";
import { join } from "node:path";
import { SUPPORTED_LOCALES } from "@snapotter/shared";
import { describe, expect, it } from "vitest";

const root = join(import.meta.dirname, "../../..");
const read = (...parts: string[]) => readFileSync(join(root, ...parts), "utf8");

const DOCS_PAGE = "tools/video/blur-pad.md";
const LOCALES = SUPPORTED_LOCALES.map((locale) => locale.code).filter((code) => code !== "en");

describe("blur-pad copy describes a matching source accurately", () => {
  it("says the output keeps the source dimensions instead of coming back unchanged", () => {
    const docs = read("apps/docs", DOCS_PAGE);
    expect(docs).toContain("there are no bars to fill and the output keeps the source dimensions");
    expect(docs).not.toMatch(/returned unchanged/i);
  });

  it("drops the unchanged claim from every localized page", () => {
    for (const locale of LOCALES) {
      const docs = read("apps/docs", locale, DOCS_PAGE);
      expect(docs, locale).not.toMatch(/returned unchanged/i);
    }
  });
});
