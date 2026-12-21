import type { EditObject, InspectPage, PageRef } from "@snapotter/shared";
import { describe, expect, it } from "vitest";
import {
  existingLinks,
  existingLinkTarget,
  isAcceptedLinkUrl,
  normalizeLinkUrl,
} from "../../../apps/web/src/lib/pdf-editor/links.js";

describe("link addresses", () => {
  it("accepts what the server accepts", () => {
    expect(isAcceptedLinkUrl("https://example.com/a?b=1")).toBe(true);
    expect(isAcceptedLinkUrl("mailto:someone@example.com")).toBe(true);
    expect(isAcceptedLinkUrl("javascript:alert(1)")).toBe(false);
    expect(isAcceptedLinkUrl("file:///etc/passwd")).toBe(false);
    expect(isAcceptedLinkUrl("https://exa mple.com")).toBe(false);
  });

  it("completes bare addresses the way an address bar would", () => {
    expect(normalizeLinkUrl("  example.com/docs ")).toBe("https://example.com/docs");
    expect(normalizeLinkUrl("someone@example.com")).toBe("mailto:someone@example.com");
    expect(normalizeLinkUrl("localhost:8080/x")).toBe("https://localhost:8080/x");
    expect(normalizeLinkUrl("http://example.com")).toBe("http://example.com");
  });

  it("refuses what the server would refuse", () => {
    expect(normalizeLinkUrl("")).toBeNull();
    expect(normalizeLinkUrl("javascript:alert(1)")).toBeNull();
    expect(normalizeLinkUrl("ftp://example.com")).toBeNull();
    expect(normalizeLinkUrl("mailto:")).toBeNull();
  });
});

const pages: PageRef[] = [
  { id: "a", kind: "source", source: "base", index: 0, rotate: 0, cropBox: null },
  { id: "b", kind: "source", source: "base", index: 2, rotate: 0, cropBox: null },
];

const inspectPage = {
  index: 0,
  links: [
    { xref: 10, rect: { x0: 0, y0: 0, x1: 10, y1: 10 }, kind: "uri", uri: "https://x.test" },
    { xref: 11, rect: { x0: 0, y0: 20, x1: 10, y1: 30 }, kind: "goto", page: 2 },
    { xref: 12, rect: { x0: 0, y0: 40, x1: 10, y1: 50 }, kind: "goto", page: 1 },
  ],
} as unknown as InspectPage;

describe("existing links", () => {
  it("maps targets onto the document's pages", () => {
    expect(existingLinkTarget(pages, inspectPage.links[0])).toEqual({
      kind: "url",
      url: "https://x.test",
    });
    expect(existingLinkTarget(pages, inspectPage.links[1])).toEqual({ kind: "page", pageId: "b" });
    // Source page 1 was deleted from the document.
    expect(existingLinkTarget(pages, inspectPage.links[2])).toBeNull();
  });

  it("hides links an edit replaces or deletes", () => {
    const objects = [
      {
        id: "l",
        pageId: "a",
        type: "link",
        rect: { x0: 0, y0: 0, x1: 10, y1: 10 },
        target: { kind: "url", url: "https://y.test" },
        replacesXref: 10,
      },
      { id: "d", pageId: "a", type: "annotDelete", xref: 12 },
      // On another page: does not touch page a.
      { id: "o", pageId: "b", type: "annotDelete", xref: 11 },
    ] as EditObject[];
    expect(existingLinks(pages[0], inspectPage, objects).map((l) => l.xref)).toEqual([11]);
  });

  it("has none for pages that are not from the opened PDF", () => {
    const blank: PageRef = {
      id: "z",
      kind: "blank",
      width: 612,
      height: 792,
      rotate: 0,
      cropBox: null,
    };
    expect(existingLinks(blank, inspectPage, [])).toEqual([]);
    expect(existingLinks(pages[0], undefined, [])).toEqual([]);
  });
});
