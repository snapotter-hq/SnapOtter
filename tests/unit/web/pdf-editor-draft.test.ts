import { type EditDocument, emptyEditDocument } from "@snapotter/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildDraftRecord,
  DRAFT_VERSION,
  deleteDraft,
  draftKey,
  isDraftRecord,
  listDrafts,
  loadDraft,
  sanitizeDraftDoc,
  saveDraft,
} from "../../../apps/web/src/lib/pdf-editor/draft.js";

function docWithSecrets(): EditDocument {
  const doc = emptyEditDocument([
    { id: "p1", kind: "image", assetId: "img", width: 600, height: 800, rotate: 0, cropBox: null },
  ]);
  return {
    ...doc,
    export: {
      ...doc.export,
      flatten: true,
      encrypt: {
        userPassword: "user-secret",
        ownerPassword: "owner-secret",
        allowPrint: true,
        allowCopy: true,
        allowModify: false,
        allowAnnotate: true,
        allowFillForms: true,
      },
      digitalSignature: {
        certAssetId: "cert",
        certPassword: "cert-secret",
        field: { kind: "invisible" },
        reason: "",
        location: "",
        contactInfo: "",
      },
    },
  };
}

describe("draft serialization", () => {
  it("never stores encryption or certificate passwords", () => {
    const doc = docWithSecrets();
    const clean = sanitizeDraftDoc(doc);

    expect(clean.export.encrypt).toBeNull();
    expect(clean.export.digitalSignature).toBeNull();
    expect(clean.export.flatten).toBe(true);
    expect(JSON.stringify(clean)).not.toMatch(/secret/);
    // The live document keeps them.
    expect(doc.export.encrypt?.ownerPassword).toBe("owner-secret");
  });

  it("returns a document without secrets unchanged", () => {
    const doc = emptyEditDocument([
      { id: "p1", kind: "blank", width: 612, height: 792, rotate: 0, cropBox: null },
    ]);
    expect(sanitizeDraftDoc(doc)).toBe(doc);
  });

  it("keeps only the assets the document uses, and never a certificate", () => {
    const image = new Blob(["png"], { type: "image/png" });
    const record = buildDraftRecord({
      key: "sha256:abc",
      file: new Blob(["%PDF"]),
      filename: "a.pdf",
      fileId: null,
      doc: docWithSecrets(),
      assets: [
        ["img", { blob: image, kind: "image", filename: "a.png" }],
        ["unused", { blob: new Blob(["x"]), kind: "image", filename: "b.png" }],
        ["cert", { blob: new Blob(["p12"]), kind: "cert", filename: "me.p12" }],
      ],
      savedAt: 1000,
    });

    expect(Object.keys(record.assets)).toEqual(["img"]);
    expect(record.assets.img).toEqual({ blob: image, kind: "image", filename: "a.png" });
    expect(record.version).toBe(DRAFT_VERSION);
    expect(record.doc.export.encrypt).toBeNull();
    expect(isDraftRecord(record)).toBe(true);
  });

  it("rejects stored values from another version or of the wrong shape", () => {
    const record = buildDraftRecord({
      key: "k",
      file: new Blob(["%PDF"]),
      filename: "a.pdf",
      fileId: "f1",
      doc: emptyEditDocument([
        { id: "p1", kind: "blank", width: 612, height: 792, rotate: 0, cropBox: null },
      ]),
      assets: [],
      savedAt: 1,
    });
    expect(isDraftRecord({ ...record, version: DRAFT_VERSION + 1 })).toBe(false);
    expect(isDraftRecord({ ...record, file: "not a blob" })).toBe(false);
    expect(isDraftRecord(null)).toBe(false);
    expect(isDraftRecord("draft")).toBe(false);
  });
});

describe("draft keys", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("is the SHA-256 of the file bytes", async () => {
    const key = await draftKey(new Blob(["abc"]));
    expect(key).toBe("sha256:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });

  it("falls back to a stable non-cryptographic key without crypto.subtle", async () => {
    vi.stubGlobal("crypto", { getRandomValues: crypto.getRandomValues.bind(crypto) });
    const a = await draftKey(new Blob(["same bytes"]));
    const b = await draftKey(new Blob(["same bytes"]));
    const c = await draftKey(new Blob(["other bytes"]));
    expect(a).toMatch(/^fnv:10:[0-9a-f]{16}$/);
    expect(a).toBe(b);
    expect(c).not.toBe(a);
  });
});

describe("draft storage without IndexedDB", () => {
  it("degrades to no drafts instead of throwing", async () => {
    // Node has no indexedDB, like a browser with storage blocked.
    expect(typeof indexedDB).toBe("undefined");
    const record = buildDraftRecord({
      key: "k",
      file: new Blob(["%PDF"]),
      filename: "a.pdf",
      fileId: null,
      doc: emptyEditDocument([
        { id: "p1", kind: "blank", width: 612, height: 792, rotate: 0, cropBox: null },
      ]),
      assets: [],
      savedAt: 1,
    });
    await expect(saveDraft(record)).resolves.toBe(false);
    await expect(loadDraft("k")).resolves.toBeNull();
    await expect(listDrafts()).resolves.toEqual([]);
    await expect(deleteDraft("k")).resolves.toBeUndefined();
  });

  it("degrades when opening the database throws", async () => {
    vi.stubGlobal("indexedDB", {
      open: () => {
        throw new DOMException("blocked", "SecurityError");
      },
    });
    await expect(loadDraft("k")).resolves.toBeNull();
    vi.unstubAllGlobals();
  });
});
