// @vitest-environment jsdom
import type { InspectDocument, PageRef } from "@snapotter/shared";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const toast = vi.hoisted(() => ({ info: vi.fn(), error: vi.fn(), success: vi.fn() }));
// By path: a bare "sonner" resolves differently here than in apps/web and mocks nothing (#1235).
vi.mock("../../../apps/web/node_modules/sonner/dist/index.mjs", () => ({ toast }));
vi.mock("../../../apps/web/src/lib/pdf-editor/api.js", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../apps/web/src/lib/pdf-editor/api.js")>();
  return { ...actual, applyEdits: vi.fn(), uploadAsset: vi.fn(), listSignatures: vi.fn() };
});
vi.mock("../../../apps/web/src/lib/download.js", () => ({ triggerDownload: vi.fn() }));
vi.mock("../../../apps/web/src/lib/lazy-analytics.js", () => ({ withAnalytics: vi.fn() }));

import { CertSignDialog } from "../../../apps/web/src/components/pdf-editor/cert-sign-dialog.js";
import { useSignUi } from "../../../apps/web/src/components/pdf-editor/sign-store.js";
import { requestOpenSignedCopy } from "../../../apps/web/src/components/pdf-editor/signed-copy.js";
import {
  SignedCopyOpenConfirm,
  SignedSaveWarning,
} from "../../../apps/web/src/components/pdf-editor/signed-save-warning.js";
import {
  applyEdits,
  listSignatures,
  uploadAsset,
} from "../../../apps/web/src/lib/pdf-editor/api.js";
import { registerDocumentOpener } from "../../../apps/web/src/lib/pdf-editor/document-opener.js";
import { usePdfEditorStore } from "../../../apps/web/src/stores/pdf-editor-store.js";

const page: PageRef = {
  id: "p1",
  kind: "source",
  source: "base",
  index: 0,
  rotate: 0,
  cropBox: null,
};

function open(hasSignatures: boolean) {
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
        hasSignatures,
        hasForms: false,
        encrypted: false,
        scanned: false,
      },
    } as InspectDocument,
    pages: [page],
  });
}

afterEach(() => {
  cleanup();
  useSignUi.getState().reset();
  usePdfEditorStore.getState().closeSession();
});

describe("certificate dialog password", () => {
  beforeEach(() => {
    vi.mocked(applyEdits).mockReset();
    vi.mocked(uploadAsset).mockReset();
    vi.mocked(listSignatures).mockResolvedValue({ signatures: [] });
  });

  function fillAndSubmit() {
    const file = new File(["p12"], "me.p12", { type: "application/x-pkcs12" });
    fireEvent.change(screen.getByTestId("pe-cert-file"), { target: { files: [file] } });
    fireEvent.change(screen.getByTestId("pe-cert-password"), { target: { value: "pw" } });
    fireEvent.click(screen.getByTestId("pe-cert-submit"));
  }

  it("keeps the password when the signed-PDF warning is cancelled", async () => {
    open(true);
    useSignUi.getState().openCert();
    render(
      <>
        <CertSignDialog />
        <SignedSaveWarning />
      </>,
    );
    fillAndSubmit();
    await waitFor(() => expect(useSignUi.getState().confirmSave).not.toBeNull());
    await act(async () => {
      useSignUi.getState().confirmSave?.(false);
    });
    expect(applyEdits).not.toHaveBeenCalled();
    expect(screen.getByTestId("pe-cert-password")).toHaveProperty("value", "pw");
  });

  it("clears the password once a signing attempt has been sent", async () => {
    open(false);
    vi.mocked(uploadAsset).mockResolvedValue({ assetId: "srv" });
    vi.mocked(applyEdits).mockRejectedValue(new Error("boom"));
    useSignUi.getState().openCert();
    render(<CertSignDialog />);
    fillAndSubmit();
    await screen.findByTestId("pe-cert-error");
    expect(applyEdits).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("pe-cert-password")).toHaveProperty("value", "");
  });

  it("asks the browser not to fill in a saved login password", () => {
    open(false);
    useSignUi.getState().openCert();
    render(<CertSignDialog />);
    expect(screen.getByTestId("pe-cert-password").getAttribute("autocomplete")).toBe(
      "new-password",
    );
  });
});

describe("opening the signed copy", () => {
  const copy = { downloadUrl: "/api/v1/download/j1/a_edited.pdf", filename: "a_edited.pdf" };
  let opened: File[];
  let unregister: () => void;

  beforeEach(() => {
    opened = [];
    unregister = registerDocumentOpener((file) => opened.push(file));
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(new Blob(["%PDF"]), { status: 200 })),
    );
  });
  afterEach(() => {
    unregister();
    vi.unstubAllGlobals();
  });

  it("opens at once when nothing is unsaved", async () => {
    open(false);
    await act(async () => {
      await requestOpenSignedCopy(copy);
    });
    expect(opened.map((f) => f.name)).toEqual(["a_edited.pdf"]);
  });

  it("asks first when the open document has unsaved edits", async () => {
    open(false);
    usePdfEditorStore.getState().rotatePages(["p1"], 90);
    render(<SignedCopyOpenConfirm />);
    await act(async () => {
      await requestOpenSignedCopy(copy);
    });
    expect(opened).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(useSignUi.getState().pendingCopyOpen).toBeNull();
    expect(opened).toHaveLength(0);

    await act(async () => {
      await requestOpenSignedCopy(copy);
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Close without saving" }));
    });
    await waitFor(() => expect(opened).toHaveLength(1));
  });
});
