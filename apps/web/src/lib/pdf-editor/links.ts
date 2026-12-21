import {
  type EditObject,
  editObjectSchema,
  type InspectLink,
  type InspectPage,
  type PageRef,
} from "@snapotter/shared";

type LinkObject = Extract<EditObject, { type: "link" }>;
export type LinkTarget = LinkObject["target"];

const SCHEME = /^[a-z][a-z0-9+.-]*:/i;
const EMAIL = /^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/;

/** Whether the server's link schema takes this URL (http(s) with a host, or mailto). */
export function isAcceptedLinkUrl(url: string): boolean {
  return editObjectSchema.safeParse({
    id: "check",
    pageId: "check",
    type: "link",
    rect: { x0: 0, y0: 0, x1: 1, y1: 1 },
    target: { kind: "url", url },
  }).success;
}

/**
 * What the user typed as a link address, completed the way a browser's
 * address bar would (`example.com` -> `https://example.com`, an email address
 * -> `mailto:`), or null when the server would refuse it.
 */
export function normalizeLinkUrl(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  let url = trimmed;
  if (!SCHEME.test(trimmed) || /^[^:]+:\d+(\/|$)/.test(trimmed)) {
    url = EMAIL.test(trimmed) ? `mailto:${trimmed}` : `https://${trimmed}`;
  }
  return isAcceptedLinkUrl(url) ? url : null;
}

/** The document page an existing link jumps to, if that page is still in the document. */
export function existingLinkTargetPageId(
  pages: readonly PageRef[],
  link: InspectLink,
): string | null {
  if (link.kind !== "goto" || link.page === undefined) return null;
  const page = pages.find(
    (p) => p.kind === "source" && p.source === "base" && p.index === link.page,
  );
  return page?.id ?? null;
}

/** An existing link's target as an edit target, or null when it cannot be expressed. */
export function existingLinkTarget(
  pages: readonly PageRef[],
  link: InspectLink,
): LinkTarget | null {
  if (link.kind === "uri" && link.uri && isAcceptedLinkUrl(link.uri)) {
    return { kind: "url", url: link.uri };
  }
  const pageId = existingLinkTargetPageId(pages, link);
  return pageId ? { kind: "page", pageId } : null;
}

/**
 * The page's links from the original PDF that no edit replaces or deletes.
 * Links of inserted PDFs and blank pages are not inspected, so they have none.
 */
export function existingLinks(
  pageRef: PageRef,
  inspectPage: InspectPage | undefined,
  objects: readonly EditObject[],
): InspectLink[] {
  if (!inspectPage || pageRef.kind !== "source" || pageRef.source !== "base") return [];
  const superseded = new Set<number>();
  for (const object of objects) {
    if (object.pageId !== pageRef.id) continue;
    if (object.type === "link" && object.replacesXref !== undefined) {
      superseded.add(object.replacesXref);
    }
    if (object.type === "annotDelete") superseded.add(object.xref);
  }
  return inspectPage.links.filter((link) => !superseded.has(link.xref));
}
