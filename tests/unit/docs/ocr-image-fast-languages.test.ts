// tests/unit/docs/ocr-image-fast-languages.test.ts
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { adapter as docsAdapter } from "../../../scripts/i18n/adapters/docs-md.mjs";
import { collectPending } from "../../../scripts/i18n/core.mjs";
import { hash } from "../../../scripts/i18n/lib/hash.mjs";
import { localeCodes } from "../../../scripts/i18n/lib/shared-i18n.mjs";

// #953 brought Arabic under Korean's Accurate-only restriction. The image OCR
// page named Korean alone in two Notes bullets, next to a line that already said
// Fast supports neither language (#5741). The two English bullets and every
// localized copy have to name both, and each copy has to stay stamped current or
// `pnpm i18n:check --surface=docs` fails.

const DOCS_ROOT = join(process.cwd(), "apps", "docs");
const UNIT = "tools/image/ocr.md";
const LOCALES: string[] = localeCodes().filter((c: string) => c !== "en");

function readPage(relativePath: string): string {
  return readFileSync(join(DOCS_ROOT, relativePath), "utf8");
}

function bullet(page: string, needle: string): string | undefined {
  return page.split("\n").find((line) => line.startsWith("- ") && line.includes(needle));
}

describe("image OCR docs name Arabic on the Fast runtime (#5741)", () => {
  it("names both languages in the English Fast restriction notes", () => {
    const page = readPage(UNIT);
    const unsupported = bullet(page, "explicit incompatibility error");
    expect(unsupported, "accurate-pack incompatibility bullet not found").toBeDefined();
    expect(unsupported).toContain("for Korean or Arabic");

    const explicit = bullet(page, "legacy `tesseract` with Korean");
    expect(explicit, "explicit Fast/tesseract bullet not found").toBeDefined();
    expect(explicit).toContain("with Korean or Arabic");
    expect(explicit).toContain("`fast-arabic-unsupported`");
  });

  it.each(LOCALES)("names both Fast reason codes in %s", (locale: string) => {
    const page = readPage(`${locale}/${UNIT}`);
    const line = page.split("\n").find((entry) => entry.includes("`fast-korean-unsupported`"));
    expect(line, `no Fast reason line in ${locale}/${UNIT}`).toBeDefined();
    expect(line).toContain("`ar`");
    expect(line).toContain("`fast-arabic-unsupported`");
  });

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
    const { pending, stats } = collectPending(units, stored);
    expect(pending.map((p: { unit: { id: string } }) => p.unit.id)).toEqual([]);
    expect(stats.stale).toBe(0);
  });
});
