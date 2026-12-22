// @vitest-environment jsdom
import { en, type PageRef } from "@snapotter/shared";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const toast = vi.hoisted(() => ({ info: vi.fn(), error: vi.fn(), success: vi.fn() }));
// By path: a bare "sonner" resolves differently here than in apps/web and mocks nothing (#1235).
vi.mock("../../../apps/web/node_modules/sonner/dist/index.mjs", () => ({ toast }));
vi.mock("../../../apps/web/src/lib/pdf-editor/draft.js", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../apps/web/src/lib/pdf-editor/draft.js")>();
  return {
    ...actual,
    draftKey: vi.fn(async () => "u1/hash"),
    loadDraft: vi.fn(async () => null),
    saveDraft: vi.fn(async () => "saved"),
    deleteDraft: vi.fn(async () => {}),
  };
});

import { useDraftAutosave } from "../../../apps/web/src/components/pdf-editor/use-draft-autosave.js";
import { clearAssets, registerAsset } from "../../../apps/web/src/lib/pdf-editor/assets.js";
import {
  DRAFT_DEBOUNCE_MS,
  type DraftRecord,
  deleteDraft,
  loadDraft,
  saveDraft,
} from "../../../apps/web/src/lib/pdf-editor/draft.js";
import { usePdfEditorStore } from "../../../apps/web/src/stores/pdf-editor-store.js";

const base: PageRef = {
  id: "p1",
  kind: "source",
  source: "base",
  index: 0,
  rotate: 0,
  cropBox: null,
};
const imagePage: PageRef = {
  id: "img",
  kind: "image",
  assetId: "asset1",
  width: 400,
  height: 300,
  rotate: 0,
  cropBox: null,
};
const file = new File(["%PDF"], "a.pdf", { type: "application/pdf" });

function openDocument() {
  usePdfEditorStore.getState().openSession({
    session: { id: "s1", filename: "a.pdf", fileId: null },
    inspectDocument: null,
    pages: [base],
  });
}

/** An edit that references an uploaded image, the way inserting an image page does. */
function insertImagePage() {
  registerAsset("asset1", {
    blob: new Blob(["png"], { type: "image/png" }),
    kind: "image",
    filename: "a.png",
    uploaded: { sessionId: "s1", serverId: "asset1" },
  });
  usePdfEditorStore.getState().insertPages([imagePage], 1);
}

async function settle() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

function render(restoredKey: string | null = null) {
  return renderHook(
    (props: { file: File | null }) =>
      useDraftAutosave({ file: props.file, owner: "u1", restoredKey }),
    { initialProps: { file } },
  );
}

