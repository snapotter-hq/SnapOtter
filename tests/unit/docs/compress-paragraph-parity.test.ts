// #5722: every locale's compress guide dropped the target-size paragraph that
// arrived with the English page in a47627a7d (#1294). The localized pages kept
// the English source hash, so i18n:check had nothing to flag, and structure
// counts (fences, inline code, links, placeholders) do not change when a prose
// paragraph disappears. Compare prose-block counts against English, the same
// way the deployment guide is pinned, so this page cannot drift again.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { SUPPORTED_LOCALES } from "../../../packages/shared/src/i18n/index.js";
import { countParagraphs } from "../../../scripts/i18n/lib/mask.mjs";

const DOCS_DIR = path.resolve(import.meta.dirname, "../../../apps/docs");
const PAGE = "tools/image/compress.md";

describe("compress guide paragraph parity (#5722)", () => {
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
