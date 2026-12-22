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

import { useSignUi } from "../../../apps/web/src/components/pdf-editor/sign-store.js";
import {
  type SaveOutcome,
  usePdfSave,
} from "../../../apps/web/src/components/pdf-editor/use-pdf-save.js";
import {
  type ApplyResult,
  applyEdits,
  PdfEditorError,
  uploadAsset,
} from "../../../apps/web/src/lib/pdf-editor/api.js";
import {
  assetEntries,
  forgetAsset,
  registerAsset,
} from "../../../apps/web/src/lib/pdf-editor/assets.js";
import { buildDraftRecord } from "../../../apps/web/src/lib/pdf-editor/draft.js";
import { usePdfEditorStore } from "../../../apps/web/src/stores/pdf-editor-store.js";

const PASSWORD = "hunter2-cert";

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

function inspectDocument(hasSignatures: boolean): InspectDocument {
  return {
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
      hasSignatures,
      hasForms: false,
      encrypted: false,
      scanned: false,
    },
  } as InspectDocument;
}

function open(hasSignatures = false) {
  usePdfEditorStore.getState().openSession({
    session: { id: "s1", filename: "a.pdf", fileId: null },
    inspectDocument: inspectDocument(hasSignatures),
    pages: [page],
  });
  usePdfEditorStore.getState().rotatePages(["p1"], 90);
}

function signature(certAssetId: string) {
  return {
    certAssetId,
    certPassword: PASSWORD,
    field: { kind: "invisible" as const },
    reason: "",
    location: "",
    contactInfo: "",
  };
}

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
  return JSON.stringify({ doc: state.doc, draft, ui: useSignUi.getState() });
}

describe("certificate signing save", () => {
  beforeEach(() => {
    vi.mocked(applyEdits).mockReset();
    vi.mocked(uploadAsset).mockReset();
    vi.mocked(uploadAsset).mockResolvedValue({ assetId: "srv-cert" });
    toast.error.mockClear();
  });
  afterEach(() => {
    cleanup();
    useSignUi.getState().reset();
    usePdfEditorStore.getState().closeSession();
  });

  it("sends the password with the one save and keeps it out of the document, history and drafts", async () => {
    open();
    registerAsset("cert1", {
      blob: new Blob(["p12"], { type: "application/x-pkcs12" }),
      kind: "cert",
      filename: "me.p12",
    });
    vi.mocked(applyEdits).mockResolvedValueOnce(result());
    const hook = renderHook(() => usePdfSave());
    let outcome: SaveOutcome | undefined;
    await act(async () => {
      outcome = await hook.result.current.run("save", { digitalSignature: signature("cert1") });
    });
    forgetAsset("cert1");

    expect(outcome?.status).toBe("saved");
    const sent = vi.mocked(applyEdits).mock.calls[0][1];
    expect(sent.export.digitalSignature).toMatchObject({
      certAssetId: "srv-cert",
      certPassword: PASSWORD,
    });
    expect(everythingStored()).not.toContain(PASSWORD);
    expect(usePdfEditorStore.getState().doc.export.digitalSignature).toBeNull();
    // Walk the whole history: no step carries the signature either.
    const store = usePdfEditorStore.getState();
    store.undo();
    expect(everythingStored()).not.toContain(PASSWORD);
    usePdfEditorStore.getState().redo();
    expect(everythingStored()).not.toContain(PASSWORD);
    expect(assetEntries().some(([, asset]) => asset.kind === "cert")).toBe(false);
  });

  it("reports a wrong certificate password to the caller instead of a toast", async () => {
    open();
    registerAsset("cert1", { blob: new Blob(["p12"]), kind: "cert", filename: "me.p12" });
    vi.mocked(applyEdits).mockRejectedValueOnce(new PdfEditorError("CERT_PASSWORD", 400));
    const hook = renderHook(() => usePdfSave());
    let outcome: SaveOutcome | undefined;
    await act(async () => {
      outcome = await hook.result.current.run("save", { digitalSignature: signature("cert1") });
    });
    expect(outcome?.status).toBe("failed");
    expect(outcome?.status === "failed" && (outcome.error as PdfEditorError).code).toBe(
      "CERT_PASSWORD",
    );
    expect(toast.error).not.toHaveBeenCalled();
    expect(usePdfEditorStore.getState().dirty).toBe(true);
    expect(everythingStored()).not.toContain(PASSWORD);
  });

  it("asks before saving over existing digital signatures, once per session", async () => {
    open(true);
    vi.mocked(applyEdits).mockResolvedValue(result());
    const hook = renderHook(() => usePdfSave());

    let pending: Promise<SaveOutcome> | undefined;
    act(() => {
      pending = hook.result.current.run("save");
    });
    await vi.waitFor(() => expect(useSignUi.getState().confirmSave).not.toBeNull());
    await act(async () => {
      useSignUi.getState().confirmSave?.(false);
      expect((await pending)?.status).toBe("cancelled");
    });
    expect(applyEdits).not.toHaveBeenCalled();

    act(() => {
      pending = hook.result.current.run("save");
    });
    await vi.waitFor(() => expect(useSignUi.getState().confirmSave).not.toBeNull());
    await act(async () => {
      useSignUi.getState().confirmSave?.(true);
      expect((await pending)?.status).toBe("saved");
    });
    expect(applyEdits).toHaveBeenCalledTimes(1);

    usePdfEditorStore.getState().rotatePages(["p1"], 90);
    await act(async () => {
      expect((await hook.result.current.run("save")).status).toBe("saved");
    });
    expect(useSignUi.getState().confirmSave).toBeNull();
    expect(applyEdits).toHaveBeenCalledTimes(2);
  });
});
