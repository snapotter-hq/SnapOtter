// @vitest-environment jsdom
import type { EditObject, PageRef } from "@snapotter/shared";
import { emptyEditDocument } from "@snapotter/shared";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Counts how often a proxy or renderer builds a path: once per render of an object.
const calls = vi.hoisted(() => ({ ids: [] as string[] }));
vi.mock("../../../apps/web/src/lib/pdf-editor/hit-test.js", async (importOriginal) => {
  const real =
    await importOriginal<typeof import("../../../apps/web/src/lib/pdf-editor/hit-test.js")>();
  return {
    ...real,
    objectShape: (object: EditObject) => {
      calls.ids.push(object.id);
      return real.objectShape(object);
    },
  };
});

const { ObjectLayer } = await import("../../../apps/web/src/components/pdf-editor/object-layer.js");
const { PageGeometryProvider } = await import(
  "../../../apps/web/src/components/pdf-editor/page-geometry-context.js"
);
const { useSelectionOverlay } = await import(
  "../../../apps/web/src/components/pdf-editor/selection-overlay-store.js"
);
const { usePdfEditorStore } = await import("../../../apps/web/src/stores/pdf-editor-store.js");

const COUNT = 2000;

function whiteout(i: number, pageId: string): EditObject {
  const x = (i % 50) * 12;
  const y = Math.floor(i / 50) * 12;
  return {
    id: `${pageId}-w${i}`,
    pageId,
    type: "whiteout",
    rect: { x0: x, y0: y, x1: x + 10, y1: y + 10 },
    color: "#ffffff",
  } as EditObject;
}

function geometry(pageId: string, pageIndex: number) {
  return {
    pageId,
    pageIndex,
    width: 612,
    height: 792,
    scale: 1,
    rotation: 0 as const,
    uToViewport: [1, 0, 0, 1, 0, 0] as [number, number, number, number, number, number],
    viewportToU: [1, 0, 0, 1, 0, 0] as [number, number, number, number, number, number],
  };
}

beforeEach(() => {
  const pages: PageRef[] = ["p1", "p2"].map((id) => ({
    id,
    kind: "blank",
    width: 612,
    height: 792,
    rotate: 0,
    cropBox: null,
  }));
  const store = usePdfEditorStore.getState();
  store.closeSession();
  store.openSession({
    session: { id: "s", filename: "a.pdf", fileId: null },
    inspectDocument: null,
    pages,
  });
  const objects = [
    ...Array.from({ length: COUNT }, (_, i) => whiteout(i, "p1")),
    ...Array.from({ length: 10 }, (_, i) => whiteout(i, "p2")),
  ];
  store.loadDocument({ ...emptyEditDocument(pages), objects });
  useSelectionOverlay.getState().reset();
});
afterEach(cleanup);

describe("ObjectLayer with 2000 objects", () => {
  it("re-renders only the dragged object while a preview moves", () => {
    const g1 = geometry("p1", 0);
    const g2 = geometry("p2", 1);
    render(
      <>
        <PageGeometryProvider value={g1}>
          <ObjectLayer />
        </PageGeometryProvider>
        <PageGeometryProvider value={g2}>
          <ObjectLayer />
        </PageGeometryProvider>
      </>,
    );
    act(() => usePdfEditorStore.getState().select(["p1-w7"]));
    const dragged = whiteout(7, "p1");
    calls.ids = [];
    for (let step = 1; step <= 5; step++) {
      act(() =>
        useSelectionOverlay.getState().setPreview([
          {
            ...dragged,
            rect: { x0: 84 + step, y0: 0, x1: 94 + step, y1: 10 },
          } as EditObject,
        ]),
      );
    }
    act(() => useSelectionOverlay.getState().setPreview(null));
    // The dragged object's renderer, proxy and frame may rebuild; nothing else may.
    expect(new Set(calls.ids)).toEqual(new Set(["p1-w7"]));
    expect(calls.ids.length).toBeLessThanOrEqual(6 * 4);
  });
});
