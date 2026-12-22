import {
  type EditObject,
  editDocumentSchema,
  type InspectPage,
  type PageRef,
} from "@snapotter/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { newId } from "../../../apps/web/src/lib/pdf-editor/ids.js";
import {
  MAX_ZOOM,
  MIN_ZOOM,
  selectObjectsByPage,
  usePdfEditorStore,
} from "../../../apps/web/src/stores/pdf-editor-store.js";

const store = usePdfEditorStore;

function sourcePages(n: number): PageRef[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `pg${i + 1}`,
    kind: "source" as const,
    source: "base",
    index: i,
    rotate: 0 as const,
    cropBox: null,
  }));
}

function whiteout(id: string, pageId: string): EditObject {
  return {
    id,
    pageId,
    type: "whiteout",
    rect: { x0: 0, y0: 0, x1: 10, y1: 10 },
    color: "#ffffff",
  } as EditObject;
}

function open(pages = 3) {
  store.getState().openSession({
    session: { id: "s1", filename: "a.pdf", fileId: null },
    inspectDocument: null,
    pages: sourcePages(pages),
  });
}

beforeEach(() => {
  store.getState().closeSession();
  vi.useRealTimers();
});

describe("pdf editor store", () => {
  it("opens a session with a clean, valid document", () => {
    open();
    const s = store.getState();
    expect(s.session?.id).toBe("s1");
    expect(s.dirty).toBe(false);
    expect(s.canUndo).toBe(false);
    expect(editDocumentSchema.safeParse(s.doc).success).toBe(true);
  });

  it("add, update and remove round-trip through undo and redo, and dirty follows history", () => {
    open();
    const s = () => store.getState();
    s().addObject(whiteout("a", "pg1"), { select: true });
    expect(s().selection).toEqual(["a"]);
    expect(s().dirty).toBe(true);
    s().updateObject("a", { color: "#ff0000" } as never);
    s().removeObjects(["a"]);
    expect(s().doc.objects).toEqual([]);
    expect(s().selection).toEqual([]);

    s().undo();
    expect(s().doc.objects).toHaveLength(1);
    s().undo();
    expect((s().doc.objects[0] as { color: string }).color).toBe("#ffffff");
    s().undo();
    expect(s().doc.objects).toEqual([]);
    expect(s().dirty).toBe(false);
    expect(s().canUndo).toBe(false);
    expect(s().canRedo).toBe(true);
    s().redo();
    s().redo();
    s().redo();
    expect(s().doc.objects).toEqual([]);
    expect(s().canRedo).toBe(false);
    expect(s().dirty).toBe(true);
  });

  it("coalesces rapid updates with the same key into one undo step", () => {
    vi.useFakeTimers();
    vi.setSystemTime(10_000);
    open();
    const s = () => store.getState();
    s().addObject(whiteout("a", "pg1"));
    for (const x of [1, 2, 3, 4]) {
      s().updateObject("a", { rect: { x0: x, y0: 0, x1: x + 10, y1: 10 } } as never, {
        coalesceKey: "drag:a",
      });
      vi.advanceTimersByTime(100);
    }
    s().undo();
    expect((s().doc.objects[0] as { rect: { x0: number } }).rect.x0).toBe(0);
    s().undo();
    expect(s().doc.objects).toEqual([]);
  });

  it("history survives markSaved: undo after a save works and makes dirty true", () => {
    open();
    const s = () => store.getState();
    s().addObject(whiteout("a", "pg1"));
    s().markSaved({ downloadUrl: "/x", savedFileId: null, warnings: [] });
    expect(s().dirty).toBe(false);
    expect(s().lastSave?.downloadUrl).toBe("/x");
    expect(s().canUndo).toBe(true);
    s().undo();
    expect(s().doc.objects).toEqual([]);
    expect(s().dirty).toBe(true);
    s().redo();
    expect(s().dirty).toBe(false);
  });

  it("undoes a page reorder", () => {
    open();
    const s = () => store.getState();
    s().movePages(["pg3"], 0);
    expect(s().doc.pages.map((p) => p.id)).toEqual(["pg3", "pg1", "pg2"]);
    s().undo();
    expect(s().doc.pages.map((p) => p.id)).toEqual(["pg1", "pg2", "pg3"]);
  });

  it("removing a page removes its objects and undo restores both", () => {
    open();
    const s = () => store.getState();
    s().addObjects([whiteout("a", "pg1"), whiteout("b", "pg2"), whiteout("c", "pg2")]);
    s().select(["b", "a"]);
    s().removePages(["pg2"]);
    expect(s().doc.pages.map((p) => p.id)).toEqual(["pg1", "pg3"]);
    expect(s().doc.objects.map((o) => o.id)).toEqual(["a"]);
    expect(s().selection).toEqual(["a"]);
    expect(editDocumentSchema.safeParse(s().doc).success).toBe(true);
    s().undo();
    expect(s().doc.pages.map((p) => p.id)).toEqual(["pg1", "pg2", "pg3"]);
    expect(s().doc.objects.map((o) => o.id)).toEqual(["a", "b", "c"]);
  });

  it("updates document ops and export options through history", () => {
    open();
    const s = () => store.getState();
    s().updateDocumentOps({ metadata: { title: "T", author: "", subject: "", keywords: "" } });
    s().updateExport({ flatten: true });
    expect(s().doc.document.metadata?.title).toBe("T");
    expect(s().doc.export.flatten).toBe(true);
    s().undo();
    expect(s().doc.export.flatten).toBe(false);
    s().undo();
    expect(s().doc.document.metadata).toBeNull();
  });

  it("rejects objects on unknown pages without touching history", () => {
    open();
    expect(() => store.getState().addObject(whiteout("a", "nope"))).toThrow(/unknown page/);
    expect(store.getState().canUndo).toBe(false);
  });

  it("keeps view state out of history and clamps zoom", () => {
    open();
    const s = () => store.getState();
    s().setTool("textBox");
    s().setZoom(100);
    expect(s().zoom).toBe(MAX_ZOOM);
    s().setZoom(0);
    expect(s().zoom).toBe(MIN_ZOOM);
    s().setLayout("twoUp");
    s().setPanels({ left: "outline" });
    s().setToolOptions({ size: 12 });
    s().setToolOptions({ color: "#000000" });
    expect(s().toolOptions).toEqual({ size: 12, color: "#000000" });
    expect(s().canUndo).toBe(false);
    expect(s().dirty).toBe(false);
  });

  it("merges inspect pages by source and index and keeps the document when omitted", () => {
    open();
    const s = () => store.getState();
    const p = (index: number) => ({ index }) as InspectPage;
    s().mergeInspect({ pages: [p(0), p(1)] });
    s().mergeInspect({ pages: [p(1), p(2)] });
    s().mergeInspect({ pages: [p(0)], source: "asset-1" });
    expect([...s().inspect.pages.keys()].sort()).toEqual([
      "asset-1:0",
      "base:0",
      "base:1",
      "base:2",
    ]);
  });

  it("replacing a source's inspect drops its other pages and keeps objects and history", () => {
    open();
    const s = () => store.getState();
    const p = (index: number, text = "") =>
      ({ index, spans: [{ text }] }) as unknown as InspectPage;
    s().mergeInspect({ pages: [p(0), p(1), p(2)] });
    s().mergeInspect({ pages: [p(0)], source: "asset-1" });
    s().addObject(whiteout("a", "pg1"));
    const document = { flags: { scanned: false } } as never;
    s().replaceInspect({ document, pages: [p(0, "ocr")] });
    expect([...s().inspect.pages.keys()].sort()).toEqual(["asset-1:0", "base:0"]);
    expect(s().inspect.pages.get("base:0")?.spans[0].text).toBe("ocr");
    expect(s().inspect.document).toBe(document);
    expect(s().doc.objects.map((o) => o.id)).toEqual(["a"]);
    expect(s().canUndo).toBe(true);
  });

  it("a new session resets history and selection", () => {
    open();
    store.getState().addObject(whiteout("a", "pg1"), { select: true });
    open(2);
    expect(store.getState().doc.objects).toEqual([]);
    expect(store.getState().selection).toEqual([]);
    expect(store.getState().canUndo).toBe(false);
  });
});

