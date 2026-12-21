import { type EditDocument, type EditObject, emptyEditDocument } from "@snapotter/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../apps/web/src/lib/pdf-editor/api.js", () => ({
  uploadAsset: vi.fn(),
}));

import { uploadAsset } from "../../../apps/web/src/lib/pdf-editor/api.js";
import {
  clearAssets,
  ensureAssetsUploaded,
  forgetConsumedCertificates,
  getAsset,
  getAssetBlob,
  referencedAssetIds,
  registerAsset,
  remapAssetIds,
  uploadEditorAsset,
} from "../../../apps/web/src/lib/pdf-editor/assets.js";

/** A document naming an asset in every place an edit document can. */
function everyAssetDoc(): EditDocument {
  const doc = emptyEditDocument([
    { id: "p1", kind: "source", source: "base", index: 0, rotate: 0, cropBox: null },
    { id: "p2", kind: "source", source: "pdfA", index: 1, rotate: 0, cropBox: null },
    {
      id: "p3",
      kind: "image",
      assetId: "imgPage",
      width: 600,
      height: 800,
      rotate: 0,
      cropBox: null,
    },
    { id: "p4", kind: "blank", width: 612, height: 792, rotate: 0, cropBox: null },
  ]);
  const objects = [
    {
      id: "o1",
      pageId: "p1",
      type: "image",
      assetId: "imgObj",
      rect: { x0: 0, y0: 0, x1: 1, y1: 1 },
    },
    { id: "o2", pageId: "p1", type: "stamp", stamp: { kind: "image", assetId: "stampImg" } },
    { id: "o3", pageId: "p1", type: "stamp", stamp: { kind: "preset", name: "approved" } },
    { id: "o4", pageId: "p1", type: "whiteout", rect: { x0: 0, y0: 0, x1: 1, y1: 1 } },
  ] as unknown as EditObject[];
  return {
    ...doc,
    objects,
    document: {
      ...doc.document,
      watermark: { kind: "image", assetId: "wm" } as EditDocument["document"]["watermark"],
      attachments: { add: [{ assetId: "att", name: "a.txt", description: "" }], remove: [] },
    },
    export: {
      ...doc.export,
      digitalSignature: {
        certAssetId: "cert",
        certPassword: "x",
        field: { kind: "invisible" },
        reason: "",
        location: "",
        contactInfo: "",
      },
    },
  };
}

const ALL_IDS = ["pdfA", "imgPage", "imgObj", "stampImg", "wm", "att", "cert"];

describe("asset id mapping", () => {
  it("finds every asset id an edit document references", () => {
    expect([...referencedAssetIds(everyAssetDoc())].sort()).toEqual([...ALL_IDS].sort());
  });

  it("finds nothing in a document without assets", () => {
    const doc = emptyEditDocument([
      { id: "p1", kind: "source", source: "base", index: 0, rotate: 0, cropBox: null },
    ]);
    expect(referencedAssetIds(doc).size).toBe(0);
  });

  it("remaps every reference and leaves the input untouched", () => {
    const doc = everyAssetDoc();
    const before = JSON.stringify(doc);
    const map = new Map(ALL_IDS.map((id) => [id, `${id}-new`]));
    const out = remapAssetIds(doc, map);

    expect(JSON.stringify(doc)).toBe(before);
    expect([...referencedAssetIds(out)].sort()).toEqual(ALL_IDS.map((id) => `${id}-new`).sort());
    expect(out.pages[0]).toBe(doc.pages[0]);
    expect(out.pages[3]).toBe(doc.pages[3]);
    expect(out.objects[2]).toBe(doc.objects[2]);
    expect(out.objects[3]).toBe(doc.objects[3]);
  });

  it("keeps ids missing from the map and returns the same document for an empty map", () => {
    const doc = everyAssetDoc();
    expect(remapAssetIds(doc, new Map())).toBe(doc);
    const out = remapAssetIds(doc, new Map([["wm", "wm2"]]));
    expect([...referencedAssetIds(out)].sort()).toEqual(
      ALL_IDS.map((id) => (id === "wm" ? "wm2" : id)).sort(),
    );
    expect(out.document.attachments).toBe(doc.document.attachments);
    expect(out.export).toBe(doc.export);
  });
});

describe("asset registry", () => {
  beforeEach(() => {
    clearAssets();
    vi.mocked(uploadAsset).mockReset();
  });
  afterEach(() => clearAssets());

  it("keeps the bytes of an uploaded asset under the server's id", async () => {
    vi.mocked(uploadAsset).mockResolvedValueOnce({ assetId: "srv1" });
    const file = new File(["png"], "logo.png", { type: "image/png" });

    const { assetId } = await uploadEditorAsset("s1", file, "image");

    expect(assetId).toBe("srv1");
    expect(getAssetBlob("srv1")).toBe(file);
    expect(getAsset("srv1")).toMatchObject({
      kind: "image",
      filename: "logo.png",
      uploaded: { sessionId: "s1", serverId: "srv1" },
    });
  });

  it("uploads nothing when every asset is already on the session", async () => {
    registerAsset("imgPage", {
      blob: new Blob(["x"]),
      kind: "image",
      filename: "a.png",
      uploaded: { sessionId: "s1", serverId: "imgPage" },
    });
    const doc = remapAssetIds(everyAssetDoc(), new Map());

    const map = await ensureAssetsUploaded("s1", doc);

    expect(uploadAsset).not.toHaveBeenCalled();
    expect(map.size).toBe(0);
  });

  it("re-uploads assets to a new session and maps the canonical ids to the new ones", async () => {
    registerAsset("imgPage", {
      blob: new Blob(["x"], { type: "image/png" }),
      kind: "image",
      filename: "a.png",
      uploaded: { sessionId: "old", serverId: "imgPage" },
    });
    registerAsset("pdfA", { blob: new Blob(["%PDF"]), kind: "pdf", filename: "b.pdf" });
    vi.mocked(uploadAsset)
      .mockResolvedValueOnce({ assetId: "new-pdf" })
      .mockResolvedValueOnce({ assetId: "new-img" });

    const map = await ensureAssetsUploaded("s2", everyAssetDoc());

    expect(uploadAsset).toHaveBeenCalledTimes(2);
    expect(vi.mocked(uploadAsset).mock.calls.map((c) => [c[0], c[2]])).toEqual([
      ["s2", "pdf"],
      ["s2", "image"],
    ]);
    expect(map).toEqual(
      new Map([
        ["pdfA", "new-pdf"],
        ["imgPage", "new-img"],
      ]),
    );
    // A second save on the same session reuses the uploads.
    expect(await ensureAssetsUploaded("s2", everyAssetDoc())).toEqual(map);
    expect(uploadAsset).toHaveBeenCalledTimes(2);
  });

  it("sends a certificate again after a save consumed it", async () => {
    registerAsset("cert", {
      blob: new Blob(["p12"]),
      kind: "cert",
      filename: "me.p12",
      uploaded: { sessionId: "s1", serverId: "cert" },
    });
    forgetConsumedCertificates();
    vi.mocked(uploadAsset).mockResolvedValueOnce({ assetId: "cert2" });

    const map = await ensureAssetsUploaded("s1", everyAssetDoc());

    expect(map.get("cert")).toBe("cert2");
  });
});
