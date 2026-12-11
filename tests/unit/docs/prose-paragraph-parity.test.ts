// #5785: every locale's SAML guide put `### Google Workspace` directly under the
// closing `:::` of the Entra ID tip container, so VitePress rendered the heading
// as part of the container block. The translated unit was valid when the adapter
// checked it; the blank line was lost when the page was written, and structure
// counts (fences, inline code, links, placeholders) cannot see a block boundary.
// Compare prose-block and heading counts for every root docs page in every
// locale against English, so a glued heading or a dropped paragraph fails here
// instead of shipping. Frontmatter is stripped first: localized pages quote and
// pad their frontmatter differently, and that is not prose.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { SUPPORTED_LOCALES } from "../../../packages/shared/src/i18n/index.js";
import { segmentFences, splitFrontmatter } from "../../../scripts/i18n/lib/docs-md-text.mjs";
import { countParagraphs } from "../../../scripts/i18n/lib/mask.mjs";

const DOCS_DIR = path.resolve(import.meta.dirname, "../../../apps/docs");
const LOCALE_CODES = new Set(
  SUPPORTED_LOCALES.map(({ code }) => code).filter((code) => code !== "en"),
);
const SKIP_DIRS = new Set(["node_modules", ".vitepress", "public", ...LOCALE_CODES]);

function rootPages(dir: string): string[] {
  const pages: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      pages.push(...rootPages(abs));
    } else if (entry.name.endsWith(".md")) {
      pages.push(path.relative(DOCS_DIR, abs).split(path.sep).join("/"));
    }
  }
  return pages.sort();
}

function headingCount(body: string): number {
  const prose = segmentFences(body)
    .filter((segment: { code: boolean }) => !segment.code)
    .map((segment: { text: string }) => segment.text)
    .join("");
  return prose.match(/^#{1,6}[ \t]+\S/gm)?.length ?? 0;
}

describe("docs prose structure parity (#5785)", () => {
  it("keeps every locale's paragraph and heading structure in step with English", () => {
    const drift: string[] = [];
    for (const page of rootPages(DOCS_DIR)) {
      const english = splitFrontmatter(readFileSync(path.join(DOCS_DIR, page), "utf8")).body;
      const expectedParagraphs = countParagraphs(english);
      const expectedHeadings = headingCount(english);

      for (const { code } of SUPPORTED_LOCALES) {
        if (code === "en") continue;
        let localized: string;
        try {
          localized = readFileSync(path.join(DOCS_DIR, code, page), "utf8");
        } catch {
          continue; // a missing translation is the i18n gate's problem, not a structure drift
        }
        const body = splitFrontmatter(localized).body;
        const paragraphs = countParagraphs(body);
        const headings = headingCount(body);
        if (paragraphs !== expectedParagraphs) {
          drift.push(
            `${code}/${page}: ${paragraphs} prose blocks vs English ${expectedParagraphs}`,
          );
        }
        if (headings !== expectedHeadings) {
          drift.push(`${code}/${page}: ${headings} headings vs English ${expectedHeadings}`);
        }
      }
    }
    expect(drift, "localized docs drifted from English structure").toEqual([]);
  });
});
