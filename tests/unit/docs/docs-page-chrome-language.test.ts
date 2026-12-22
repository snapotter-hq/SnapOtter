// @vitest-environment node
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { en } from "../../../packages/shared/src/i18n/en.js";
import { SUPPORTED_LOCALES, TRANSLATION_LOADERS } from "../../../packages/shared/src/i18n/index.js";

// The localized docs pages had translated prose under English titles, section
// headings and table labels: about 13,600 headings and 10,600 table cells.
// i18n:check compares hashes, and the page validator skips headings because
// product names and quoted errors belong in English, so neither could see it.
// These rules only flag English the locale itself has a translation for.

const DOCS = join(process.cwd(), "apps", "docs");
const LOCALES = SUPPORTED_LOCALES.map((l) => l.code).filter((c) => c !== "en");

const read = (file: string) => readFileSync(file, "utf8").replace(/^```[\s\S]*?^```/gm, "");

function headingsByAnchor(text: string): Map<string, string> {
  const found = new Map<string, string>();
  for (const [, title, anchor] of text.matchAll(/^#{1,6} (.+?) \{#([^}]+)\}$/gm)) {
    found.set(anchor, title);
  }
  return found;
}

function localizedPages(locale: string): string[] {
  return readdirSync(join(DOCS, locale), { recursive: true, encoding: "utf8" }).filter(
    (file) => file.endsWith(".md") && existsSync(join(DOCS, file)),
  );
}

const tableRows = (text: string) =>
  text
    .split("\n")
    .filter((line) => line.startsWith("|"))
    .map((line) =>
      line
        .split(/(?<!\\)\|/)
        .slice(1, -1)
        .map((cell) => cell.trim()),
    );

const TOOL_PAGE = /^tools\/[^/]+\/([^/]+)\.md$/;
const enTools: Record<string, { name: string }> = en.tools;

describe.each(LOCALES)("docs page titles, headings and table labels in %s", (locale) => {
  const pages = localizedPages(locale);

  it("titles a tool page with a translated name when the app has one", async () => {
    const tools = (await TRANSLATION_LOADERS[locale]()).tools as Record<string, { name: string }>;
    const english = pages.filter((page) => {
      const toolId = page.match(TOOL_PAGE)?.[1];
      if (!toolId || !tools[toolId] || tools[toolId].name === enTools[toolId].name) return false;
      const title = (file: string) => read(file).match(/^# (.+)$/m)?.[1];
      return title(join(DOCS, locale, page)) === title(join(DOCS, page));
    });
    expect(english).toEqual([]);
  });

  it("does not leave a heading in English that the locale translates elsewhere", () => {
    const translated = new Set<string>();
    const english: Array<{ page: string; heading: string }> = [];
    for (const page of pages) {
      const local = headingsByAnchor(read(join(DOCS, locale, page)));
      for (const [anchor, heading] of headingsByAnchor(read(join(DOCS, page)))) {
        const own = local.get(anchor);
        if (own === undefined) continue;
        // A tool page's title is the app's name for the tool, checked above.
        if (TOOL_PAGE.test(page) && local.keys().next().value === anchor) continue;
        if (own === heading) english.push({ page, heading });
        else translated.add(heading);
      }
    }
    expect(english.filter(({ heading }) => translated.has(heading))).toEqual([]);
  });

  it("translates the parameter table labels and Yes/No cells", () => {
    const left = pages.flatMap((page) =>
      tableRows(read(join(DOCS, locale, page)))
        .filter((cells) => cells.some((cell) => /^(Required|Yes|No)$/.test(cell)))
        .map((cells) => `${page}: ${cells.join(" | ")}`),
    );
    // "No" is also the Spanish and Italian word.
    const own = locale === "es" || locale === "it" ? / (Required|Yes)( |$)/ : /./;
    expect(left.filter((row) => own.test(row))).toEqual([]);
  });
});

describe("Hindi docs", () => {
  it("ends sentences with the danda, not a full stop", () => {
    const stops = localizedPages("hi").flatMap((page) =>
      read(join(DOCS, "hi", page))
        .split("\n")
        .filter((line) => /[अ-ॣ]\.(\s|$)/u.test(line) && !/(उदा|सं|डॉ)\./.test(line))
        .map((line) => `${page}: ${line.slice(0, 80)}`),
    );
    expect(stops).toEqual([]);
  });
});

describe("docs sidebar", () => {
  it("links only to tools the app catalog can name, so every entry gets translated", () => {
    const config = readFileSync(join(DOCS, ".vitepress", "config.mts"), "utf8");
    const ids = [...config.matchAll(/link: "\/tools\/[^/"]+\/([^/"]+)"/g)].map((m) => m[1]);
    expect(ids.length).toBeGreaterThan(100);
    expect(ids.filter((id) => !enTools[id])).toEqual([]);
    expect(config).toContain("TOOL_NAMES[locale]?.[toolId]?.name");
  });
});
