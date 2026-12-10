// tests/unit/docs/ocr-pdf-output-format-docs.test.ts
import { readFileSync } from "node:fs";
import { join } from "node:path";
import yaml from "js-yaml";
import { describe, expect, it } from "vitest";
import { adapter as apiAdapter } from "../../../scripts/i18n/adapters/api-spec.mjs";
import { adapter as docsAdapter } from "../../../scripts/i18n/adapters/docs-md.mjs";
import { hash } from "../../../scripts/i18n/lib/hash.mjs";
import { localeCodes } from "../../../scripts/i18n/lib/shared-i18n.mjs";

// #5890: ocr-pdf gained `outputFormat` (`text` or `pdf`), and `pdf` works only
// on the Fast tier. The tool page and the OpenAPI settings bullet are kept by
// hand in every locale, so pin the new text in each copy and keep the i18n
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

function settingsBullet(locale: string): string {
  const file = locale === "en" ? "openapi.yaml" : `openapi.${locale}.yaml`;
  const spec = yaml.load(readFileSync(join(ROOT, "apps/api/src", file), "utf8")) as {
    paths: Record<string, { post: { requestBody: { content: Record<string, unknown> } } }>;
  };
  const form = spec.paths["/api/v1/tools/pdf/ocr-pdf"].post.requestBody.content[
    "multipart/form-data"
  ] as { schema: { properties: { settings: { description: string } } } };
  const bullets = form.schema.properties.settings.description
    .split("\n")
    .filter((line: string) => line.startsWith("- `outputFormat`"));
  expect(bullets, `${locale}: outputFormat bullets`).toHaveLength(1);
  return bullets[0] as string;
}

describe("ocr-pdf documents the outputFormat setting (#5890)", () => {
  it.each(ALL)("has the row, the pdf example and the Fast-only note in %s", (locale: string) => {
    const lines = readPage(locale);
    const rows = lines.filter((line: string) => line.startsWith("| outputFormat |"));
    expect(rows, `${locale}: outputFormat rows`).toHaveLength(1);
    for (const token of ['`"text"`', "`text`", "`pdf`", "`.pdf`", "`fast`"]) {
      expect(rows[0], `${locale}: row ${token}`).toContain(token);
    }

    expect(lines, `${locale}: pdf example`).toContain(
      `  -F 'settings={"quality": "fast", "language": "en", "outputFormat": "pdf"}'`,
    );

    const notes = lines.filter(
      (line: string) => line.startsWith("- ") && line.includes('`outputFormat: "pdf"`'),
    );
    expect(notes, `${locale}: Fast-only note`).toHaveLength(1);
    for (const token of ["`fast`", "`balanced`", "`best`", "`400`", "`FEATURE_INCOMPATIBLE`"]) {
      expect(notes[0], `${locale}: note ${token}`).toContain(token);
    }
  });

  it.each(ALL)("has the outputFormat bullet in the %s OpenAPI spec", (locale: string) => {
    const bullet = settingsBullet(locale);
    for (const token of ['"text"', "text", "pdf", "fast", "400 FEATURE_INCOMPATIBLE"]) {
      expect(bullet, `${locale}: bullet ${token}`).toContain(token);
    }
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
    const source = (await apiAdapter.extract()).find((u) => u.id === SETTINGS_ID);
    expect(source).toBeDefined();
    for (const locale of LOCALES) {
      const entry = (await apiAdapter.load(locale)).get(SETTINGS_ID);
      expect(entry?.sourceHash, `${locale} sourceHash`).toBe(hash(source?.sourceText ?? ""));
      expect(entry?.outputHash, `${locale} outputHash`).toBe(hash(entry?.text ?? ""));
    }
  });
});