describe("store hardening", () => {
  it("setPages only reorders or replaces the same page ids", () => {
    open();
    const s = () => store.getState();
    const [p1, p2, p3] = s().doc.pages;
    s().setPages([p3, p2, p1] as PageRef[]);
    expect(s().doc.pages.map((p) => p.id)).toEqual(["pg3", "pg2", "pg1"]);
    expect(() => s().setPages([p1] as PageRef[])).toThrow(/removePages/);
    expect(() => s().setPages([...s().doc.pages, { ...(p1 as PageRef), id: "x" }])).toThrow(
      /insertPages/,
    );
    expect(s().doc.pages.map((p) => p.id)).toEqual(["pg3", "pg2", "pg1"]);
  });

  it("removeObjects and removePages notify once, with selection already pruned", () => {
    open();
    const s = () => store.getState();
    s().addObjects([whiteout("a", "pg1"), whiteout("b", "pg2")]);
    s().select(["a", "b"]);
    const seen: string[][] = [];
    const unsub = store.subscribe((state) => seen.push(state.selection));
    s().removeObjects(["a"]);
    expect(seen).toEqual([["b"]]);
    seen.length = 0;
    s().removePages(["pg2"]);
    expect(seen).toEqual([[]]);
    unsub();
  });

  it("updateObject skips a structurally equal patch", () => {
    open();
    const s = () => store.getState();
    s().addObject(whiteout("a", "pg1"));
    s().markSaved();
    s().updateObject("a", { rect: { x0: 0, y0: 0, x1: 10, y1: 10 }, color: "#ffffff" } as never);
    expect(s().dirty).toBe(false);
    s().updateObject("a", { rect: { x0: 0, y0: 0, x1: 11, y1: 10 } } as never);
    expect(s().dirty).toBe(true);
  });

  it("select keeps the old array when ids are equal", () => {
    open();
    const s = () => store.getState();
    s().select(["a", "b"]);
    const before = s().selection;
    s().select(["a", "b"]);
    expect(s().selection).toBe(before);
    s().select(["b", "a"]);
    expect(s().selection).not.toBe(before);
  });

  it("selectObjectsByPage keeps per-page arrays stable when that page is unchanged", () => {
    open();
    const s = () => store.getState();
    s().addObjects([whiteout("a", "pg1"), whiteout("b", "pg2")]);
    const first = selectObjectsByPage(s());
    expect(selectObjectsByPage(s())).toBe(first);
    s().addObject(whiteout("c", "pg2"));
    const second = selectObjectsByPage(s());
    expect(second).not.toBe(first);
    expect(second.get("pg1")).toBe(first.get("pg1"));
    expect(second.get("pg2")).not.toBe(first.get("pg2"));
    expect(second.get("pg2")?.map((o) => o.id)).toEqual(["b", "c"]);
    s().updateObject("c", { color: "#000000" } as never);
    const third = selectObjectsByPage(s());
    expect(third.get("pg1")).toBe(second.get("pg1"));
    expect(third.get("pg2")).not.toBe(second.get("pg2"));
  });
});

describe("newId", () => {
  it("produces ids the ops schema accepts", () => {
    const ids = new Set(Array.from({ length: 200 }, () => newId()));
    expect(ids.size).toBe(200);
    for (const id of ids) expect(id).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
  });
});