describe("draft autosave", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.mocked(saveDraft).mockClear();
    vi.mocked(saveDraft).mockResolvedValue("saved");
    vi.mocked(loadDraft).mockReset();
    vi.mocked(loadDraft).mockResolvedValue(null);
    vi.mocked(deleteDraft).mockClear();
    vi.mocked(toast.info).mockClear();
    openDocument();
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    clearAssets();
    usePdfEditorStore.getState().closeSession();
  });

  it("writes a draft 1.5 s after the last change", async () => {
    render();
    await settle();
    act(() => insertImagePage());

    act(() => vi.advanceTimersByTime(DRAFT_DEBOUNCE_MS - 1));
    expect(saveDraft).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));

    expect(saveDraft).toHaveBeenCalledTimes(1);
    const [record, original] = vi.mocked(saveDraft).mock.calls[0];
    expect(record.key).toBe("u1/hash");
    expect(record.owner).toBe("u1");
    expect(original).toBe(file);
  });

  it("unsaved work moves to the new file's draft when the file is replaced (OCR)", async () => {
    const { draftKey } = await import("../../../apps/web/src/lib/pdf-editor/draft.js");
    const hook = render();
    await settle();
    act(() => usePdfEditorStore.getState().rotatePages(["p1"], 90));
    act(() => vi.advanceTimersByTime(DRAFT_DEBOUNCE_MS));
    expect(saveDraft).toHaveBeenCalledTimes(1);

    vi.mocked(draftKey).mockResolvedValueOnce("u1/ocr-hash");
    act(() => hook.result.current.discard());
    const ocrFile = new File(["%PDF ocr"], "a.pdf", { type: "application/pdf" });
    hook.rerender({ file: ocrFile });
    await settle();
    // No edit after the swap, yet the work is written against the new file.
    act(() => vi.advanceTimersByTime(DRAFT_DEBOUNCE_MS));
    expect(deleteDraft).toHaveBeenCalledWith("u1/hash");
    expect(saveDraft).toHaveBeenCalledTimes(2);
    const [record, original] = vi.mocked(saveDraft).mock.calls[1];
    expect(record.key).toBe("u1/ocr-hash");
    expect(original).toBe(ocrFile);
    expect(record.doc.pages[0].rotate).toBe(90);
  });

  it("an unmount inside the debounce window still writes the assets, after the registry is cleared", async () => {
    const hook = render();
    await settle();
    act(() => insertImagePage());

    // Closing the document clears the registry before the hook unmounts.
    clearAssets();
    hook.unmount();

    expect(saveDraft).toHaveBeenCalledTimes(1);
    const [record] = vi.mocked(saveDraft).mock.calls[0];
    expect(Object.keys(record.assets)).toEqual(["asset1"]);
    expect(await record.assets.asset1.blob.text()).toBe("png");
    expect(record.doc.pages.map((p) => p.id)).toEqual(["p1", "img"]);
  });

  it("stops drafting with one notice when the draft is too large or storage fails", async () => {
    vi.mocked(saveDraft).mockResolvedValue("tooLarge");
    render();
    await settle();
    act(() => insertImagePage());
    act(() => vi.advanceTimersByTime(DRAFT_DEBOUNCE_MS));
    await settle();

    expect(toast.info).toHaveBeenCalledWith(en.pdfEditor.draft.tooLarge, expect.anything());

    act(() => usePdfEditorStore.getState().rotatePages(["p1"], 90));
    act(() => vi.advanceTimersByTime(DRAFT_DEBOUNCE_MS));
    await settle();
    expect(saveDraft).toHaveBeenCalledTimes(1);
    expect(toast.info).toHaveBeenCalledTimes(1);
  });

  it("shows the same notice when a write fails (quota)", async () => {
    vi.mocked(saveDraft).mockResolvedValue("failed");
    render();
    await settle();
    act(() => insertImagePage());
    act(() => vi.advanceTimersByTime(DRAFT_DEBOUNCE_MS));
    await settle();

    expect(toast.info).toHaveBeenCalledWith(en.pdfEditor.draft.tooLarge, expect.anything());
  });

  it("keeps an offered older draft until it is discarded, then drafts the new edits", async () => {
    const older = { key: "u1/hash", savedAt: 1 } as DraftRecord;
    vi.mocked(loadDraft).mockResolvedValue(older);
    const hook = render();
    await settle();
    expect(hook.result.current.found).toBe(older);

    act(() => insertImagePage());
    act(() => vi.advanceTimersByTime(DRAFT_DEBOUNCE_MS * 3));
    expect(saveDraft).not.toHaveBeenCalled();
    expect(hook.result.current.found).toBe(older);

    act(() => hook.result.current.discardFound());
    await settle();
    expect(deleteDraft).toHaveBeenCalledWith("u1/hash");
    expect(hook.result.current.found).toBeNull();
    act(() => vi.advanceTimersByTime(DRAFT_DEBOUNCE_MS));
    expect(saveDraft).toHaveBeenCalledTimes(1);
    expect(vi.mocked(saveDraft).mock.calls[0][0].doc.pages).toHaveLength(2);
  });

  it("offers no draft for the one it was restored from", async () => {
    const hook = render("u1/hash");
    await settle();
    expect(loadDraft).not.toHaveBeenCalled();
    expect(hook.result.current.found).toBeNull();
  });
});
