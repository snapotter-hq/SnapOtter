/**
 * The collage tool was once documented as offering "25+ templates" while the
 * code defined 23 (#4339). The English page dropped the count but the locale
 * copies and every `api/rest.md` kept it, because their i18n hashes had been
 * re-stamped without re-translating (#4488). Public docs state no template
 * count, in any language.
 */

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { SUPPORTED_LOCALES } from "../../../packages/shared/src/i18n/index.js";
import { createDocsAdapter } from "../../../scripts/i18n/adapters/docs-md.mjs";
import { splitFrontmatter } from "../../../scripts/i18n/lib/docs-md-text.mjs";
import { hash } from "../../../scripts/i18n/lib/hash.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const docsRoot = join(root, "apps/docs");
const localeCodes = SUPPORTED_LOCALES.map((l) => l.code).filter((c) => c !== "en");

function read(locale: string, relPath: string): string {
  const base = locale === "en" ? docsRoot : join(docsRoot, locale);
  return readFileSync(join(base, relPath), "utf8");
}

// The description frontmatter value plus the opening paragraph: the two places
// the retired template count appeared.
function collageIntro(markdown: string): string {
  const { fm, body } = splitFrontmatter(markdown) as { fm: string | null; body: string };
  const description = fm?.match(/^description:\s*(.*)$/m)?.[1] ?? "";
  const paragraph =
    body
      .split("\n\n")
      .map((p) => p.trim())
      .find((p) => p !== "" && !p.startsWith("#")) ?? "";
  return `${description}\n${paragraph}`;
}

// The `template` cell of the collage row in the REST reference.
function collageRestRow(markdown: string): string {
  const row = markdown.split("\n").find((line) => line.startsWith("| `collage` |"));
  if (!row) throw new Error("missing collage row");
  return row;
}

describe("collage docs state no template count (#4488)", () => {
  test("there are 20 locale copies to check", () => {
    expect(localeCodes).toHaveLength(20);
  });

  test("the English collage page states no template count", () => {
    expect(collageIntro(read("en", "tools/image/collage.md"))).not.toMatch(/[0-9]{2}/);
  });

  test.each(localeCodes)("%s collage page states no template count", (locale) => {
    expect(collageIntro(read(locale, "tools/image/collage.md"))).not.toMatch(/[0-9]{2}/);
  });

  test("the English REST reference lists no template count for collage", () => {
    const row = collageRestRow(read("en", "api/rest.md"));
    expect(row).toContain("`template`");
    expect(row).not.toMatch(/`template`\s*[（(]/);
  });

  test.each(localeCodes)("%s REST reference lists no template count for collage", (locale) => {
    const row = collageRestRow(read(locale, "api/rest.md"));
    expect(row).toContain("`template`");
    expect(row).not.toMatch(/`template`\s*[（(]/);
  });

  test("every locale's collage and REST stamps match the English source and its own text", async () => {
    const adapter = createDocsAdapter({ root: docsRoot });
    const units = await adapter.extract();
    const loaded = new Map(
      await Promise.all(
        localeCodes.map(async (locale) => [locale, await adapter.load(locale)] as const),
      ),
    );
    for (const unitId of ["tools/image/collage.md", "api/rest.md"]) {
      const source = units.find((u: { id: string }) => u.id === unitId);
      expect(source, unitId).toBeDefined();
      const sourceHash = hash(source?.sourceText ?? "");
      for (const locale of localeCodes) {
        const entry = loaded.get(locale)?.get(unitId);
        expect(entry, `${locale} ${unitId}`).toBeDefined();
        expect(entry?.sourceHash, `${locale} ${unitId} sourceHash`).toBe(sourceHash);
        expect(entry?.outputHash, `${locale} ${unitId} outputHash`).toBe(hash(entry?.text ?? ""));
        expect(entry?.stale, `${locale} ${unitId} stale`).toBe(false);
      }
    }
  });
});
