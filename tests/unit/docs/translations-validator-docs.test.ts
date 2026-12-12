import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { SUPPORTED_LOCALES } from "../../../packages/shared/src/i18n/index.js";
import { createDocsAdapter } from "../../../scripts/i18n/adapters/docs-md.mjs";
import { stripI18nFrontmatter } from "../../../scripts/i18n/lib/docs-md-text.mjs";
import { hash } from "../../../scripts/i18n/lib/hash.mjs";

// #5916: apps/docs/guide/translations.md still claimed the validator rejects a
// translation that reorders `⸤I18N…⸥` markers, even though #5892 anchored each
// token with a fingerprint so a moved token is restored to its own literal.
const DOCS_ROOT = path.resolve(import.meta.dirname, "../../../apps/docs");
const PAGE = "guide/translations.md";
const LOCALES = SUPPORTED_LOCALES.map(({ code }) => code).filter((code) => code !== "en");

describe("translations guide matches mask-token validation (#5916)", () => {
  it("states what the validator rejects and that reordered markers are restored", () => {
    const text = readFileSync(path.join(DOCS_ROOT, PAGE), "utf8").replace(/\s+/g, " ");
    expect(text).not.toMatch(/rejects a translation that drops or reorders/);
    expect(text).toMatch(/keep each marker next to the span it labels/i);
    expect(text).toMatch(
      /dropped, duplicated, invented, or carried over from an older batch file/i,
    );
    expect(text).toMatch(/restores a reordered marker to the literal it carries/i);
  });

  it("carries matching hashes and markers across every translated copy", async () => {
    const adapter = createDocsAdapter({ root: DOCS_ROOT });
    const units = (await adapter.extract()) as Array<{ id: string; sourceText: string }>;
    const sourceHash = hash(units.find((unit) => unit.id === PAGE)?.sourceText ?? "");
    expect(LOCALES).toHaveLength(20);

    for (const locale of LOCALES) {
      const rel = `${locale}/${PAGE}`;
      const localized = readFileSync(path.join(DOCS_ROOT, rel), "utf8");
      expect(localized, rel).toContain("`{placeholders}`");
      expect(localized, rel).toContain("`⸤I18N…⸥`");
      expect(localized.match(/^i18n_source_hash:\s*(\S+)$/m)?.[1], `${rel} sourceHash`).toBe(
        sourceHash,
      );
      expect(localized.match(/^i18n_output_hash:\s*(\S+)$/m)?.[1], `${rel} outputHash`).toBe(
        hash(stripI18nFrontmatter(localized)),
      );
      expect(localized, rel).not.toMatch(/^i18n_(stale|fallback):/m);
    }
  });
});
