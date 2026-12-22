// @vitest-environment jsdom
import type { InspectAnnot, InspectPage, PageRef } from "@snapotter/shared";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useCommentStore } from "../../../apps/web/src/components/pdf-editor/comment-store.js";
import { CommentsPanel } from "../../../apps/web/src/components/pdf-editor/panels/comments-panel.js";
import { cachedComments, collectComments } from "../../../apps/web/src/lib/pdf-editor/comments.js";
import { usePdfEditorStore } from "../../../apps/web/src/stores/pdf-editor-store.js";

if (!(globalThis as { CSS?: unknown }).CSS) {
  (globalThis as { CSS?: unknown }).CSS = { escape: (value: string) => value };
}

function annot(partial: Partial<InspectAnnot> & { xref: number; type: string }): InspectAnnot {
  return {
    rect: { x0: 10, y0: 10, x1: 50, y1: 30 },
    color: null,
    fill: null,
    opacity: 1,
    width: 1,
    dash: null,
    contents: "",
    author: "Ana",
    created: "",
    modified: "",
    rd: null,
    irtXref: null,
    state: null,
    appearance: null,
    ...partial,
  };
}

/** `count` highlights spread over pages, each with one reply. */
function inspectPages(count: number, pages: number): InspectPage[] {
  return Array.from({ length: pages }, (_, index) => {
    const annots: InspectAnnot[] = [];
    for (let i = index; i < count; i += pages) {
      annots.push(annot({ xref: 10 + 2 * i, type: "Highlight", contents: `Comment ${i}` }));
      annots.push(annot({ xref: 11 + 2 * i, type: "Text", irtXref: 10 + 2 * i, contents: "Ok" }));
    }
    return {
      index,
      rotation: 0,
      rect: { x0: 0, y0: 0, x1: 612, y1: 792 },
      mediabox: { x0: 0, y0: 0, x1: 612, y1: 792 },
      cropbox: { x0: 0, y0: 0, x1: 612, y1: 792 },
      transform: [1, 0, 0, -1, 0, 792],
      label: "",
      spans: [],
      widgets: [],
      annots,
      links: [],
    } as InspectPage;
  });
}

function open(count: number, pages = 20) {
  const refs: PageRef[] = Array.from({ length: pages }, (_, index) => ({
    id: `p${index}`,
    kind: "source",
    source: "base",
    index,
    rotate: 0,
    cropBox: null,
  }));
  usePdfEditorStore.getState().openSession({
    session: { id: "s", filename: "a.pdf", fileId: null },
    inspectDocument: null,
    pages: refs,
    inspectPages: inspectPages(count, pages),
  });
}

beforeEach(() => useCommentStore.getState().reset());
afterEach(cleanup);

describe("comment list performance", () => {
  it("collects 2000 annotations with replies quickly and caches the result", () => {
    // One page holds them all: the worst case for matching replies to parents.
    open(2000, 1);
    const { doc, inspect } = usePdfEditorStore.getState();
    const start = performance.now();
    const entries = collectComments(doc, inspect.pages, "admin");
    const elapsed = performance.now() - start;
    expect(entries).toHaveLength(2000);
    expect(entries.every((e) => e.replies.length === 1)).toBe(true);
    // Indexing replies by parent keeps this linear; the quadratic scan took seconds.
    expect(elapsed).toBeLessThan(100);
    const first = cachedComments(doc, inspect.pages, "admin");
    expect(cachedComments(doc, inspect.pages, "admin")).toBe(first);
    expect(cachedComments({ ...doc, objects: [...doc.objects] }, inspect.pages, "admin")).not.toBe(
      first,
    );
  });

  it("renders only the rows in view for a long list", () => {
    open(2000);
    render(<CommentsPanel onSelectPage={() => {}} />);
    expect(screen.getByTestId("pe-comments-list").dataset.windowed).toBe("true");
    const items = screen.getAllByTestId("pe-comment-item").length;
    expect(items).toBeGreaterThan(0);
    expect(items).toBeLessThan(60);
  });

  it("renders a short list whole", () => {
    open(30, 3);
    render(<CommentsPanel onSelectPage={() => {}} />);
    expect(screen.getByTestId("pe-comments-list").dataset.windowed).toBeUndefined();
    expect(screen.getAllByTestId("pe-comment-item")).toHaveLength(30);
  });
});

describe("comment list focus and announcements", () => {
  it("returns focus to the item a thread was opened from", () => {
    open(5, 1);
    render(<CommentsPanel onSelectPage={() => {}} />);
    const item = screen.getAllByTestId("pe-comment-item")[2];
    const key = item.dataset.key;
    fireEvent.click(item);
    const back = screen.getByTestId("pe-comment-thread-back");
    expect(document.activeElement).toBe(back);
    fireEvent.click(back);
    expect((document.activeElement as HTMLElement).dataset.key).toBe(key);
  });

  it("announces added and removed comments politely", () => {
    open(2, 1);
    render(<CommentsPanel onSelectPage={() => {}} />);
    const announcer = screen.getByTestId("pe-comments-announcer");
    expect(announcer.getAttribute("aria-live")).toBe("polite");
    act(() => {
      usePdfEditorStore.getState().addObject({
        id: "n1",
        pageId: "p0",
        type: "note",
        point: { x: 1, y: 1 },
        color: "#ffd400",
        icon: "Comment",
      });
    });
    expect(announcer.textContent).toBe("Comment added");
    act(() => usePdfEditorStore.getState().removeObjects(["n1"]));
    expect(announcer.textContent).toBe("Comment removed");
  });

  it("labels the filters and names the 'all' options", () => {
    open(2, 1);
    render(<CommentsPanel onSelectPage={() => {}} />);
    const kind = screen.getByTestId("pe-comments-filter-kind");
    expect(kind.getAttribute("aria-label")).toBe("Filter by type");
    expect(kind.querySelector("option[value=all]")?.textContent).toBe("All types");
    expect(
      screen.getByTestId("pe-comments-filter-author").querySelector("option[value=all]")
        ?.textContent,
    ).toBe("All authors");
    expect(
      screen.getByTestId("pe-comments-filter-status").querySelector("option[value=all]")
        ?.textContent,
    ).toBe("All statuses");
  });
});
