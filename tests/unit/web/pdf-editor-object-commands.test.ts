import { type EditObject, emptyEditDocument } from "@snapotter/shared";
import { beforeEach, describe, expect, it } from "vitest";
import {
  duplicatePages,
  reorderObjects,
  updateObjects,
} from "../../../apps/web/src/lib/pdf-editor/doc-commands.js";
import {
  clearClipboard,
  cloneObjects,
  copyToClipboard,
  hasClipboardObjects,
  takeClipboardForPaste,
} from "../../../apps/web/src/lib/pdf-editor/object-clipboard.js";

const whiteout = (id: string, pageId: string, x = 0) =>
  ({
    id,
    pageId,
    type: "whiteout",
    rect: { x0: x, y0: 0, x1: x + 10, y1: 10 },
    color: "#ffffff",
  }) as EditObject;

function doc(objects: EditObject[]) {
  return {
    ...emptyEditDocument([
      { id: "p1", kind: "blank", width: 612, height: 792, rotate: 0, cropBox: null },
      { id: "p2", kind: "blank", width: 612, height: 792, rotate: 0, cropBox: null },
    ]),
    objects,
  };
}

const spanEdit = (id: string, pageId: string) =>
  ({
    id,
    pageId,
    type: "textEdit",
    bbox: { x0: 72, y0: 90, x1: 140, y1: 104 },
    origin: { x: 72, y: 101 },
    dir: [1, 0],
    originalText: "Total: 100",
    text: "Total: 250",
    font: { family: "original", bold: false, italic: false },
    originalFont: { name: "Helvetica", xref: 5, flags: 0 },
    size: 12,
    color: "#000000",
    ocr: false,
  }) as EditObject;

const order = (d: { objects: EditObject[] }) => d.objects.map((o) => o.id).join(",");

describe("reorderObjects", () => {
  // Pages interleave in the array; restacking p1 must not move p2's objects.
  const start = doc([
    whiteout("a", "p1"),
    whiteout("x", "p2"),
    whiteout("b", "p1"),
    whiteout("c", "p1"),
    whiteout("y", "p2"),
  ]);

  it("brings to front and sends to back within the page", () => {
    expect(order(reorderObjects(start, ["a"], "front")?.apply(start) ?? start)).toBe("b,x,c,a,y");
    expect(order(reorderObjects(start, ["c"], "back")?.apply(start) ?? start)).toBe("c,x,a,b,y");
  });

  it("steps one neighbour forward or backward, keeping a selected run together", () => {
    expect(order(reorderObjects(start, ["a"], "forward")?.apply(start) ?? start)).toBe("b,x,a,c,y");
    expect(order(reorderObjects(start, ["a", "b"], "forward")?.apply(start) ?? start)).toBe(
      "c,x,a,b,y",
    );
    expect(order(reorderObjects(start, ["c"], "backward")?.apply(start) ?? start)).toBe(
      "a,x,c,b,y",
    );
  });

  it("returns null when nothing moves, and reverts exactly", () => {
    expect(reorderObjects(start, ["c"], "front")).toBeNull();
    expect(reorderObjects(start, ["a"], "backward")).toBeNull();
    const command = reorderObjects(start, ["a", "x"], "front");
    if (!command) throw new Error("expected a command");
    const after = command.apply(start);
    expect(order(after)).toBe("b,y,c,a,x");
    expect(order(command.revert(after))).toBe(order(start));
  });
});

describe("updateObjects", () => {
  it("applies several edits as one command and skips no-ops", () => {
    const start = doc([whiteout("a", "p1"), whiteout("b", "p1", 20)]);
    const command = updateObjects(start, [
      { id: "a", patch: { color: "#ff0000" } as Partial<EditObject> },
      { id: "b", patch: { color: "#ffffff" } as Partial<EditObject> },
    ]);
    if (!command) throw new Error("expected a command");
    expect(command.after.objects?.map((c) => c.id)).toEqual(["a"]);
    const after = command.apply(start);
    expect(after.objects[0].type === "whiteout" && after.objects[0].color).toBe("#ff0000");
    expect(command.revert(after)).toEqual(start);
    expect(updateObjects(start, [{ id: "a", patch: {} }])).toBeNull();
  });
});

describe("object clipboard", () => {
  beforeEach(() => clearClipboard());
  let n = 0;
  const ids = () => `new${++n}`;

  it("copies, then cascades each paste by the offset", () => {
    expect(hasClipboardObjects()).toBe(false);
    expect(copyToClipboard([whiteout("a", "p1")])).toBe(1);
    const first = takeClipboardForPaste("p2", (k) => ({ x: 10 * k, y: 10 * k }), ids);
    const second = takeClipboardForPaste("p2", (k) => ({ x: 10 * k, y: 10 * k }), ids);
    expect(first[0].pageId).toBe("p2");
    expect(first[0].id).not.toBe("a");
    expect(first[0].type === "whiteout" && first[0].rect.x0).toBe(10);
    expect(second[0].type === "whiteout" && second[0].rect.x0).toBe(20);
  });

  it("leaves out objects bound to an existing xref or form field", () => {
    const bound = {
      id: "l",
      pageId: "p1",
      type: "link",
      rect: { x0: 0, y0: 0, x1: 1, y1: 1 },
      target: { kind: "url", url: "https://example.com" },
      replacesXref: 7,
    } as EditObject;
    expect(cloneObjects([bound, whiteout("a", "p1")], "p1", { x: 0, y: 0 }, ids)).toHaveLength(1);
    expect(copyToClipboard([bound])).toBe(0);
  });

  it("keeps its own copies when the source object changes later", () => {
    const source = whiteout("a", "p1");
    copyToClipboard([source]);
    if (source.type === "whiteout") source.rect.x0 = 500;
    const [pasted] = takeClipboardForPaste("p1", () => ({ x: 0, y: 0 }), ids);
    expect(pasted.type === "whiteout" && pasted.rect.x0).toBe(0);
  });

  it("never copies a span edit: it belongs to the span under it", () => {
    const edit = spanEdit("t", "p1");
    expect(copyToClipboard([edit])).toBe(0);
    expect(hasClipboardObjects()).toBe(false);
    expect(cloneObjects([edit, whiteout("a", "p1")], "p1", { x: 0, y: 0 }, ids)).toHaveLength(1);
  });
});

describe("duplicatePages", () => {
  it("carries span edits onto the copy, where the same text sits", () => {
    let k = 0;
    const d = doc([spanEdit("t", "p1"), whiteout("w", "p1")]);
    const cmd = duplicatePages(d, ["p1"], () => `c${++k}`);
    if (!cmd) throw new Error("expected a command");
    const next = cmd.apply(d);
    const copyPage = next.pages[1].id;
    const copies = next.objects.filter((o) => o.pageId === copyPage);
    expect(copies.map((o) => o.type).sort()).toEqual(["textEdit", "whiteout"]);
  });
});
