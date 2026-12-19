// tests/unit/docs/ocr-pdf-ai-fast-reason-codes.test.ts
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { adapter as docsAdapter } from "../../../scripts/i18n/adapters/docs-md.mjs";
import { collectPending } from "../../../scripts/i18n/core.mjs";
import { hash } from "../../../scripts/i18n/lib/hash.mjs";
import { localeCodes } from "../../../scripts/i18n/lib/shared-i18n.mjs";

// #953 put Arabic under Korean's Accurate-only restriction. The PDF OCR page
// named both languages in its tier bullet but gave only the Korean reason code,
// and the AI reference named Korean alone (#5757). The codes come from
// FAST_LANGUAGE_REASON_CODES in apps/api/src/lib/ocr-capability.ts, and every
// localized copy has to stay stamped current or `pnpm i18n:check --surface=docs`
// fails.

const DOCS_ROOT = join(process.cwd(), "apps", "docs");
const PDF_UNIT = "tools/pdf/ocr-pdf.md";
const AI_UNIT = "api/ai.md";
const UNITS = [PDF_UNIT, AI_UNIT];
const LOCALES: string[] = localeCodes().filter((c: string) => c !== "en");

function readPage(relativePath: string): string {
  return readFileSync(join(DOCS_ROOT, relativePath), "utf8");
}

function lineWith(page: string, needle: string): string | undefined {
  return page.split("\n").find((line) => line.includes(needle));
}

describe("PDF OCR and AI docs give Arabic its Fast reason code (#5757)", () => {
  it("names both Fast reason codes in the English PDF OCR tier bullet", () => {
    const bullet = lineWith(readPage(PDF_UNIT), "legacy `tesseract` with Korean or Arabic");
    expect(
      bullet,
      "explicit Fast/tesseract bullet not found in apps/docs/tools/pdf/ocr-pdf.md",
    ).toBeDefined();
    expect(bullet).toContain("`fast-korean-unsupported`");
    expect(bullet).toContain("`fast-arabic-unsupported`");
  });

  it("names both languages and both codes in the English AI reference", () => {
    const line = lineWith(readPage(AI_UNIT), "`compatibilityReason`");
    expect(line, "compatibility-reason paragraph not found in apps/docs/api/ai.md").toBeDefined();
    expect(line).toContain("with Korean or Arabic");
    expect(line).toContain("`fast-korean-unsupported`");
    expect(line).toContain("`fast-arabic-unsupported`");
  });

  it.each(LOCALES)("names both Fast reason codes in the localized %s pages", (locale: string) => {
    const page = readPage(`${locale}/${PDF_UNIT}`);
    const pdfLine = lineWith(page, "`fast-korean-unsupported`");
    expect(pdfLine, `no Fast reason line in ${locale}/${PDF_UNIT}`).toBeDefined();
    expect(pdfLine).toContain("`fast-arabic-unsupported`");
    // The reason-code sentence names Arabic in prose; the `ar` code sits in the
    // Fast restriction bullet and the language table row (#5777).
    expect(page).toContain("`ar`");

    const aiLine = lineWith(readPage(`${locale}/${AI_UNIT}`), "`fast-korean-unsupported`");
    expect(aiLine, `no Fast reason line in ${locale}/${AI_UNIT}`).toBeDefined();
    expect(aiLine).toContain("`fast-arabic-unsupported`");
  });

  it.each(LOCALES)("keeps both localized page hashes current for %s", async (locale: string) => {
    const stored: Map<string, { sourceHash: string; outputHash: string; text: string }> =
      await docsAdapter.load(locale);
    const allUnits: Array<{ id: string; sourceText: string }> = await docsAdapter.extract();
    for (const unit of UNITS) {
      const units = allUnits.filter((candidate) => candidate.id === unit);
      expect(units).toHaveLength(1);
      const sourceHash = hash(units[0].sourceText);
      const entry = stored.get(unit);
      expect(entry?.sourceHash, `stale i18n_source_hash in ${locale}/${unit}`).toBe(sourceHash);
      expect(entry?.outputHash, `stale i18n_output_hash in ${locale}/${unit}`).toBe(
        hash(entry?.text ?? ""),
      );
      const { pending, stats } = collectPending(units, stored);
      expect(pending.map((item: { unit: { id: string } }) => item.unit.id)).toEqual([]);
      expect(stats.stale).toBe(0);
    }
  });
});
