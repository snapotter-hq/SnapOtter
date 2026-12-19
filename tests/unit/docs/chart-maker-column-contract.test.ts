/**
 * #1201: the chart-maker page described the fixed two-column contract that
 * #1158 removed (column detection replaced it), and the locale copies still
 * carried the same claim. These assertions pin the page to the rules
 * `detectColumns` and `parseInput` actually implement, and keep every locale
 * in step with the English Notes section.
 */

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { adapter as docsAdapter } from "../../../scripts/i18n/adapters/docs-md.mjs";
import { splitFrontmatter } from "../../../scripts/i18n/lib/docs-md-text.mjs";
import { hash } from "../../../scripts/i18n/lib/hash.mjs";
import { localeCodes } from "../../../scripts/i18n/lib/shared-i18n.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const docsRoot = join(root, "apps/docs");
const PAGE = "tools/files/chart-maker.md";
const LOCALES: string[] = localeCodes().filter((c: string) => c !== "en");

function readPage(locale: string): string {
  const base = locale === "en" ? docsRoot : join(docsRoot, locale);
  return readFileSync(join(base, PAGE), "utf8");
}

/** The bullet lines under the `{#notes}` heading, whichever language titles it. */
function notesBullets(markdown: string): string[] {
  const { body } = splitFrontmatter(markdown) as { body: string };
  const lines = body.split("\n");
  const start = lines.findIndex((line) => line.trimEnd().endsWith("{#notes}"));
  if (start < 0) return [];
  const bullets: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (line.startsWith("## ")) break;
    if (line.startsWith("- ")) bullets.push(line.slice(2).trim());
  }
  return bullets;
}

type Unit = { id: string; sourceText: string };

describe("chart-maker docs describe content-driven column detection (#1201)", () => {
  const page = readPage("en");
  const bullets = notesBullets(page);
  const notes = bullets.join("\n");

  test("no longer documents the removed fixed two-column contract", () => {
    expect(page).not.toContain("The first column is used as the category label");
    expect(page).not.toContain("Only two columns are used");
    expect(page).not.toContain("CSV files should have a header row");
  });

  test("names the value and label column rules", () => {
    expect(notes).toMatch(/value column is the rightmost column/i);
    expect(notes).toMatch(/label column is the leftmost column/i);
    expect(notes).toContain("more than half");
    expect(notes).toMatch(/every column is numeric/i);
  });

  test("covers single-column files and header detection", () => {
    expect(notes).toMatch(/single column of numbers/i);
    expect(notes).toMatch(/rows numbered 1, 2, 3/i);
    expect(notes).toMatch(/first row is treated as a header when none of its cells is a number/i);
  });

  test("lists every JSON shape the parser accepts", () => {
    expect(notes).toMatch(/array of objects/i);
    expect(notes).toMatch(/object of name to number/i);
    expect(notes).toContain('{"data": [...]}');
  });

  test("says display-formatted numbers are read as numbers", () => {
    expect(notes).toMatch(/written for display/i);
    expect(notes).toContain('"1,200"');
    expect(notes).toContain("$40");
    expect(notes).not.toMatch(/are not read as numbers/i);
  });

  test("keeps the configurable 100-point cap and the zero-or-greater rule", () => {
    expect(notes).toMatch(/100 data points/i);
    expect(notes).toContain("MAX_CHART_DATA_POINTS");
    expect(notes).toMatch(/zero or greater/i);
  });
});

describe("chart-maker docs stay in sync across locales (#1201)", () => {
  test("every locale carries a fresh translation of the page", async () => {
    const units: Unit[] = await docsAdapter.extract();
    const unit = units.find((u) => u.id === PAGE);
    if (!unit) throw new Error(`missing English unit ${PAGE}`);
    const sourceHash = hash(unit.sourceText);
    const englishBullets = notesBullets(readPage("en"));

    for (const locale of LOCALES) {
      const markdown = readPage(locale);
      expect(markdown, locale).not.toContain("Only two columns are used");
      expect(notesBullets(markdown), locale).toHaveLength(englishBullets.length);

      const stored = await docsAdapter.load(locale);
      const entry = stored.get(PAGE);
      expect(entry?.sourceHash, locale).toBe(sourceHash);
      expect(entry?.text, locale).not.toBe(unit.sourceText);
    }
  });
});
