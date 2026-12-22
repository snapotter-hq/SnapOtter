import type { EditObject, PageRef } from "@snapotter/shared";
import { beforeEach, describe, expect, it } from "vitest";
import {
  finishTextEditing,
  startCropping,
  startTextEditing,
  useEditingStore,
} from "../../../apps/web/src/components/pdf-editor/editing-store.js";
import { usePdfEditorStore } from "../../../apps/web/src/stores/pdf-editor-store.js";

const store = usePdfEditorStore;
const pages: PageRef[] = [
  { id: "p1", kind: "source", source: "base", index: 0, rotate: 0, cropBox: null },
];

function textBox(id: string, text = ""): EditObject {
  return {
    id,
    pageId: "p1",
    type: "textBox",
    rect: { x0: 10, y0: 10, x1: 210, y1: 50 },
    rotation: 0,
    text,
    font: { family: "noto-sans", bold: false, italic: false },
    underline: false,
    size: 14,
    color: "#000000",
    align: "left",
    lineHeight: 1.2,
    background: null,
    border: null,
    opacity: 1,
    mode: "content",
  } as EditObject;
}

const typing = (key: string) => ({ coalesceKey: key, coalesceWindowMs: Number.POSITIVE_INFINITY });

beforeEach(() => {
  store.getState().openSession({
    session: { id: "s", filename: "a.pdf", fileId: null },
    inspectDocument: null,
    pages,
  });
  useEditingStore.setState({ text: null, croppingId: null, linkDialog: null });
});

describe("text editing", () => {
  it("creating and typing into a box is one undo step", () => {
    store.getState().addObject(textBox("t"), typing("k"));
    startTextEditing("t", "k");
    expect(store.getState().tool).toBe("select");
    expect(store.getState().selection).toEqual(["t"]);
    store.getState().updateObject("t", { text: "H" }, typing("k"));
    store.getState().updateObject("t", { text: "Hi" }, typing("k"));
    finishTextEditing();
    expect(useEditingStore.getState().text).toBeNull();
    expect(store.getState().doc.objects).toHaveLength(1);
    store.getState().undo();
    expect(store.getState().doc.objects).toHaveLength(0);
    expect(store.getState().canUndo).toBe(false);
  });

  it("removes a box left empty when editing ends", () => {
    store.getState().addObject(textBox("t"), typing("k"));
    startTextEditing("t", "k");
    finishTextEditing();
    expect(store.getState().doc.objects).toHaveLength(0);
    expect(store.getState().selection).toEqual([]);
  });

  it("keeps a box that already had text, editing it as a new step", () => {
    store.getState().addObject(textBox("t", "Old"));
    startTextEditing("t");
    const key = useEditingStore.getState().text?.key ?? "";
    store.getState().updateObject("t", { text: "New" }, typing(key));
    finishTextEditing();
    store.getState().undo();
    expect((store.getState().doc.objects[0] as { text: string }).text).toBe("Old");
  });

  it("ends editing when the selection moves away or the tool changes", () => {
    store.getState().addObject(textBox("t", "x"));
    store.getState().addObject(textBox("u", "y"));
    startTextEditing("t");
    store.getState().select(["u"]);
    expect(useEditingStore.getState().text).toBeNull();
    startCropping("u");
    store.getState().setTool("whiteout");
    expect(useEditingStore.getState().croppingId).toBeNull();
  });
});
