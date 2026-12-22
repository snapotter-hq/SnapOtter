import type { InspectPage, PageRef } from "@snapotter/shared";

/**
 * Inspect data for source pages, keyed by `inspectKey(source, index)`: the
 * base PDF and every inserted PDF number their pages from 0, so the index
 * alone would mix them up.
 */
export type InspectPages = ReadonlyMap<string, InspectPage>;

/** `source` is "base" or an inserted PDF's asset id, as in a source PageRef. */
export function inspectKey(source: string, index: number): string {
  return `${source}:${index}`;
}

/** The inspect page a page ref shows, or undefined for blank and image pages and pages not inspected yet. */
export function inspectForRef(
  ref: PageRef | undefined,
  pages: InspectPages,
): InspectPage | undefined {
  return ref?.kind === "source" ? pages.get(inspectKey(ref.source, ref.index)) : undefined;
}

/** The base PDF's inspect page `index`. */
export function baseInspectPage(pages: InspectPages, index: number): InspectPage | undefined {
  return pages.get(inspectKey("base", index));
}

/** `pages` with every page of `source` dropped and `next` in their place. */
export function replaceSourcePages(
  pages: InspectPages,
  source: string,
  next: readonly InspectPage[],
): InspectPages {
  const prefix = `${source}:`;
  const out = new Map<string, InspectPage>();
  for (const [key, page] of pages) if (!key.startsWith(prefix)) out.set(key, page);
  for (const page of next) out.set(inspectKey(source, page.index), page);
  return out;
}
