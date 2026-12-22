import { emptyEditDocument, type PageRef } from "@snapotter/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../apps/web/src/lib/pdf-editor/api.js", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../apps/web/src/lib/pdf-editor/api.js")>();
  return { ...actual, createSession: vi.fn() };
});

import { createSession, PdfEditorError } from "../../../apps/web/src/lib/pdf-editor/api.js";
import {
  recoverSession,
  setRecoverySource,
  withSessionRecovery,
} from "../../../apps/web/src/lib/pdf-editor/session-recovery.js";
import { usePdfEditorStore } from "../../../apps/web/src/stores/pdf-editor-store.js";

const pages: PageRef[] = [
  { id: "p1", kind: "source", source: "base", index: 0, rotate: 0, cropBox: null },
];

function openDoc() {
  usePdfEditorStore.getState().openSession({
    session: { id: "old", filename: "a.pdf", fileId: "lib1" },
    inspectDocument: null,
    pages,
  });
  setRecoverySource({
    filename: "a.pdf",
    fileId: "lib1",
    bytes: async () => new Blob(["%PDF-1.7"]),
  });
}

const gone = () => new PdfEditorError("SESSION_NOT_FOUND", 404);

describe("expired session recovery", () => {
  beforeEach(() => {
    vi.mocked(createSession).mockReset();
    openDoc();
  });
  afterEach(() => {
    setRecoverySource(null);
    usePdfEditorStore.getState().closeSession();
  });

  it("recreates the session from the original file and retries once", async () => {
    vi.mocked(createSession).mockResolvedValueOnce({
      sessionId: "new",
      inspect: { document: null, pages: [] },
    });
    const call = vi.fn(async (sessionId: string) => {
      if (sessionId === "old") throw gone();
      return `done on ${sessionId}`;
    });

    await expect(withSessionRecovery(call)).resolves.toBe("done on new");

    expect(call.mock.calls.map((c) => c[0])).toEqual(["old", "new"]);
    expect(usePdfEditorStore.getState().session?.id).toBe("new");
    const [file, options] = vi.mocked(createSession).mock.calls[0];
    expect((file as File).name).toBe("a.pdf");
    expect(options).toEqual({ fileId: "lib1" });
  });

  it("gives up after one retry", async () => {
    vi.mocked(createSession).mockResolvedValueOnce({
      sessionId: "new",
      inspect: { document: null, pages: [] },
    });
    const call = vi.fn(async () => {
      throw gone();
    });

    await expect(withSessionRecovery(call)).rejects.toMatchObject({ code: "SESSION_NOT_FOUND" });
    expect(call).toHaveBeenCalledTimes(2);
  });

  it("does not recreate for other errors", async () => {
    const call = vi.fn(async () => {
      throw new PdfEditorError("OPS_TOO_LARGE", 413);
    });
    await expect(withSessionRecovery(call)).rejects.toMatchObject({ code: "OPS_TOO_LARGE" });
    expect(createSession).not.toHaveBeenCalled();
  });

  it("shares one new session between calls failing together", async () => {
    let resolve: (value: Awaited<ReturnType<typeof createSession>>) => void = () => {};
    vi.mocked(createSession).mockReturnValueOnce(
      new Promise((r) => {
        resolve = r;
      }),
    );
    const first = recoverSession();
    const second = recoverSession();
    resolve({ sessionId: "shared", inspect: { document: null, pages: [] } });

    await expect(Promise.all([first, second])).resolves.toEqual(["shared", "shared"]);
    expect(createSession).toHaveBeenCalledTimes(1);
  });

  it("drops the new session id when the document closed meanwhile", async () => {
    let resolve: (value: Awaited<ReturnType<typeof createSession>>) => void = () => {};
    vi.mocked(createSession).mockReturnValueOnce(
      new Promise((r) => {
        resolve = r;
      }),
    );
    const pending = recoverSession();
    setRecoverySource(null);
    resolve({ sessionId: "late", inspect: { document: null, pages: [] } });

    await expect(pending).rejects.toMatchObject({ code: "SESSION_NOT_FOUND" });
    expect(usePdfEditorStore.getState().session?.id).toBe("old");
  });
});

describe("restoring a draft into the store", () => {
  afterEach(() => usePdfEditorStore.getState().closeSession());

  it("replaces the document as one undoable, unsaved step", () => {
    openDoc();
    const restored = {
      ...emptyEditDocument([{ ...pages[0], id: "p9", rotate: 90 as const }]),
      objects: [
        {
          id: "w1",
          pageId: "p9",
          type: "whiteout",
          rect: { x0: 0, y0: 0, x1: 10, y1: 10 },
          color: "#ffffff",
        },
      ],
    } as ReturnType<typeof emptyEditDocument>;
    const opened = usePdfEditorStore.getState().doc;

    usePdfEditorStore.getState().restoreDocument(restored);

    const state = usePdfEditorStore.getState();
    expect(state.doc).toEqual(restored);
    expect(state.dirty).toBe(true);
    expect(state.canUndo).toBe(true);

    state.undo();
    expect(usePdfEditorStore.getState().doc).toEqual(opened);
    expect(usePdfEditorStore.getState().dirty).toBe(false);
    usePdfEditorStore.getState().redo();
    expect(usePdfEditorStore.getState().doc).toEqual(restored);
  });
});
