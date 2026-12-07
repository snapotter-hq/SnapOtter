/**
 * Verb synonyms: a canonical task word -> the everyday words people type for
 * it. Format names already have their own table (`format-aliases.ts`); this is
 * the verb half, so "shrink" reaches the compress tools and "enlarge" reaches
 * resize even when a tool lists neither word.
 *
 * Keyed by locale so a language can add its own table later without reshaping
 * this one. Only English is populated today; translated-name search is tracked
 * in #5410.
 */
export type VerbAliasTable = Readonly<Record<string, readonly string[]>>;

/** English verbs. The canonical key is a word the tools themselves use. */
export const VERB_ALIASES: VerbAliasTable = {
  compress: ["shrink", "smaller", "reduce", "lighter", "downsize"],
  resize: ["enlarge", "bigger", "larger", "upscale"],
};

const VERB_ALIASES_BY_LOCALE: Readonly<Record<string, VerbAliasTable>> = {
  en: VERB_ALIASES,
};

const reverseCache = new Map<string, Map<string, string>>();

function reverseTable(locale: string): Map<string, string> {
  let table = reverseCache.get(locale);
  if (!table) {
    table = new Map();
    for (const [canonical, aliases] of Object.entries(VERB_ALIASES_BY_LOCALE[locale] ?? {})) {
      for (const alias of aliases) table.set(alias, canonical);
    }
    reverseCache.set(locale, table);
  }
  return table;
}

/** The canonical verb for a synonym in `locale`, or undefined if it has none. */
export function verbAliasFor(token: string, locale = "en"): string | undefined {
  return reverseTable(locale).get(token);
}
