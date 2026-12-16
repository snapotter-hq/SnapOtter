// tests/unit/docs/ocr-pdf-output-format-docs.test.ts
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { adapter as apiAdapter } from "../../../scripts/i18n/adapters/api-spec.mjs";
import { adapter as docsAdapter } from "../../../scripts/i18n/adapters/docs-md.mjs";
import { hash } from "../../../scripts/i18n/lib/hash.mjs";
import { localeCodes } from "../../../scripts/i18n/lib/shared-i18n.mjs";

// #5891: ocr-pdf gained `outputFormat` (`text` or `pdf`), and `pdf` now works
// on every tier. Balanced and Best need an accurate OCR pack with text-layer
// support; an older pack returns 501 FEATURE_INCOMPATIBLE with
// ocr-pack-update-required. The tool page and the OpenAPI settings bullet are
// kept by hand in every locale, so pin the text in each copy and keep the i18n
// stamps current with the English source.

const ROOT = process.cwd();
const UNIT = "tools/pdf/ocr-pdf.md";
const SETTINGS_ID =
  "ptr:/paths/~1api~1v1~1tools~1pdf~1ocr-pdf/post/requestBody/content/multipart~1form-data/schema/properties/settings/description";
const LOCALES: string[] = localeCodes().filter((c: string) => c !== "en");
const ALL = ["en", ...LOCALES];

function readPage(locale: string): string[] {
  const rel = locale === "en" ? UNIT : `${locale}/${UNIT}`;
  return readFileSync(join(ROOT, "apps/docs", rel), "utf8").split("\n");
}

// Each spec is about 40k lines of YAML, so parse every locale once.
const apiSource = apiAdapter.extract().then((units) => units.find((u) => u.id === SETTINGS_ID));
const apiEntries = new Map(LOCALES.map((locale) => [locale, apiAdapter.load(locale)]));

async function settingsDescription(locale: string): Promise<string> {
  if (locale === "en") return (await apiSource)?.sourceText ?? "";
  return (await apiEntries.get(locale))?.get(SETTINGS_ID)?.text ?? "";
}

describe("ocr-pdf documents the outputFormat setting (#5890)", () => {
  it.each(ALL)("has the row, the pdf example and the every-tier note in %s", (locale: string) => {
    const lines = readPage(locale);
    const rows = lines.filter((line: string) => line.startsWith("| outputFormat |"));
    expect(rows, `${locale}: outputFormat rows`).toHaveLength(1);
    for (const token of ['`"text"`', "`text`", "`pdf`", "`.pdf`", "`balanced`", "`best`"]) {
      expect(rows[0], `${locale}: row ${token}`).toContain(token);
    }

    expect(lines, `${locale}: pdf example`).toContain(
      `  -F 'settings={"quality": "fast", "language": "en", "outputFormat": "pdf"}'`,
    );

    const notes = lines.filter(
      (line: string) => line.startsWith("- ") && line.includes('`outputFormat: "pdf"`'),
    );
    expect(notes, `${locale}: every-tier note`).toHaveLength(1);
    for (const token of [
      "`balanced`",
      "`best`",
      "`501`",
      "`FEATURE_INCOMPATIBLE`",
      "`ocr-pack-update-required`",
    ]) {
      expect(notes[0], `${locale}: note ${token}`).toContain(token);
    }
    expect(notes[0], `${locale}: should not mention 400`).not.toContain("`400`");
  });

  it.each(ALL)("has the outputFormat bullet in the %s OpenAPI spec", async (locale: string) => {
    const bullets = (await settingsDescription(locale))
      .split("\n")
      .filter((line: string) => line.startsWith("- `outputFormat`"));
    expect(bullets, `${locale}: outputFormat bullets`).toHaveLength(1);
    for (const token of [
      '"text"',
      "pdf",
      "balanced",
      "best",
      "501 FEATURE_INCOMPATIBLE",
      "ocr-pack-update-required",
    ]) {
      expect(bullets[0], `${locale}: bullet ${token}`).toContain(token);
    }
    expect(bullets[0], `${locale}: should not mention 400`).not.toContain(
      "400 FEATURE_INCOMPATIBLE",
    );
  });
});

describe("translated ocr-pdf docs are stamped from the current English (#5890)", () => {
  it("stamps every locale tool page with the current hashes", async () => {
    const source = (await docsAdapter.extract()).find((u: { id: string }) => u.id === UNIT);
    expect(source).toBeDefined();
    for (const locale of LOCALES) {
      const entry = (await docsAdapter.load(locale)).get(UNIT);
      expect(entry?.sourceHash, `${locale} sourceHash`).toBe(hash(source?.sourceText ?? ""));
      expect(entry?.outputHash, `${locale} outputHash`).toBe(hash(entry?.text ?? ""));
      expect(entry?.stale, `${locale} stale`).toBe(false);
    }
  });

  it("stamps every locale OpenAPI settings description with the current hashes", async () => {
    const source = await apiSource;
    expect(source).toBeDefined();
    for (const locale of LOCALES) {
      const entry = (await apiEntries.get(locale))?.get(SETTINGS_ID);
      expect(entry?.sourceHash, `${locale} sourceHash`).toBe(hash(source?.sourceText ?? ""));
      expect(entry?.outputHash, `${locale} outputHash`).toBe(hash(entry?.text ?? ""));
    }
  });
});
