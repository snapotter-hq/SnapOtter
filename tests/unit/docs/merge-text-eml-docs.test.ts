import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { SUPPORTED_LOCALES } from "../../../packages/shared/src/i18n/index.js";

// #5872: #5049 taught merge-text to accept .eml files, but the docs page still
// said email was unsupported, so the one place a user checks for input formats
// was wrong. Pin the flattening contract on the English page and keep every
// locale carrying the same header and attachment markers through re-translation.
const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const docsRoot = join(root, "apps/docs");
const page = "tools/files/merge-text.md";
const read = (locale: string) => readFileSync(join(docsRoot, locale, page), "utf8");

const LOCALES = SUPPORTED_LOCALES.map(({ code }) => code).filter((code) => code !== "en");

describe("merge-text docs describe .eml input (#5872)", () => {
  test("English page lists .eml and says messages are flattened", () => {
    const text = read("");
    expect(text).toContain("`.eml`");
    expect(text).not.toMatch(/not supported yet/);
    expect(text).toMatch(/flattened/);
    expect(text).toContain("`From`");
    expect(text).toContain("`To`");
    expect(text).toContain("`Date`");
    expect(text).toContain("`Subject`");
    expect(text).toContain("`Attachments`");
    expect(text).toMatch(/Attachment contents are not included/);
  });

  test("every locale keeps the header and attachment markers", () => {
    const missing: string[] = [];
    for (const locale of LOCALES) {
      const text = read(locale);
      if (!text.includes("`.eml`")) missing.push(`${locale}: .eml input`);
      for (const marker of ["`From`", "`To`", "`Date`", "`Subject`", "`Attachments`"]) {
        if (!text.includes(marker)) missing.push(`${locale}: ${marker}`);
      }
      if (!text.includes("`text/plain`")) missing.push(`${locale}: text/plain part`);
      if (!text.includes("merged.txt")) missing.push(`${locale}: merged.txt output`);
    }
    expect(missing).toEqual([]);
  });
});
