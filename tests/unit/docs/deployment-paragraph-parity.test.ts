// #5715: the stale-docs refresh in #4447 imported a Thai deployment guide that
// dropped a whole prose paragraph. Structure counts (fences, inline code, links,
// placeholders) do not change when a sentence disappears, and i18n:check only
// compares source hashes, so nothing caught it. Compare prose-block counts
// against English so a dropped or invented paragraph fails the suite.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { SUPPORTED_LOCALES } from "../../../packages/shared/src/i18n/index.js";
import { countParagraphs } from "../../../scripts/i18n/lib/mask.mjs";

const DOCS_DIR = path.resolve(import.meta.dirname, "../../../apps/docs");
const PAGE = "guide/deployment.md";

describe("deployment guide paragraph parity (#5715)", () => {
  it("keeps every locale's paragraph structure in step with English", () => {
    const english = readFileSync(path.join(DOCS_DIR, PAGE), "utf8");
    const expected = countParagraphs(english);

    for (const { code } of SUPPORTED_LOCALES) {
      if (code === "en") continue;
      const localized = readFileSync(path.join(DOCS_DIR, code, PAGE), "utf8");
      expect(countParagraphs(localized), `${code}/${PAGE} dropped or added a paragraph`).toBe(
        expected,
      );
    }
  });
});
