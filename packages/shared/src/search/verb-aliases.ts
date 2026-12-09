/**
 * Verb synonyms: a canonical task word -> the everyday words people type for
 * it. Format names already have their own table (`format-aliases.ts`); this is
 * the verb half, so "shrink" reaches the compress tools and "enlarge" reaches
 * resize even when a tool lists neither word.
 *
 * Keyed by locale so a language can carry its own table. The translated tables
 * only list the words the landing's search needs to canonicalize back to an
 * English task word; tool names and descriptions stay in their own locale and
 * are not translated through this table. Translated-name search in the app is
 * tracked in #5410.
 */
export type VerbAliasTable = Readonly<Record<string, readonly string[]>>;

/** English verbs. The canonical key is a word the tools themselves use. */
export const VERB_ALIASES: VerbAliasTable = {
  compress: ["shrink", "smaller", "reduce", "lighter", "downsize"],
  resize: ["enlarge", "bigger", "larger", "upscale"],
};

/**
 * Native words for a bare "compress" search (#5796). A page's translated name
 * ("Bild komprimieren", "圧縮") never equals the English keyword, so the
 * exact-keyword bonus can't fire and every compress tool ties. Canonicalizing
 * the query word here makes the native search rank like the English one.
 */
const LOCALIZED_VERB_ALIASES: Readonly<Record<string, VerbAliasTable>> = {
  de: {
    compress: ["komprimieren", "komprimiere", "komprimiert", "kompression"],
    // The German name says "zusammenführen", and people type "zusammenfügen"
    // for the same task (#5410). Both have to reach the English "merge" the
    // tools carry.
    merge: ["zusammenfügen", "zusammenführen", "zusammenfassen", "verbinden", "kombinieren"],
  },
  ja: { compress: ["圧縮", "圧縮する"] },
  fr: { compress: ["compresser", "comprimer", "compression"] },
  es: { compress: ["comprimir", "comprime", "compresión", "compresion"] },
};

const VERB_ALIASES_BY_LOCALE: Readonly<Record<string, VerbAliasTable>> = {
  en: VERB_ALIASES,
  ...LOCALIZED_VERB_ALIASES,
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
