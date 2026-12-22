import { editDocumentSchema, type InspectAnnot, type InspectPage } from "@snapotter/shared";
import { beforeEach, describe, expect, it } from "vitest";
import {
  addReply,
  currentMeta,
  deleteAnnotation,
  setCommentContents,
  setCommentStatus,
} from "../../../apps/web/src/components/pdf-editor/comment-actions.js";
import { usePdfEditorStore } from "../../../apps/web/src/stores/pdf-editor-store.js";

const store = usePdfEditorStore;

function annot(partial: Partial<InspectAnnot> & { xref: number; type: string }): InspectAnnot {
  return {
    rect: { x0: 10, y0: 10, x1: 50, y1: 30 },
    color: null,
    fill: null,
    opacity: 1,
    width: 1,
    dash: null,
    contents: "",
    author: "",
    created: "",
    modified: "",
    rd: null,
    irtXref: null,
    state: null,
    appearance: null,
    ...partial,
  };
}

const page: InspectPage = {
  index: 0,
  rotation: 0,
  rect: { x0: 0, y0: 0, x1: 612, y1: 792 },
  mediabox: { x0: 0, y0: 0, x1: 612, y1: 792 },
  cropbox: { x0: 0, y0: 0, x1: 612, y1: 792 },
  transform: [1, 0, 0, -1, 0, 792],
  label: "",
  spans: [],
  widgets: [],
  annots: [
    annot({ xref: 12, type: "Highlight", contents: "Check" }),
    annot({ xref: 14, type: "Text", irtXref: 12, contents: "Done", created: "D:20261202" }),
  ],
  links: [],
};

const existing = { kind: "existing", pageId: "p1", xref: 12 } as const;
const patches = () => store.getState().doc.objects.filter((o) => o.type === "annotPatch");

beforeEach(() => {
  store.getState().openSession({
    session: { id: "s", filename: "a.pdf", fileId: null },
    inspectDocument: null,
    pages: [{ id: "p1", kind: "source", source: "base", index: 0, rotate: 0, cropBox: null }],
    inspectPages: [page],
  });
});

describe("comment actions on an annotation already in the PDF", () => {
  it("patch with the whole thread, existing replies included", () => {
    setCommentContents(existing, "Changed");
    addReply(existing, "  Thanks  ");
    setCommentStatus(existing, "completed");
    const [patch] = patches();
    expect(patches()).toHaveLength(1);
    expect(patch).toMatchObject({ pageId: "p1", xref: 12 });
    const meta = currentMeta(existing);
    expect(meta?.contents).toBe("Changed");
    expect(meta?.status).toBe("completed");
    expect(meta?.replies.map((r) => r.contents)).toEqual(["Done", "Thanks"]);
    expect(meta?.replies[0].id).toBe("x14");
    expect(editDocumentSchema.safeParse(store.getState().doc).success).toBe(true);
  });

  it("drops the patch when the thread is back to what the PDF holds", () => {
    setCommentContents(existing, "Changed");
    expect(patches()).toHaveLength(1);
    setCommentContents(existing, "Check");
    expect(patches()).toHaveLength(0);
  });

  it("deletes by xref in one undo step, replacing a pending patch", () => {
    setCommentContents(existing, "Changed");
    deleteAnnotation(existing);
    const objects = store.getState().doc.objects;
    expect(objects.map((o) => o.type)).toEqual(["annotDelete"]);
    store.getState().undo();
    expect(store.getState().doc.objects.map((o) => o.type)).toEqual(["annotPatch"]);
  });
});

describe("comment actions on a new annotation object", () => {
  it("edits the object's own meta", () => {
    store.getState().addObject({
      id: "n1",
      pageId: "p1",
      type: "note",
      point: { x: 5, y: 5 },
      color: "#ffd400",
      icon: "Comment",
    });
    const target = { kind: "object", objectId: "n1" } as const;
    setCommentContents(target, "Hi");
    setCommentContents(target, "Hi there");
    addReply(target, "");
    expect(currentMeta(target)).toEqual({ contents: "Hi there", replies: [], status: "none" });
    // Typing merges into one undo step with the next keystrokes.
    store.getState().undo();
    expect(currentMeta(target)?.contents).toBe("");
  });
});
