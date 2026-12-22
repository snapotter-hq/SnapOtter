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
const trackMock = vi.hoisted(() => vi.fn());
vi.mock("../../../apps/web/src/lib/lazy-analytics.js", () => ({
  withAnalytics: (use: (analytics: { track: typeof trackMock }) => void) =>
    use({ track: trackMock }),
}));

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

const SAVED = "pdf_editor_saved";

function savedEvents() {
  return trackMock.mock.calls.filter(([event]) => event === SAVED);
}

describe("PDF editor save analytics", () => {
  beforeEach(() => {
    vi.mocked(applyEdits).mockReset();
    vi.mocked(saveResultToFiles).mockReset();
    trackMock.mockClear();
  });
  afterEach(() => {
    cleanup();
    usePdfEditorStore.getState().closeSession();
  });

  it("tracks an ok download with only outcome and destination", async () => {
    openDirty(null);
    vi.mocked(applyEdits).mockResolvedValueOnce(result());
    await run("save");
    expect(savedEvents()).toEqual([[SAVED, { outcome: "ok", destination: "download" }]]);
  });

  it("tracks an ok library save", async () => {
    openDirty("lib1");
    vi.mocked(applyEdits).mockResolvedValueOnce(result({ savedFileId: "lib2" }));
    await run("library");
    expect(savedEvents()).toEqual([[SAVED, { outcome: "ok", destination: "library" }]]);
  });

  it("tracks a failed library write as failed", async () => {
    openDirty("lib1");
    vi.mocked(applyEdits).mockResolvedValueOnce(
      result({ savedFileId: null, autoSaveError: "quota" }),
    );
    await run("library");
    expect(savedEvents()).toEqual([[SAVED, { outcome: "failed", destination: "library" }]]);
  });

  it("tracks a failed apply as failed for the chosen destination", async () => {
    openDirty(null);
    vi.mocked(applyEdits).mockRejectedValueOnce(new Error("boom"));
    await run("print");
    expect(savedEvents()).toEqual([[SAVED, { outcome: "failed", destination: "print" }]]);
  });

  it("tracks nothing for a cancelled save", async () => {
    await run("save");
    expect(savedEvents()).toEqual([]);
  });
});
