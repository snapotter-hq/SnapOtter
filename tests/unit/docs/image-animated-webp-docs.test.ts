import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { SUPPORTED_LOCALES } from "../../../packages/shared/src/i18n/index.js";
import { createDocsAdapter } from "../../../scripts/i18n/adapters/docs-md.mjs";
import { stripI18nFrontmatter } from "../../../scripts/i18n/lib/docs-md-text.mjs";
import { hash } from "../../../scripts/i18n/lib/hash.mjs";

// #5902: circle-crop, border, image-pad and replace-color return PNG for still
// images and animated WebP for multi-frame inputs when alpha is needed (#1083,
// #1182, #3067). Pin both cases and the 20 localized copies' hashes here.
const DOCS_ROOT = path.resolve(import.meta.dirname, "../../../apps/docs");
const LOCALES = SUPPORTED_LOCALES.map(({ code }) => code).filter((code) => code !== "en");
const PAGES = [
  "tools/image/circle-crop.md",
  "tools/image/border.md",
  "tools/image/image-pad.md",
  "tools/image/replace-color.md",
] as const;

const read = (locale: string, page: string) =>
  readFileSync(path.join(DOCS_ROOT, locale === "en" ? page : path.join(locale, page)), "utf8");

describe("image tool docs describe PNG for stills and WebP for animations (#5902)", () => {
  it("updates circle-crop Notes and Example Response filename", () => {
    const doc = read("en", "tools/image/circle-crop.md");
    expect(doc).not.toMatch(/Output is always PNG/);
    expect(doc).toContain("photo_circle.png");
    expect(doc).toContain("`_circle.png`");
    expect(doc).toContain("`_circle.webp`");
    expect(doc).toMatch(/8-bit alpha/);
    expect(doc).toMatch(/frame/);
  });

  it("splits still PNG and animated WebP cases on border, image-pad and replace-color", () => {
    for (const page of PAGES.slice(1)) {
      const doc = read("en", page);
      expect(doc, page).not.toMatch(/output is forced to PNG/i);
      expect(doc, page).not.toMatch(/output is converted to PNG to preserve alpha/i);
      expect(doc, page).toContain("PNG");
      expect(doc, page).toContain("WebP");
      expect(doc, page).toMatch(/8-bit alpha/);
      expect(doc, page).toMatch(/animation frames/);
    }
  });

  it("carries WebP notes and matching hashes through every translated copy", async () => {
    const adapter = createDocsAdapter({ root: DOCS_ROOT });
    const units = (await adapter.extract()) as Array<{ id: string; sourceText: string }>;
    const sourceHashes = new Map(units.map((u) => [u.id, hash(u.sourceText)]));
    expect(LOCALES).toHaveLength(20);

    for (const page of PAGES) {
      const expectedSourceHash = sourceHashes.get(page);
      expect(expectedSourceHash, page).toBeDefined();
      for (const locale of LOCALES) {
        const rel = `${locale}/${page}`;
        const doc = read(locale, page);
        expect(doc, rel).toContain("PNG");
        expect(doc, rel).toContain("WebP");
        if (page === "tools/image/circle-crop.md") {
          expect(doc, rel).toContain("photo_circle.png");
          expect(doc, rel).toContain("`_circle.png`");
          expect(doc, rel).toContain("`_circle.webp`");
        }
        expect(doc.match(/^i18n_source_hash:\s*(\S+)$/m)?.[1], `${rel} sourceHash`).toBe(
          expectedSourceHash,
        );
        expect(doc.match(/^i18n_output_hash:\s*(\S+)$/m)?.[1], `${rel} outputHash`).toBe(
          hash(stripI18nFrontmatter(doc)),
        );
        expect(doc, rel).not.toMatch(/^i18n_(stale|fallback):/m);
      }
    }
  });
});
