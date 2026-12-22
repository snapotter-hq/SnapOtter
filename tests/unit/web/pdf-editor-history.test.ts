import { type EditDocument, type EditObject, emptyEditDocument } from "@snapotter/shared";
import { describe, expect, it } from "vitest";
import {
  addObjects,
  duplicatePages,
  insertPages,
  makeBlankPage,
  makeSourcePages,
  movePages,
  removeObjects,
  removePages,
  rotatePages,
  updateDocumentOps,
  updateObject,
} from "../../../apps/web/src/lib/pdf-editor/doc-commands.js";
import {
  COALESCE_WINDOW_MS,
  createHistory,
} from "../../../apps/web/src/stores/pdf-editor-history.js";

function counter(prefix = "id") {
  let n = 0;
  return () => `${prefix}${++n}`;
}

function page(id: string) {
  return { id, kind: "blank", width: 612, height: 792, rotate: 0, cropBox: null } as const;
}

function whiteout(id: string, pageId: string, x = 0): EditObject {
  return {
    id,
    pageId,
    type: "whiteout",
    rect: { x0: x, y0: 0, x1: x + 10, y1: 10 },
    color: "#ffffff",
  } as EditObject;
}

function doc(...pageIds: string[]): EditDocument {
  return emptyEditDocument(pageIds.map(page));
}

