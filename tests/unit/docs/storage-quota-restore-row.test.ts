import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { adapter as docsAdapter } from "../../../scripts/i18n/adapters/docs-md.mjs";
import { collectPending } from "../../../scripts/i18n/core.mjs";
import { hash } from "../../../scripts/i18n/lib/hash.mjs";
import { localeCodes } from "../../../scripts/i18n/lib/shared-i18n.mjs";

// #6198: POST /api/v1/files/restore answers 413 with STORAGE_QUOTA_EXCEEDED when
// charging a trashed file's bytes back would put its owner over quota, so the
// catalog row cannot describe the code as a save-only failure.
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const PAGE = "api/errors.md";
const LOCALES: string[] = localeCodes().filter((c: string) => c !== "en");

type Unit = { id: string; sourceText: string };

/** The meaning and remedy cells of a catalog row, or undefined when absent. */
function rowMeaning(relative: string): { meaning: string; fix: string } | undefined {
  const line = readFileSync(join(ROOT, relative), "utf8")
    .split("\n")
    .find((entry) => entry.startsWith("| `STORAGE_QUOTA_EXCEEDED` |"));
  if (line === undefined) return undefined;
  const cells = line
    .split("|")
    .slice(2, 6)
    .map((cell) => cell.trim());
  return { meaning: cells[1], fix: cells[2] };
}

describe("STORAGE_QUOTA_EXCEEDED row covers restore (#6198)", () => {
  it("names saving and restoring in the English meaning", () => {
    const cells = rowMeaning("apps/docs/api/errors.md");
    expect(cells).toBeDefined();
    expect(cells?.meaning).toMatch(/saving/i);
    expect(cells?.meaning).toMatch(/restor/i);
    expect(cells?.meaning).toMatch(/quota/i);
    expect(cells?.fix.length).toBeGreaterThan(0);
  });

  it.each(LOCALES)("keeps the row translated and stamped in %s", async (locale: string) => {
    const units: Unit[] = (await docsAdapter.extract()).filter((u: Unit) => u.id === PAGE);
    expect(units).toHaveLength(1);
    const stored = await docsAdapter.load(locale);
    const entry = stored.get(PAGE);
    expect(["human", "machine"]).toContain(entry?.provenance);
    // A machine page whose body was edited without restamping trips i18n:check,
    // so pin the output hash whenever the page is machine-owned.
    if (entry?.provenance === "machine") {
      expect(hash(entry.text)).toBe(entry.outputHash);
    }
    const cells = rowMeaning(`apps/docs/${locale}/${PAGE}`);
    expect(cells).toBeDefined();
    expect(cells?.meaning.length).toBeGreaterThan(0);
    expect(cells?.fix.length).toBeGreaterThan(0);
    expect(cells?.meaning).not.toBe(rowMeaning("apps/docs/api/errors.md")?.meaning);
    const { pending, stats } = collectPending(units, stored);
    expect(pending).toEqual([]);
    expect(stats.stale).toBe(0);
    expect(entry?.sourceHash).toBe(hash(units[0].sourceText));
  });
});
