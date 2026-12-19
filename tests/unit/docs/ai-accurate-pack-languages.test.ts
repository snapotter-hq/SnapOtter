// tests/unit/docs/ai-accurate-pack-languages.test.ts
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { adapter as docsAdapter } from "../../../scripts/i18n/adapters/docs-md.mjs";
import { collectPending } from "../../../scripts/i18n/core.mjs";
import { hash } from "../../../scripts/i18n/lib/hash.mjs";
import { localeCodes } from "../../../scripts/i18n/lib/shared-i18n.mjs";

// #953 added Arabic to the OCR language enums on the Accurate runtime only, the
// same restriction Korean has had since the pack shipped. The API reference's
// accurate-pack paragraph named Korean alone, so it read as if Arabic worked on
// the built-in Fast runtime too (#4187). The paragraph has to name both in the
// English source and in every localized copy, and each copy has to stay current
// with the English hash or `pnpm i18n:check --surface=docs` fails.

const DOCS_ROOT = join(process.cwd(), "apps", "docs");
const UNIT = "api/ai.md";
const LOCALES: string[] = localeCodes().filter((c: string) => c !== "en");

/** The accurate-pack paragraph: the one line mentioning the 4 GiB floor and `ko`. */
function accuratePackParagraph(page: string): string | undefined {
  return page.split("\n").find((line) => line.includes("4 GiB") && line.includes("`ko`"));
}

function readPage(relativePath: string): string {
  return readFileSync(join(DOCS_ROOT, relativePath), "utf8");
}

describe("AI API docs name Arabic in the accurate-pack limits (#4187)", () => {
  it("names Korean and Arabic in the English source", () => {
    const paragraph = accuratePackParagraph(readPage(UNIT));
    expect(paragraph, "accurate-pack paragraph not found in apps/docs/api/ai.md").toBeDefined();
    expect(paragraph).toContain("not Korean (`ko`) or Arabic (`ar`)");
    expect(paragraph).toContain("Korean and Arabic therefore require");
  });

  it.each(LOCALES)("names Arabic in the accurate-pack paragraph for %s", (locale: string) => {
    const paragraph = accuratePackParagraph(readPage(`${locale}/${UNIT}`));
    expect(paragraph, `accurate-pack paragraph not found in ${locale}/${UNIT}`).toBeDefined();
    expect(paragraph).toContain("`ar`");
  });

  it.each(LOCALES)("keeps the localized page hash current for %s", async (locale: string) => {
    const units = (await docsAdapter.extract()).filter((u: { id: string }) => u.id === UNIT);
    expect(units).toHaveLength(1);
    const sourceHash = hash(units[0].sourceText);
    const stored = await docsAdapter.load(locale);
    const entry = stored.get(UNIT);
    expect(entry?.sourceHash, `stale i18n_source_hash in ${locale}/${UNIT}`).toBe(sourceHash);
    const { pending, stats } = collectPending(units, stored);
    expect(pending.map((p: { unit: { id: string } }) => p.unit.id)).toEqual([]);
    expect(stats.stale).toBe(0);
  });
});