describe("history", () => {
  it("undo and redo round-trip add, update and remove", () => {
    const history = createHistory();
    let d = doc("p1");
    const add = addObjects(d, [whiteout("a", "p1")]);
    if (!add) throw new Error("expected a command");
    d = add.apply(d);
    history.push(add);

    const upd = updateObject(d, "a", { color: "#ff0000" } as never);
    if (!upd) throw new Error("expected a command");
    d = upd.apply(d);
    history.push(upd);

    const rem = removeObjects(d, ["a"]);
    if (!rem) throw new Error("expected a command");
    d = rem.apply(d);
    history.push(rem);
    expect(d.objects).toEqual([]);

    d = history.undo(d);
    expect(d.objects).toHaveLength(1);
    expect((d.objects[0] as { color: string }).color).toBe("#ff0000");
    d = history.undo(d);
    expect((d.objects[0] as { color: string }).color).toBe("#ffffff");
    d = history.undo(d);
    expect(d.objects).toEqual([]);
    expect(history.canUndo).toBe(false);

    d = history.redo(d);
    d = history.redo(d);
    d = history.redo(d);
    expect(d.objects).toEqual([]);
    expect(history.canRedo).toBe(false);
  });

  it("restores removed objects at their original z-order positions", () => {
    const history = createHistory();
    let d = doc("p1");
    const add = addObjects(d, [
      whiteout("a", "p1"),
      whiteout("b", "p1"),
      whiteout("c", "p1"),
      whiteout("d", "p1"),
    ]);
    if (!add) throw new Error("expected a command");
    d = add.apply(d);
    const rem = removeObjects(d, ["b", "d"]);
    if (!rem) throw new Error("expected a command");
    d = rem.apply(d);
    history.push(rem);
    expect(d.objects.map((o) => o.id)).toEqual(["a", "c"]);
    d = history.undo(d);
    expect(d.objects.map((o) => o.id)).toEqual(["a", "b", "c", "d"]);
  });

  it("coalesces pushes with the same key inside the window into one undo step", () => {
    const history = createHistory();
    let d = doc("p1");
    const add = addObjects(d, [whiteout("a", "p1")]);
    if (!add) throw new Error("expected a command");
    d = add.apply(d);
    history.push(add);

    for (const [i, x] of [5, 10, 15].entries()) {
      const cmd = updateObject(d, "a", { rect: { x0: x, y0: 0, x1: x + 10, y1: 10 } } as never);
      if (!cmd) throw new Error("expected a command");
      d = cmd.apply(d);
      history.push(cmd, { coalesceKey: "drag:a", now: 1000 + i * 100 });
    }
    d = history.undo(d);
    expect((d.objects[0] as { rect: { x0: number } }).rect.x0).toBe(0);
    d = history.redo(d);
    expect((d.objects[0] as { rect: { x0: number } }).rect.x0).toBe(15);
  });

  it("does not coalesce across the window, a different key, or untimed pushes", () => {
    const history = createHistory();
    let d = doc("p1");
    const add = addObjects(d, [whiteout("a", "p1")]);
    if (!add) throw new Error("expected a command");
    d = add.apply(d);
    history.push(add);
    const step = (x: number, options?: { coalesceKey: string; now: number }) => {
      const cmd = updateObject(d, "a", { rect: { x0: x, y0: 0, x1: x + 10, y1: 10 } } as never);
      if (!cmd) throw new Error("expected a command");
      d = cmd.apply(d);
      history.push(cmd, options);
    };
    step(1, { coalesceKey: "k", now: 0 });
    step(2, { coalesceKey: "k", now: COALESCE_WINDOW_MS + 1 });
    step(3, { coalesceKey: "other", now: COALESCE_WINDOW_MS + 2 });
    step(4);
    let undone = 0;
    while (history.canUndo) {
      d = history.undo(d);
      undone++;
    }
    expect(undone).toBe(5);
  });

  it("keeps merging past the default window when the push widens it", () => {
    const history = createHistory();
    let d = doc("p1");
    const add = addObjects(d, [whiteout("a", "p1")]);
    if (!add) throw new Error("expected a command");
    d = add.apply(d);
    history.push(add, { coalesceKey: "typing", now: 0, windowMs: Number.POSITIVE_INFINITY });
    for (const [i, x] of [5, 10].entries()) {
      const cmd = updateObject(d, "a", { rect: { x0: x, y0: 0, x1: x + 10, y1: 10 } } as never);
      if (!cmd) throw new Error("expected a command");
      d = cmd.apply(d);
      history.push(cmd, {
        coalesceKey: "typing",
        now: (i + 1) * 60_000,
        windowMs: Number.POSITIVE_INFINITY,
      });
    }
    d = history.undo(d);
    expect(d.objects).toHaveLength(0);
    expect(history.canUndo).toBe(false);
  });

  it("keeps history across markSaved, and undo after a save makes it dirty", () => {
    const history = createHistory();
    let d = doc("p1");
    expect(history.isDirtySinceSave).toBe(false);
    const add = addObjects(d, [whiteout("a", "p1")]);
    if (!add) throw new Error("expected a command");
    d = add.apply(d);
    history.push(add);
    expect(history.isDirtySinceSave).toBe(true);
    history.markSaved();
    expect(history.isDirtySinceSave).toBe(false);
    d = history.undo(d);
    expect(history.isDirtySinceSave).toBe(true);
    d = history.redo(d);
    expect(history.isDirtySinceSave).toBe(false);
    expect(d.objects).toHaveLength(1);
  });

  it("a continuing drag after a save starts a new undo step", () => {
    const history = createHistory();
    let d = doc("p1");
    const add = addObjects(d, [whiteout("a", "p1")]);
    if (!add) throw new Error("expected a command");
    d = add.apply(d);
    history.push(add);
    const move = (x: number, now: number) => {
      const cmd = updateObject(d, "a", { rect: { x0: x, y0: 0, x1: x + 10, y1: 10 } } as never);
      if (!cmd) throw new Error("expected a command");
      d = cmd.apply(d);
      history.push(cmd, { coalesceKey: "drag", now });
    };
    move(5, 100);
    history.markSaved();
    move(9, 200);
    expect(history.isDirtySinceSave).toBe(true);
    d = history.undo(d);
    expect((d.objects[0] as { rect: { x0: number } }).rect.x0).toBe(5);
    expect(history.isDirtySinceSave).toBe(false);
  });

  it("never coalesces into the entry exposed by an undo or redo", () => {
    const history = createHistory();
    let d = doc("p1");
    const add = addObjects(d, [whiteout("a", "p1"), whiteout("b", "p1")]);
    if (!add) throw new Error("expected a command");
    d = add.apply(d);
    history.push(add);
    const move = (id: string, x: number, now: number) => {
      const cmd = updateObject(d, id, { rect: { x0: x, y0: 0, x1: x + 10, y1: 10 } } as never);
      if (!cmd) throw new Error("expected a command");
      d = cmd.apply(d);
      history.push(cmd, { coalesceKey: `drag:${id}`, now });
    };
    move("a", 5, 0);
    move("b", 6, 100);
    d = history.undo(d);
    move("a", 9, 300);
    // drag A, edit B undone, drag A again: the second drag is its own step
    d = history.undo(d);
    expect((d.objects[0] as { rect: { x0: number } }).rect.x0).toBe(5);

    d = history.redo(d);
    move("a", 11, 350);
    d = history.undo(d);
    expect((d.objects[0] as { rect: { x0: number } }).rect.x0).toBe(9);
  });

  it("a new push drops the redo stack", () => {
    const history = createHistory();
    let d = doc("p1");
    const a = addObjects(d, [whiteout("a", "p1")]);
    if (!a) throw new Error("expected a command");
    d = a.apply(d);
    history.push(a);
    d = history.undo(d);
    expect(history.canRedo).toBe(true);
    const b = addObjects(d, [whiteout("b", "p1")]);
    if (!b) throw new Error("expected a command");
    d = b.apply(d);
    history.push(b);
    expect(history.canRedo).toBe(false);
  });

  it("drops the oldest entries past the limit", () => {
    const history = createHistory(3);
    let d = doc("p1");
    for (const id of ["a", "b", "c", "d", "e"]) {
      const cmd = addObjects(d, [whiteout(id, "p1")]);
      if (!cmd) throw new Error("expected a command");
      d = cmd.apply(d);
      history.push(cmd);
    }
    while (history.canUndo) d = history.undo(d);
    expect(d.objects.map((o) => o.id)).toEqual(["a", "b"]);
  });

  it("undo and redo with nothing to do return the same document", () => {
    const history = createHistory();
    const d = doc("p1");
    expect(history.undo(d)).toBe(d);
    expect(history.redo(d)).toBe(d);
  });
});

