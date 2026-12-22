import {
  type EditDocumentInput,
  editDocumentSchema,
  redactEditDocumentSecrets,
} from "@snapotter/shared";
import { describe, expect, it } from "vitest";
import {
  editSecrets,
  encryptPermissions,
  limitViolation,
  referencedAssets,
  resolveAssets,
  restoreEditSecrets,
  signFieldFor,
} from "../../../apps/api/src/lib/pdf-editor/apply-plan.js";
import type { SessionAsset } from "../../../apps/api/src/lib/pdf-editor/session-store.js";

const rect = { x0: 10, y0: 10, x1: 50, y1: 30 };

function doc(extra: Partial<EditDocumentInput> = {}) {
  return editDocumentSchema.parse({
    version: 1,
    pages: [
      { id: "p1", kind: "source", source: "base", index: 0, rotate: 0 },
      { id: "p2", kind: "source", source: "ins", index: 0, rotate: 0 },
      { id: "p3", kind: "image", assetId: "pic", width: 200, height: 200, rotate: 0 },
    ],
    objects: [
      { id: "o1", pageId: "p1", type: "image", rect, assetId: "logo" },
      {
        id: "o2",
        pageId: "p1",
        type: "stamp",
        rect,
        stamp: { kind: "image", assetId: "seal" },
      },
    ],
    document: {
      watermark: { kind: "image", assetId: "wm", font: { family: "noto-sans" } },
      attachments: { add: [{ assetId: "att", name: "data.csv" }] },
    },
    export: {},
    ...extra,
  });
}

function asset(assetId: string, kind: SessionAsset["kind"]): SessionAsset {
  return { assetId, kind, filename: `${assetId}.bin`, key: `uploads/pe-s/a-${assetId}.bin` };
}

const signed = {
  export: {
    digitalSignature: {
      certAssetId: "cert",
      certPassword: "pw",
      field: { kind: "new" as const, pageId: "p2", rect },
    },
  },
};

describe("referencedAssets", () => {
  it("collects every asset an edit uses, by role", () => {
    const uses = referencedAssets(doc(signed));
    expect(Object.fromEntries(uses)).toEqual({
      ins: "pdf",
      pic: "image",
      logo: "image",
      seal: "image",
      wm: "image",
      att: "attachment",
      cert: "cert",
    });
  });

  it("keeps an image role when the same asset is also attached", () => {
    const d = doc({
      document: { attachments: { add: [{ assetId: "logo", name: "logo.png" }] } },
    } as Partial<EditDocumentInput>);
    expect(referencedAssets(d).get("logo")).toBe("image");
  });
});

describe("resolveAssets", () => {
  const all = [
    asset("ins", "pdf"),
    asset("pic", "image"),
    asset("logo", "image"),
    asset("seal", "image"),
    asset("wm", "image"),
    asset("att", "pdf"),
    asset("cert", "cert"),
    asset("unused", "image"),
  ];

  it("returns only the referenced assets", () => {
    const result = resolveAssets(doc(signed), all);
    expect(result.ok).toBe(true);
    if (result.ok) expect(Object.keys(result.assets).sort()).not.toContain("unused");
  });

  it("names the first missing asset", () => {
    const result = resolveAssets(
      doc(signed),
      all.filter((a) => a.assetId !== "cert"),
    );
    expect(result).toEqual({ ok: false, assetId: "cert", use: "cert" });
  });

  it("refuses an asset uploaded as the wrong kind", () => {
    const result = resolveAssets(
      doc(),
      all.map((a) => (a.assetId === "ins" ? asset("ins", "image") : a)),
    );
    expect(result).toEqual({ ok: false, assetId: "ins", use: "pdf" });
  });

  it("refuses a certificate as an attachment", () => {
    const d = doc({
      document: { attachments: { add: [{ assetId: "cert", name: "c.p12" }] } },
    } as Partial<EditDocumentInput>);
    expect(resolveAssets(d, all)).toEqual({ ok: false, assetId: "cert", use: "attachment" });
  });
});

describe("limitViolation", () => {
  it("is null inside the limits and with 0 meaning unlimited", () => {
    expect(limitViolation(doc(), { maxPages: 3, maxObjects: 2 })).toBeNull();
    expect(limitViolation(doc(), { maxPages: 0, maxObjects: 0 })).toBeNull();
  });

  it("names the page and object limits", () => {
    expect(limitViolation(doc(), { maxPages: 2, maxObjects: 0 })?.code).toBe("TOO_MANY_PAGES");
    expect(limitViolation(doc(), { maxPages: 0, maxObjects: 1 })?.code).toBe("TOO_MANY_OBJECTS");
  });
});

describe("signFieldFor", () => {
  it("maps a new field's page id to its index in the saved file", () => {
    const d = doc(signed);
    expect(signFieldFor(d, { kind: "new", pageId: "p2", rect })).toEqual({
      kind: "new",
      pageIndex: 1,
      rect,
    });
  });

  it("passes existing and invisible fields through", () => {
    const d = doc();
    expect(signFieldFor(d, { kind: "existing", name: "Sig1" })).toEqual({
      kind: "existing",
      name: "Sig1",
    });
    expect(signFieldFor(d, { kind: "invisible" })).toEqual({ kind: "invisible" });
  });
});

describe("encryptPermissions", () => {
  it("maps the export flags onto qpdf permissions", () => {
    expect(
      encryptPermissions({
        userPassword: "",
        ownerPassword: "o",
        allowPrint: false,
        allowCopy: true,
        allowModify: false,
        allowAnnotate: true,
        allowFillForms: false,
      }),
    ).toEqual({ print: false, copy: true, modify: false, annotate: true, fillForms: false });
  });
});

describe("editSecrets and restoreEditSecrets", () => {
  it("lifts the passwords out and puts them back", () => {
    const d = doc({
      export: {
        encrypt: { userPassword: "u-pw", ownerPassword: "o-pw" },
        digitalSignature: {
          certAssetId: "cert",
          certPassword: "c-pw",
          field: { kind: "invisible" },
        },
      },
    } as Partial<EditDocumentInput>);
    const secrets = editSecrets(d);
    expect(secrets).toEqual({ userPassword: "u-pw", ownerPassword: "o-pw", certPassword: "c-pw" });
    const redacted = redactEditDocumentSecrets(d);
    expect(JSON.stringify(redacted)).not.toMatch(/u-pw|o-pw|c-pw/);
    expect(restoreEditSecrets(redacted, secrets)).toEqual(d);
  });

  it("is empty for a document without passwords", () => {
    const d = doc();
    expect(editSecrets(d)).toEqual({});
    expect(restoreEditSecrets(redactEditDocumentSecrets(d), {})).toEqual(d);
  });
});
