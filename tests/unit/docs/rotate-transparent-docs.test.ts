/**
 * The rotate tool gained a `transparent` setting in #4408/#5720. The parameter
 * tables in the REST guide and the rotate tool page are hand-written per locale,
 * and the old Notes line claimed the fill already depended on the format. Pin
 * the setting and the real format rule so a later re-stamp cannot drop either.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { SUPPORTED_LOCALES } from "../../../packages/shared/src/i18n/index.js";
import { createDocsAdapter } from "../../../scripts/i18n/adapters/docs-md.mjs";
import { hash } from "../../../scripts/i18n/lib/hash.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const docsRoot = join(root, "apps/docs");
const LOCALES = SUPPORTED_LOCALES.map((l) => l.code).filter((c) => c !== "en");
const REST_UNIT = "api/rest.md";
const TOOL_UNIT = "tools/image/rotate.md";
const ALPHA_FORMATS = ["PNG", "WebP", "AVIF", "TIFF", "JXL"];
const OPAQUE_FORMATS = ["JPEG", "GIF"];

const read = (locale: string, unit: string) =>
  readFileSync(join(docsRoot, locale === "en" ? unit : join(locale, unit)), "utf8");

// The settings cell of the single `rotate` row in the REST guide's Essentials table.
function restRotateSettings(locale: string): string {
  const rows = read(locale, REST_UNIT)
    .split("\n")
    .filter((line) => line.startsWith("| `rotate` |"));
  if (rows.length !== 1) throw new Error(`${locale}: expected 1 rotate row, found ${rows.length}`);
  const cells = rows[0].split("|").map((cell) => cell.trim());
  if (cells.length < 5) throw new Error(`${locale}: malformed rotate row: ${rows[0]}`);
  return cells[3];
}

function toolRotateTransparentRow(locale: string): string {
  const rows = read(locale, TOOL_UNIT)
    .split("\n")
    .filter((line) => line.startsWith("| transparent |"));
  if (rows.length !== 1)
    throw new Error(`${locale}: expected 1 transparent row, found ${rows.length}`);
  return rows[0];
}

describe("REST guide documents the rotate transparent setting (#5721)", () => {
  it("names the setting and the alpha-only format rule in English", () => {
    const settings = restRotateSettings("en");
    expect(settings).toContain("`transparent`");
    for (const format of [...ALPHA_FORMATS, ...OPAQUE_FORMATS]) {
      expect(settings, format).toContain(format);
    }
  });

  it.each(LOCALES)("%s names the setting and keeps the format names", (locale) => {
    const settings = restRotateSettings(locale);
    // Inline code is masked and restored verbatim, so every locale keeps the key.
    expect(settings).toContain("`transparent`");
    for (const format of [...ALPHA_FORMATS, ...OPAQUE_FORMATS]) {
      expect(settings, format).toContain(format);
    }
  });
});

describe("rotate tool page documents the transparent setting (#5721)", () => {
  it("adds a parameter row and states the format rule in English", () => {
    const row = toolRotateTransparentRow("en");
    expect(row).toContain("| boolean |");
    for (const format of [...ALPHA_FORMATS, ...OPAQUE_FORMATS]) {
      expect(row, format).toContain(format);
    }
    const notes = read("en", TOOL_UNIT)
      .split("\n")
      .find((line) => line.includes("`transparent`") && line.startsWith("- "));
    expect(notes, "Notes bullet mentions the setting").toBeDefined();
    for (const format of [...ALPHA_FORMATS, ...OPAQUE_FORMATS]) {
      expect(notes, format).toContain(format);
    }
  });

  it.each(LOCALES)("%s adds the parameter row and keeps the Notes rule", (locale) => {
    const row = toolRotateTransparentRow(locale);
    for (const format of [...ALPHA_FORMATS, ...OPAQUE_FORMATS]) {
      expect(row, format).toContain(format);
    }
    const notes = read(locale, TOOL_UNIT)
      .split("\n")
      .find((line) => line.includes("`transparent`") && line.startsWith("- "));
    expect(notes, "Notes bullet mentions the setting").toBeDefined();
  });
});

describe("translated rotate docs are stamped from the current English (#5721)", () => {
  const adapter = createDocsAdapter({ root: docsRoot });

  it.each([REST_UNIT, TOOL_UNIT])(
    "%s stamps every locale with the current source hash",
    async (unit) => {
      const source = (await adapter.extract()).find((u: { id: string }) => u.id === unit);
      expect(source, unit).toBeDefined();
      const sourceHash = hash(source?.sourceText ?? "");

      for (const locale of LOCALES) {
        const entry = (await adapter.load(locale)).get(unit);
        expect(entry, locale).toBeDefined();
        expect(entry?.sourceHash, `${locale} sourceHash`).toBe(sourceHash);
        expect(entry?.outputHash, `${locale} outputHash`).toBe(hash(entry?.text ?? ""));
        expect(entry?.stale, `${locale} stale`).toBe(false);
      }
    },
  );
});