describe("page commands", () => {
  it("undoes a page reorder", () => {
    const history = createHistory();
    let d = doc("p1", "p2", "p3");
    const cmd = movePages(d, ["p3"], 0);
    if (!cmd) throw new Error("expected a command");
    d = cmd.apply(d);
    history.push(cmd);
    expect(d.pages.map((p) => p.id)).toEqual(["p3", "p1", "p2"]);
    d = history.undo(d);
    expect(d.pages.map((p) => p.id)).toEqual(["p1", "p2", "p3"]);
  });

  it("moving a page to where it already is is a no-op", () => {
    expect(movePages(doc("p1", "p2"), ["p1"], 0)).toBeNull();
  });

  it("rotates pages and wraps around", () => {
    let d = doc("p1", "p2");
    const cmd = rotatePages(d, ["p1"], -90);
    if (!cmd) throw new Error("expected a command");
    d = cmd.apply(d);
    expect(d.pages.map((p) => p.rotate)).toEqual([270, 0]);
    d = cmd.revert(d);
    expect(d.pages.map((p) => p.rotate)).toEqual([0, 0]);
  });

  it("removing a page removes its objects and undo restores both", () => {
    const history = createHistory();
    let d = doc("p1", "p2", "p3");
    const add = addObjects(d, [
      whiteout("a", "p1"),
      whiteout("b", "p2"),
      whiteout("c", "p3"),
      whiteout("d", "p2"),
    ]);
    if (!add) throw new Error("expected a command");
    d = add.apply(d);
    history.push(add);

    const cmd = removePages(d, ["p2"]);
    if (!cmd) throw new Error("expected a command");
    d = cmd.apply(d);
    history.push(cmd);
    expect(d.pages.map((p) => p.id)).toEqual(["p1", "p3"]);
    expect(d.objects.map((o) => o.id)).toEqual(["a", "c"]);

    d = history.undo(d);
    expect(d.pages.map((p) => p.id)).toEqual(["p1", "p2", "p3"]);
    expect(d.objects.map((o) => o.id)).toEqual(["a", "b", "c", "d"]);
  });

  it("removing pages also cleans links, bookmarks, labels and search scopes, and undo restores them", () => {
    let d = doc("p1", "p2", "p3");
    const add = addObjects(d, [
      {
        id: "l1",
        pageId: "p1",
        type: "link",
        rect: { x0: 0, y0: 0, x1: 10, y1: 10 },
        target: { kind: "page", pageId: "p2" },
      } as EditObject,
    ]);
    if (!add) throw new Error("expected a command");
    d = add.apply(d);
    const ops = updateDocumentOps(d, {
      bookmarks: [
        {
          title: "Chapter",
          pageId: "p2",
          children: [{ title: "Section", pageId: "p3", children: [] }],
        },
      ],
      pageLabels: [{ startPageId: "p2", style: "D", prefix: "", firstNumber: 1 }],
      redactSearch: [
        { query: "x", caseSensitive: false, wholeWord: false, pageIds: ["p2"], fill: "#000000" },
        {
          query: "y",
          caseSensitive: false,
          wholeWord: false,
          pageIds: ["p2", "p3"],
          fill: "#000000",
        },
      ],
    });
    if (!ops) throw new Error("expected a command");
    d = ops.apply(d);
    const original = d;

    const cmd = removePages(d, ["p2"]);
    if (!cmd) throw new Error("expected a command");
    d = cmd.apply(d);
    expect(d.objects).toEqual([]);
    expect(d.document.bookmarks).toEqual([{ title: "Section", pageId: "p3", children: [] }]);
    expect(d.document.pageLabels?.map((l) => l.startPageId)).toEqual(["p3"]);
    expect(d.document.redactSearch).toHaveLength(1);
    expect(d.document.redactSearch[0]?.pageIds).toEqual(["p3"]);

    d = cmd.revert(d);
    expect(d).toEqual(original);
  });

  it("refuses to remove every page or an unknown page", () => {
    const d = doc("p1", "p2");
    expect(removePages(d, ["p1", "p2"])).toBeNull();
    expect(removePages(d, ["nope"])).toBeNull();
  });

  it("duplicates a page with copies of its objects after the original", () => {
    let d = doc("p1", "p2");
    const add = addObjects(d, [whiteout("a", "p1"), whiteout("b", "p2")]);
    if (!add) throw new Error("expected a command");
    d = add.apply(d);
    const cmd = duplicatePages(d, ["p1"], counter("n"));
    if (!cmd) throw new Error("expected a command");
    d = cmd.apply(d);
    expect(d.pages.map((p) => p.id)).toEqual(["p1", "n1", "p2"]);
    expect(d.objects.filter((o) => o.pageId === "n1")).toHaveLength(1);
    expect(new Set(d.objects.map((o) => o.id)).size).toBe(3);
    d = cmd.revert(d);
    expect(d.pages.map((p) => p.id)).toEqual(["p1", "p2"]);
    expect(d.objects.map((o) => o.id)).toEqual(["a", "b"]);
  });

  it("inserts blank and source pages at an index and undoes it", () => {
    let d = doc("p1", "p2");
    const blank = insertPages(d, [makeBlankPage({ width: 595, height: 842 }, counter("b"))], 1);
    if (!blank) throw new Error("expected a command");
    d = blank.apply(d);
    expect(d.pages.map((p) => p.id)).toEqual(["p1", "b1", "p2"]);
    const src = insertPages(d, makeSourcePages("asset1", [0, 2], [90], counter("s")), 99);
    if (!src) throw new Error("expected a command");
    d = src.apply(d);
    expect(d.pages.map((p) => p.id)).toEqual(["p1", "b1", "p2", "s1", "s2"]);
    expect(d.pages[3]).toMatchObject({ kind: "source", source: "asset1", index: 0, rotate: 90 });
    d = blank.revert(src.revert(d));
    expect(d.pages.map((p) => p.id)).toEqual(["p1", "p2"]);
  });
});
