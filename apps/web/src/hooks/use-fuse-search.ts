import type { Tool, TranslationKeys } from "@snapotter/shared";
import {
  filterRelevantTools,
  normalizeSearchQuery,
  preferGeneralToolsForBareModality,
  withConverterFallback,
} from "@snapotter/shared";
import type { IFuseOptions } from "fuse.js";
import Fuse from "fuse.js";
import { useMemo } from "react";
import { getToolDescription, getToolName } from "@/lib/tool-i18n";

// Exported so tests exercise the real ranking config instead of a copy that
// can drift out of sync with production (which would give false green).
export const FUSE_OPTIONS: IFuseOptions<Tool> = {
  keys: [
    { name: "name", weight: 0.35 },
    { name: "keywords", weight: 0.3 },
    { name: "description", weight: 0.25 },
    { name: "modality", weight: 0.15 },
    { name: "id", weight: 0.15 },
    { name: "category", weight: 0.1 },
  ],
  threshold: 0.45,
  ignoreLocation: true,
  minMatchCharLength: 2,
};

/**
 * The list Fuse indexes: the English metadata plus the active locale's
 * translated name and description (#5410). A German query only matched English
 * tool fields before, so "PDF Zusammenfügen" found nothing even though the
 * translated name sits in the locale file.
 *
 * The translated text rides on `keywords`, which `filterRelevantTools` already
 * reads, so the per-word relevance rules work in either language without a
 * second corpus. Its keyword weight sits below `name`, so an English query
 * ranks as it did. `en` returns the same array, since the English strings are
 * already indexed under their own weights.
 */
export function localizeToolSearchText(
  tools: readonly Tool[],
  locale: string,
  t: TranslationKeys,
): readonly Tool[] {
  if (locale === "en") return tools;
  return tools.map((tool) => {
    const translated = [getToolName(t, tool.id, ""), getToolDescription(t, tool.id, "")].filter(
      (text) => text.length > 0 && text !== tool.name && text !== tool.description,
    );
    if (translated.length === 0) return tool;
    return { ...tool, keywords: [...(tool.keywords ?? []), ...translated] };
  });
}

/**
 * Fuse hits in ranked order. A translated UI runs the raw query first: the
 * translated name is what the person typed, so it should outrank a tool that
 * only carries the canonical English verb inside a keyword (#5410). The
 * canonical query runs too, so an English or mixed-language query still
 * matches. The English UI keeps its single, unchanged pass.
 */
function rankedHits(fuse: Fuse<Tool>, query: string, normalized: string, locale: string): Tool[] {
  const canonical = normalized || query;
  const passes = locale === "en" ? [canonical] : [query, canonical];
  const seen = new Set<string>();
  const hits: Tool[] = [];
  for (const pass of passes) {
    for (const { item } of fuse.search(pass)) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      hits.push(item);
    }
  }
  return hits;
}

/**
 * The ranking behind useFuseSearch, exported so tests run the shipped pipeline.
 * Hits that don't contain every query word are dropped so a query with no real
 * match reaches the empty state, and an "x to y" query no preset handles leads
 * with the modality's converter (#4818). `locale` canonicalizes a native task
 * word and requires it against the localized index (#5410).
 */
export function searchToolList(
  fuse: Fuse<Tool>,
  tools: readonly Tool[],
  query: string,
  locale = "en",
): Tool[] {
  const normalized = normalizeSearchQuery(query, locale);
  const hits = rankedHits(fuse, query, normalized, locale);
  const relevant = withConverterFallback(
    query,
    filterRelevantTools(query, hits, [], locale),
    tools,
  );
  return preferGeneralToolsForBareModality(query, relevant, (tool) => tool, locale);
}

/**
 * Wraps a tool list with Fuse.js fuzzy search.
 * Returns all tools when query is empty; ranked fuzzy results otherwise.
 * Queries are normalized (synonyms, compact forms like "jpg2png", filler
 * stripping) before searching, falling back to the raw query when
 * normalization yields an empty string. `locale` and `t` add the UI's
 * translated tool names to the index, so a non-English query finds its tool.
 */
export function useFuseSearch(
  tools: Tool[],
  query: string,
  locale = "en",
  t?: TranslationKeys,
): Tool[] {
  const indexed = useMemo(
    () => (t ? localizeToolSearchText(tools, locale, t) : tools),
    [tools, locale, t],
  );
  const fuse = useMemo(() => new Fuse(indexed, FUSE_OPTIONS), [indexed]);

  return useMemo(() => {
    if (!query) return tools;
    return searchToolList(fuse, indexed, query, locale);
  }, [fuse, indexed, locale, query, tools]);
}
