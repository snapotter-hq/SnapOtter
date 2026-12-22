// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import {
  markQuads,
  redactAllMatches,
  removeRedactSearch,
} from "../../../apps/web/src/components/pdf-editor/redaction-actions.js";
import {
  confirmSaveWithRedactions,
  redactSearchCount,
  useRedactionUi,
} from "../../../apps/web/src/components/pdf-editor/redaction-store.js";
import { useSearchStore } from "../../../apps/web/src/components/pdf-editor/search-store.js";
import { capturesPointer } from "../../../apps/web/src/components/pdf-editor/tools/index.js";
import { usePdfEditorStore } from "../../../apps/web/src/stores/pdf-editor-store.js";

const quad = (x0: number, y0: number, x1: number, y1: number) => [
  { x: x0, y: y0 },
  { x: x1, y: y0 },
  { x: x0, y: y1 },
  { x: x1, y: y1 },
];

function open(sessionId = "s1") {
  usePdfEditorStore.getState().openSession({
    session: { id: sessionId, filename: "a.pdf", fileId: null },
    inspectDocument: null,
    pages: [
      { id: "p1", kind: "source", source: "base", index: 0, rotate: 0, cropBox: null },
      { id: "p2", kind: "source", source: "base", index: 1, rotate: 0, cropBox: null },
    ],
  });
}

beforeEach(() => {
  usePdfEditorStore.getState().closeSession();
  useRedactionUi.getState().reset();
  useSearchStore.getState().reset();
  open();
});

describe("redact tool pointer capture", () => {
  it("captures in area mode and leaves text selection alone in text mode", () => {
    expect(capturesPointer("redact")).toBe(true);
    expect(capturesPointer("redact", { redactMode: "area" })).toBe(true);
    expect(capturesPointer("redact", { redactMode: "text" })).toBe(false);
    expect(capturesPointer("select", { redactMode: "area" })).toBe(false);
  });
});

describe("marking", () => {
  it("marks quads on two pages as one undo step, with the tool's fill and overlay", () => {
    const store = usePdfEditorStore.getState();
    store.setToolOptions({ redactFill: "#dc2626", redactOverlay: "REDACTED" });
    const marks = markQuads([
      { pageId: "p1", quads: [quad(10, 10, 50, 24)] },
      { pageId: "p2", quads: [quad(20, 30, 60, 44)] },
    ]);
    expect(marks).toHaveLength(2);
    const objects = usePdfEditorStore.getState().doc.objects;
    expect(objects.map((o) => [o.type, o.pageId])).toEqual([
      ["redaction", "p1"],
      ["redaction", "p2"],
    ]);
    expect(objects[0]).toMatchObject({ fill: "#dc2626", overlayText: "REDACTED" });
    usePdfEditorStore.getState().undo();
    expect(usePdfEditorStore.getState().doc.objects).toEqual([]);
  });

  it("adds a redact-all entry for the search query once, and removes it undoably", () => {
    expect(redactAllMatches()).toBe("empty");
    useSearchStore.getState().setQuery("secret");
    useSearchStore.getState().setOptions({ wholeWord: true });
    expect(redactAllMatches()).toBe("added");
    expect(redactAllMatches()).toBe("duplicate");
    expect(usePdfEditorStore.getState().doc.document.redactSearch).toEqual([
      { query: "secret", caseSensitive: false, wholeWord: true, pageIds: "all", fill: "#000000" },
    ]);
    removeRedactSearch(0);
    expect(usePdfEditorStore.getState().doc.document.redactSearch).toEqual([]);
    usePdfEditorStore.getState().undo();
    expect(usePdfEditorStore.getState().doc.document.redactSearch).toHaveLength(1);
  });

  it("reports a search count only for the entries it was computed for", () => {
    useSearchStore.getState().setQuery("secret");
    redactAllMatches();
    const specs = usePdfEditorStore.getState().doc.document.redactSearch;
    expect(redactSearchCount(null, specs, 0)).toBeNull();
    const preview = { specs, counts: [3], marksByPage: new Map() };
    expect(redactSearchCount(preview, specs, 0)).toBe(3);
    expect(redactSearchCount(preview, [...specs], 0)).toBeNull();
  });
});

describe("save confirmation", () => {
  it("does not ask when nothing is redacted", async () => {
    await expect(confirmSaveWithRedactions()).resolves.toBe(true);
    expect(useRedactionUi.getState().confirmSave).toBeNull();
  });

  it("asks once per session, and again after a refusal", async () => {
    markQuads([{ pageId: "p1", quads: [quad(10, 10, 50, 24)] }]);
    const refused = confirmSaveWithRedactions();
    useRedactionUi.getState().confirmSave?.(false);
    await expect(refused).resolves.toBe(false);

    const accepted = confirmSaveWithRedactions();
    expect(useRedactionUi.getState().confirmSave).not.toBeNull();
    useRedactionUi.getState().confirmSave?.(true);
    await expect(accepted).resolves.toBe(true);
    await expect(confirmSaveWithRedactions()).resolves.toBe(true);
    expect(useRedactionUi.getState().confirmSave).toBeNull();

    // A mark added after the answer asks again; removing one does not.
    const [extra] = markQuads([{ pageId: "p2", quads: [quad(10, 10, 50, 24)] }]);
    const again = confirmSaveWithRedactions();
    expect(useRedactionUi.getState().confirmSave).not.toBeNull();
    useRedactionUi.getState().confirmSave?.(true);
    await expect(again).resolves.toBe(true);
    usePdfEditorStore.getState().removeObjects([extra.id]);
    await expect(confirmSaveWithRedactions()).resolves.toBe(true);
    expect(useRedactionUi.getState().confirmSave).toBeNull();
    useSearchStore.getState().setQuery("secret");
    redactAllMatches();
    void confirmSaveWithRedactions();
    expect(useRedactionUi.getState().confirmSave).not.toBeNull();
    useRedactionUi.getState().confirmSave?.(false);

    open("s2");
    markQuads([{ pageId: "p1", quads: [quad(10, 10, 50, 24)] }]);
    void confirmSaveWithRedactions();
    expect(useRedactionUi.getState().confirmSave).not.toBeNull();
  });
});
