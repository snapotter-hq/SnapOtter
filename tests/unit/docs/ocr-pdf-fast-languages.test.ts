// tests/unit/docs/ocr-pdf-fast-languages.test.ts
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { adapter as docsAdapter } from "../../../scripts/i18n/adapters/docs-md.mjs";
import { collectPending } from "../../../scripts/i18n/core.mjs";
import { sourceTextFromParts, splitFrontmatter } from "../../../scripts/i18n/lib/docs-md-text.mjs";
import { hash } from "../../../scripts/i18n/lib/hash.mjs";
import { localeCodes } from "../../../scripts/i18n/lib/shared-i18n.mjs";
import { validate } from "../../../scripts/i18n/lib/validate.mjs";

// The localized PDF OCR pages carried the same extra `korean-ocr-contract`
// info container as the image OCR pages did in #5756. It adds paragraphs and
// inline code that the English page never had, so the docs importer's
// validate() rejects every locale against the English source (#5777).

const DOCS_ROOT = join(process.cwd(), "apps", "docs");
const UNIT = "tools/pdf/ocr-pdf.md";
const LOCALES: string[] = localeCodes().filter((c: string) => c !== "en");

// One extract() populates the English source used by every round-trip case.
const englishUnit = docsAdapter
  .extract()
  .then((units: Array<{ id: string; sourceText: string }>) => units.find((u) => u.id === UNIT));

function readPage(relativePath: string): string {
  return readFileSync(join(DOCS_ROOT, relativePath), "utf8");
}

describe("PDF OCR docs round-trip against the English source (#5777)", () => {
  it("keeps the Fast restriction and reason code in the English Notes", () => {
    const page = readPage(UNIT);
    const incompatibility = page
      .split("\n")
      .find((line) => line.includes("rather than a Fast fallback"));
    expect(incompatibility, "English unsupported-host bullet not found").toBeDefined();
    expect(incompatibility).toContain("for Korean or Arabic");

    const reason = page.split("\n").find((line) => line.includes("`fast-korean-unsupported`"));
    expect(reason, "English Fast reason-code bullet not found").toBeDefined();
    expect(reason).toContain("with Korean or Arabic");
  });

  it.each(LOCALES)("drops the extra OCR info container in %s", (locale: string) => {
    expect(readPage(`${locale}/${UNIT}`)).not.toContain("korean-ocr-contract");
  });

  // #5756 did this for tools/image/ocr.md. The PDF page has different Notes
  // and table content, so it needs its own round-trip check.
  it.each(LOCALES)(
    "round-trips the localized page through the docs importer for %s",
    async (locale: string) => {
      const unit = await englishUnit;
      expect(unit).toBeDefined();
      const { fm, body } = splitFrontmatter(readPage(`${locale}/${UNIT}`));
      const translated = sourceTextFromParts(fm, body).sourceText;
      const check = validate(unit?.sourceText ?? "", translated);
      expect(check.errors, `${locale}/${UNIT} cannot round-trip`).toEqual([]);
    },
  );

  it.each(LOCALES)("keeps the localized page hash current for %s", async (locale: string) => {
    const units = (await docsAdapter.extract()).filter((u: { id: string }) => u.id === UNIT);
    expect(units).toHaveLength(1);
    const sourceHash = hash(units[0].sourceText);
    const stored = await docsAdapter.load(locale);
    const entry = stored.get(UNIT);
    expect(entry?.sourceHash, `stale i18n_source_hash in ${locale}/${UNIT}`).toBe(sourceHash);
    expect(entry?.outputHash, `stale i18n_output_hash in ${locale}/${UNIT}`).toBe(
      hash(entry?.text ?? ""),
    );
    const { pending } = collectPending(units, stored);
    expect(pending.map((p: { unit: { id: string } }) => p.unit.id)).toEqual([]);
  });
});
