// @vitest-environment jsdom
import type { PageRef } from "@snapotter/shared";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const toast = vi.hoisted(() => ({ info: vi.fn(), error: vi.fn(), success: vi.fn() }));
// By path: a bare "sonner" resolves differently here than in apps/web and mocks nothing (#1235).
vi.mock("../../../apps/web/node_modules/sonner/dist/index.mjs", () => ({ toast }));
vi.mock("../../../apps/web/src/lib/pdf-editor/api.js", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../apps/web/src/lib/pdf-editor/api.js")>();
  return { ...actual, applyEdits: vi.fn() };
});
vi.mock("../../../apps/web/src/lib/save-result-to-files.js", () => ({
  saveResultToFiles: vi.fn(),
}));
vi.mock("../../../apps/web/src/lib/download.js", () => ({ triggerDownload: vi.fn() }));
vi.mock("../../../apps/web/src/lib/lazy-analytics.js", () => ({ withAnalytics: vi.fn() }));

import { usePdfSave } from "../../../apps/web/src/components/pdf-editor/use-pdf-save.js";
import { triggerDownload } from "../../../apps/web/src/lib/download.js";
import { type ApplyResult, applyEdits } from "../../../apps/web/src/lib/pdf-editor/api.js";
import { saveResultToFiles } from "../../../apps/web/src/lib/save-result-to-files.js";
import { usePdfEditorStore } from "../../../apps/web/src/stores/pdf-editor-store.js";

const page: PageRef = {
  id: "p1",
  kind: "source",
  source: "base",
  index: 0,
  rotate: 0,
  cropBox: null,
};

function result(extra: Partial<ApplyResult> = {}): ApplyResult {
  return {
    downloadUrl: "/api/v1/download/j1/a_edited.pdf",
    savedFileId: null,
    warnings: [],
    replaceSkipped: 0,
    readOnlyFilled: [],
    ...extra,
  };
}

/** An open document with one unsaved change. */
function openDirty(fileId: string | null) {
  const store = usePdfEditorStore.getState();
  store.openSession({
    session: { id: "s1", filename: "a.pdf", fileId },
    inspectDocument: null,
    pages: [page],
  });
  usePdfEditorStore.getState().rotatePages(["p1"], 90);
  expect(usePdfEditorStore.getState().dirty).toBe(true);
}

async function run(action: "save" | "library" | "download" | "print") {
  const hook = renderHook(() => usePdfSave());
  await act(async () => {
    await hook.result.current.run(action);
  });
}

describe("PDF editor save destinations", () => {
  beforeEach(() => {
    vi.mocked(applyEdits).mockReset();
    vi.mocked(saveResultToFiles).mockReset();
    vi.mocked(triggerDownload).mockClear();
    toast.error.mockClear();
    toast.success.mockClear();
  });
  afterEach(() => {
    cleanup();
    usePdfEditorStore.getState().closeSession();
  });

  it("Save downloads only, even for a PDF opened from the library", async () => {
    openDirty("lib1");
    vi.mocked(applyEdits).mockResolvedValueOnce(result());

    await run("save");

    const options = vi.mocked(applyEdits).mock.calls[0][2];
    expect(options?.fileId).toBeUndefined();
    expect(options?.saveMode).toBeUndefined();
    expect(triggerDownload).toHaveBeenCalledWith(result().downloadUrl, "a_edited.pdf");
    expect(saveResultToFiles).not.toHaveBeenCalled();
    expect(usePdfEditorStore.getState().dirty).toBe(false);
  });

  it("Save to library adds a new version of the library file the PDF came from", async () => {
    openDirty("lib1");
    vi.mocked(applyEdits).mockResolvedValueOnce(result({ savedFileId: "lib2" }));

    await run("library");

    const options = vi.mocked(applyEdits).mock.calls[0][2];
    expect(options).toMatchObject({ fileId: "lib1", saveMode: "overwrite" });
    expect(triggerDownload).not.toHaveBeenCalled();
    const state = usePdfEditorStore.getState();
    expect(state.dirty).toBe(false);
    // The next version chains on the newest one.
    expect(state.session?.fileId).toBe("lib2");
    expect(toast.success).toHaveBeenCalled();
  });

  it("a failed library version keeps the work unsaved and offers a retry", async () => {
    openDirty("lib1");
    vi.mocked(applyEdits).mockResolvedValueOnce(
      result({ savedFileId: null, autoSaveError: "quota" }),
    );

    await run("library");

    const state = usePdfEditorStore.getState();
    expect(state.dirty).toBe(true);
    expect(state.saving).toBe(false);
    expect(state.session?.fileId).toBe("lib1");
    expect(toast.error).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        action: expect.objectContaining({ onClick: expect.any(Function) }),
      }),
    );
  });

  it("Save to library for a local PDF uploads a new library file", async () => {
    openDirty(null);
    vi.mocked(applyEdits).mockResolvedValueOnce(result());
    vi.mocked(saveResultToFiles).mockResolvedValueOnce({ ok: true });

    await run("library");

    expect(vi.mocked(applyEdits).mock.calls[0][2]?.fileId).toBeUndefined();
    expect(saveResultToFiles).toHaveBeenCalledWith(
      expect.objectContaining({ filename: "a_edited.pdf", toolId: "edit-pdf" }),
    );
    expect(usePdfEditorStore.getState().dirty).toBe(false);
  });

  it("a failed library upload keeps the work unsaved", async () => {
    openDirty(null);
    vi.mocked(applyEdits).mockResolvedValueOnce(result());
    vi.mocked(saveResultToFiles).mockResolvedValueOnce({ ok: false, failure: "generic" });

    await run("library");

    expect(usePdfEditorStore.getState().dirty).toBe(true);
    expect(toast.error).toHaveBeenCalled();
  });

  it("a failed apply keeps the work unsaved", async () => {
    openDirty(null);
    vi.mocked(applyEdits).mockRejectedValueOnce(new Error("boom"));

    await run("save");

    expect(usePdfEditorStore.getState().dirty).toBe(true);
    expect(usePdfEditorStore.getState().saving).toBe(false);
    expect(triggerDownload).not.toHaveBeenCalled();
  });
});
