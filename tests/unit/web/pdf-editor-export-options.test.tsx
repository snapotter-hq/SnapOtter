// @vitest-environment jsdom
import type { InspectDocument, PageRef } from "@snapotter/shared";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const toast = vi.hoisted(() => ({ info: vi.fn(), error: vi.fn(), success: vi.fn() }));
// By path: a bare "sonner" resolves differently here than in apps/web and mocks nothing (#1235).
vi.mock("../../../apps/web/node_modules/sonner/dist/index.mjs", () => ({ toast }));
vi.mock("../../../apps/web/src/lib/pdf-editor/api.js", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../apps/web/src/lib/pdf-editor/api.js")>();
  return { ...actual, applyEdits: vi.fn(), uploadAsset: vi.fn() };
});
vi.mock("../../../apps/web/src/lib/download.js", () => ({ triggerDownload: vi.fn() }));
vi.mock("../../../apps/web/src/lib/lazy-analytics.js", () => ({ withAnalytics: vi.fn() }));

import { useExportUi } from "../../../apps/web/src/components/pdf-editor/export-store.js";
import { useSignUi } from "../../../apps/web/src/components/pdf-editor/sign-store.js";
import { usePdfSave } from "../../../apps/web/src/components/pdf-editor/use-pdf-save.js";
import { type ApplyResult, applyEdits } from "../../../apps/web/src/lib/pdf-editor/api.js";
import { assetEntries } from "../../../apps/web/src/lib/pdf-editor/assets.js";
import { buildDraftRecord } from "../../../apps/web/src/lib/pdf-editor/draft.js";
import {
  encryptProblem,
  passwordStrength,
} from "../../../apps/web/src/lib/pdf-editor/export-options.js";
import { usePdfEditorStore } from "../../../apps/web/src/stores/pdf-editor-store.js";

const OPEN = "open-secret-1";
const OWNER = "owner-secret-2";

const page: PageRef = {
  id: "p1",
  kind: "source",
  source: "base",
  index: 0,
  rotate: 0,
  cropBox: null,
};

function result(): ApplyResult {
  return {
    downloadUrl: "/api/v1/download/j1/a_edited.pdf",
    savedFileId: null,
    warnings: [],
    replaceSkipped: 0,
    readOnlyFilled: [],
  };
}

function open() {
  usePdfEditorStore.getState().openSession({
    session: { id: "s1", filename: "a.pdf", fileId: null },
    inspectDocument: {
      pageCount: 1,
      metadata: { title: "", author: "", subject: "", keywords: "", creator: "", producer: "" },
      outline: [],
      attachments: [],
      layers: [],
      pageLabels: [],
      fieldNames: [],
      flags: {
        tagged: false,
        xfa: false,
        hasSignatures: false,
        hasForms: false,
        encrypted: false,
        scanned: false,
      },
    } as InspectDocument,
    pages: [page],
  });
  usePdfEditorStore.getState().rotatePages(["p1"], 90);
}

const encrypt = {
  userPassword: OPEN,
  ownerPassword: OWNER,
  allowPrint: true,
  allowCopy: false,
  allowModify: false,
  allowAnnotate: true,
  allowFillForms: true,
};

function everythingStored(): string {
  const state = usePdfEditorStore.getState();
  const draft = buildDraftRecord({
    key: "k",
    owner: "local",
    filename: "a.pdf",
    fileId: null,
    doc: state.doc,
    assets: assetEntries(),
    savedAt: 0,
  });
  return JSON.stringify({ doc: state.doc, draft, sign: useSignUi.getState() });
}

describe("export option helpers", () => {
  it("rates password strength", () => {
    expect(passwordStrength("")).toBe("empty");
    expect(passwordStrength("abc")).toBe("weak");
    expect(passwordStrength("abcd1234")).toBe("fair");
    expect(passwordStrength("Correct-Horse-9")).toBe("strong");
  });

  it("requires a matching permissions password and matching open password", () => {
    const base = { ownerPassword: "a", ownerConfirm: "a", userPassword: "", userConfirm: "" };
    expect(encryptProblem(base)).toBeNull();
    expect(encryptProblem({ ...base, ownerPassword: "", ownerConfirm: "" })).toBe("ownerRequired");
    expect(encryptProblem({ ...base, ownerConfirm: "b" })).toBe("ownerMismatch");
    expect(encryptProblem({ ...base, userPassword: "x", userConfirm: "y" })).toBe("userMismatch");
  });
});

describe("protected save", () => {
  beforeEach(() => {
    vi.mocked(applyEdits).mockReset();
    toast.error.mockClear();
  });
  afterEach(() => {
    cleanup();
    useExportUi.setState({ open: false, pendingEncrypt: null });
    usePdfEditorStore.getState().closeSession();
  });

  it("sends the passwords with the one save and never stores them", async () => {
    open();
    vi.mocked(applyEdits).mockResolvedValue(result());
    const hook = renderHook(() => usePdfSave());
    await act(async () => {
      await hook.result.current.run("save", { encrypt });
    });
    const sent = vi.mocked(applyEdits).mock.calls[0][1];
    expect(sent.export.encrypt).toEqual(encrypt);
    expect(usePdfEditorStore.getState().doc.export.encrypt).toBeNull();
    const stored = everythingStored();
    expect(stored).not.toContain(OPEN);
    expect(stored).not.toContain(OWNER);

    await act(async () => {
      await hook.result.current.run("save");
    });
    expect(vi.mocked(applyEdits).mock.calls[1][1].export.encrypt).toBeNull();
  });

  it("keeps flatten, scrub and linearize in the document, undoable", () => {
    open();
    usePdfEditorStore.getState().updateExport({ flatten: true, linearize: true });
    expect(usePdfEditorStore.getState().doc.export).toMatchObject({
      flatten: true,
      linearize: true,
    });
    usePdfEditorStore.getState().undo();
    expect(usePdfEditorStore.getState().doc.export.flatten).toBe(false);
  });

  it("reports a failed protected save to the caller instead of a toast", async () => {
    open();
    vi.mocked(applyEdits).mockRejectedValue(new Error("boom"));
    const hook = renderHook(() => usePdfSave());
    let status = "";
    await act(async () => {
      status = (await hook.result.current.run("save", { encrypt })).status;
    });
    expect(status).toBe("failed");
    expect(toast.error).not.toHaveBeenCalled();
  });
});
