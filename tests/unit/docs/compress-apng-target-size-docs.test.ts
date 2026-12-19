import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { SUPPORTED_LOCALES } from "../../../packages/shared/src/i18n/index.js";
import { createDocsAdapter } from "../../../scripts/i18n/adapters/docs-md.mjs";
import { stripI18nFrontmatter } from "../../../scripts/i18n/lib/docs-md-text.mjs";
import { hash } from "../../../scripts/i18n/lib/hash.mjs";

// #5931: compress target-size mode reduces APNG frames (folding dropped delays
// into kept frames to preserve total duration) before scaling dimensions down,
// and GIF scales down directly since neither format has a quality knob.
const DOCS_ROOT = path.resolve(import.meta.dirname, "../../../apps/docs");
const LOCALES = SUPPORTED_LOCALES.map(({ code }) => code).filter((code) => code !== "en");
const PAGE = "tools/image/compress.md";

const read = (locale: string) =>
  readFileSync(path.join(DOCS_ROOT, locale === "en" ? PAGE : path.join(locale, PAGE)), "utf8");

describe("compress guide documents APNG frame reduction in target-size mode (#5931)", () => {
  it("describes APNG frame reduction and GIF scaling in the English intro and Notes", () => {
    const doc = read("en");
    const lines = doc.split("\n");
    const intro =
      lines.find((line) => line.includes("`resizedTo`") && !line.startsWith("- ")) ?? "";
    const note = lines.find((line) => line.startsWith("- ") && line.includes("`targetSize`")) ?? "";

    expect(intro).toContain("APNG");
    expect(intro).toContain("GIF");
    expect(intro).toMatch(/fewer frames/i);
    expect(intro).toMatch(/total duration/i);
    expect(intro).toMatch(/only then scales/i);

    expect(note).toContain("APNG");
    expect(note).toMatch(/frame count/i);
    expect(note).toMatch(/total duration/i);
    expect(note).toContain("`resizedTo`");
  });

  it("carries APNG target-size notes and matching hashes through every translated copy", async () => {
    const adapter = createDocsAdapter({ root: DOCS_ROOT });
    const units = (await adapter.extract()) as Array<{ id: string; sourceText: string }>;
    const sourceHash = units.find((u) => u.id === PAGE)?.sourceText;
    expect(sourceHash).toBeDefined();
    const expectedSourceHash = hash(sourceHash as string);
    expect(LOCALES).toHaveLength(20);

    for (const locale of LOCALES) {
      const rel = `${locale}/${PAGE}`;
      const doc = read(locale);
      const lines = doc.split("\n");
      const intro =
        lines.find((line) => line.includes("`resizedTo`") && !line.startsWith("- ")) ?? "";
      const note =
        lines.find((line) => line.startsWith("- ") && line.includes("`targetSize`")) ?? "";

      expect(intro, `${rel} intro`).toContain("APNG");
      expect(intro, `${rel} intro`).toContain("GIF");
      expect(note, `${rel} note`).toContain("APNG");
      expect(note, `${rel} note`).toContain("`resizedTo`");
      expect(doc.match(/^i18n_source_hash:\s*(\S+)$/m)?.[1], `${rel} sourceHash`).toBe(
        expectedSourceHash,
      );
      expect(doc.match(/^i18n_output_hash:\s*(\S+)$/m)?.[1], `${rel} outputHash`).toBe(
        hash(stripI18nFrontmatter(doc)),
      );
      expect(doc, rel).not.toMatch(/^i18n_(stale|fallback):/m);
    }
  });
});
