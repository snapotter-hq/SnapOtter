import { type EditDocument, emptyEditDocument } from "@snapotter/shared";
import { IDBFactory, IDBObjectStore } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildDraftRecord,
  DRAFT_DB,
  DRAFT_MAX_BYTES,
  DRAFT_VERSION,
  deleteDraft,
  draftKey,
  draftOwner,
  isStoredDraft,
  LOCAL_OWNER,
  listDrafts,
  loadDraft,
  missingDraftAssets,
  sanitizeDraftDoc,
  saveDraft,
} from "../../../apps/web/src/lib/pdf-editor/draft.js";
import { clearDraftStorage } from "../../../apps/web/src/lib/pdf-editor/draft-storage.js";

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
      key: "u1/sha256:abc",
      owner: "u1",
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
    expect(record.owner).toBe("u1");
    expect(isStoredDraft(record)).toBe(true);
  });

  it("rejects stored values from another version or of the wrong shape", () => {
    const record = buildDraftRecord({
      key: "k",
      owner: "u1",
      filename: "a.pdf",
      fileId: "f1",
      doc: emptyEditDocument([
        { id: "p1", kind: "blank", width: 612, height: 792, rotate: 0, cropBox: null },
      ]),
      assets: [],
      savedAt: 1,
    });
    expect(isStoredDraft({ ...record, version: DRAFT_VERSION - 1 })).toBe(false);
    expect(isStoredDraft({ ...record, owner: undefined })).toBe(false);
    expect(isStoredDraft(null)).toBe(false);
    expect(isStoredDraft("draft")).toBe(false);
  });

  it("names the assets a document uses but the draft has no bytes for", () => {
    const doc = docWithSecrets();
    expect(missingDraftAssets({ doc, assets: {} })).toEqual(["img"]);
    expect(
      missingDraftAssets({
        doc,
        assets: { img: { blob: new Blob(["x"]), kind: "image", filename: "a.png" } },
      }),
    ).toEqual([]);
  });
});

describe("draft keys", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("is the owner plus the SHA-256 of the file bytes", async () => {
    const key = await draftKey(new Blob(["abc"]), "u1");
    expect(key).toBe("u1/sha256:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    expect(await draftKey(new Blob(["abc"]), "u2")).not.toBe(key);
  });

  it("puts drafts made with auth off under the local owner", () => {
    expect(draftOwner(null)).toBe(LOCAL_OWNER);
    expect(draftOwner("u1")).toBe("u1");
  });

  it("falls back to a stable non-cryptographic key without crypto.subtle", async () => {
    vi.stubGlobal("crypto", { getRandomValues: crypto.getRandomValues.bind(crypto) });
    const a = await draftKey(new Blob(["same bytes"]), "u1");
    const b = await draftKey(new Blob(["same bytes"]), "u1");
    const c = await draftKey(new Blob(["other bytes"]), "u1");
    expect(a).toMatch(/^u1\/fnv:10:[0-9a-f]{16}$/);
    expect(a).toBe(b);
    expect(c).not.toBe(a);
  });
});

function record(key: string, owner: string, savedAt = 1, assets = {}) {
  return {
    ...buildDraftRecord({
      key,
      owner,
      filename: `${key}.pdf`,
      fileId: null,
      doc: emptyEditDocument([
        { id: "p1", kind: "blank", width: 612, height: 792, rotate: 0, cropBox: null },
      ]),
      assets: [],
      savedAt,
    }),
    ...(Object.keys(assets).length ? { assets } : {}),
  };
}

/** Every record in one object store of the draft database. */
async function storeContents(store: string): Promise<Array<{ key: string; file?: Blob }>> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DRAFT_DB);
    open.onsuccess = () => {
      const db = open.result;
      const all = db.transaction(store, "readonly").objectStore(store).getAll();
      all.onsuccess = () => {
        db.close();
        resolve(all.result);
      };
      all.onerror = () => reject(all.error);
    };
    open.onerror = () => reject(open.error);
  });
}

describe("draft storage", () => {
  beforeEach(async () => {
    vi.stubGlobal("indexedDB", new IDBFactory());
  });
  afterEach(async () => {
    await clearDraftStorage();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("stores the original once and joins it back on load", async () => {
    const original = new Blob(["%PDF-original"], { type: "application/pdf" });
    expect(await saveDraft(record("u1/a", "u1", 1), original)).toBe("saved");
    // Later writes carry a different blob; the stored original stays the first.
    expect(await saveDraft(record("u1/a", "u1", 2), new Blob(["other"]))).toBe("saved");

    const originals = await storeContents("originals");
    expect(originals).toHaveLength(1);
    expect(await originals[0].file?.text()).toBe("%PDF-original");
    const drafts = await storeContents("drafts");
    expect(drafts).toHaveLength(1);
    expect("file" in drafts[0]).toBe(false);

    const loaded = await loadDraft("u1/a");
    expect(loaded?.savedAt).toBe(2);
    expect(await loaded?.file.text()).toBe("%PDF-original");
  });

  it("lists only the owner's drafts, newest first, and deletes both parts", async () => {
    const pdf = new Blob(["%PDF"]);
    await saveDraft(record("u1/old", "u1", 1), pdf);
    await saveDraft(record("u1/new", "u1", 5), pdf);
    await saveDraft(record("u2/theirs", "u2", 9), pdf);

    expect((await listDrafts("u1")).map((d) => d.key)).toEqual(["u1/new", "u1/old"]);
    expect((await listDrafts("u2")).map((d) => d.key)).toEqual(["u2/theirs"]);

    await deleteDraft("u1/new");
    expect((await listDrafts("u1")).map((d) => d.key)).toEqual(["u1/old"]);
    expect((await storeContents("originals")).map((o) => o.key).sort()).toEqual([
      "u1/old",
      "u2/theirs",
    ]);
  });

  it("refuses a draft over the size limit without writing", async () => {
    const big = { size: DRAFT_MAX_BYTES } as Blob;
    const assets = { img: { blob: new Blob(["x"]), kind: "image", filename: "a.png" } };

    expect(await saveDraft(record("u1/big", "u1", 1, assets), big)).toBe("tooLarge");
    expect(await listDrafts("u1")).toEqual([]);
  });

  it("reports a failed write (quota) instead of throwing", async () => {
    vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function (this: IDBObjectStore) {
      this.transaction.abort();
      throw new DOMException("full", "QuotaExceededError");
    });

    expect(await saveDraft(record("u1/a", "u1"), new Blob(["%PDF"]))).toBe("failed");
  });

  it("is wiped whole by the logout clear", async () => {
    await saveDraft(record("u1/a", "u1"), new Blob(["%PDF"]));
    expect(await listDrafts("u1")).toHaveLength(1);

    await clearDraftStorage();

    expect(await listDrafts("u1")).toEqual([]);
  });
});

describe("draft storage without IndexedDB", () => {
  it("degrades to no drafts instead of throwing", async () => {
    // Node has no indexedDB, like a browser with storage blocked.
    expect(typeof indexedDB).toBe("undefined");
    await expect(saveDraft(record("k", "u1"), new Blob(["%PDF"]))).resolves.toBe("unavailable");
    await expect(loadDraft("k")).resolves.toBeNull();
    await expect(listDrafts("u1")).resolves.toEqual([]);
    await expect(deleteDraft("k")).resolves.toBeUndefined();
    await expect(clearDraftStorage()).resolves.toBeUndefined();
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
