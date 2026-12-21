interface SitemapItem {
  url: string;
  links?: unknown[];
}

// VitePress leaves each locale group's alternate links attached to the
// surviving English item after transformItems filters the translated URLs.
// The sitemap stream then emits those links as xhtml:link alternates, which
// contradicts the noindex policy on the translated trees.
export function stripTranslatedSitemapItems<T extends SitemapItem>(
  items: T[],
  translatedPrefix: RegExp,
): T[] {
  return items
    .filter((item) => !translatedPrefix.test(item.url))
    .map((item) => (item.links?.length ? { ...item, links: [] } : item));
}
