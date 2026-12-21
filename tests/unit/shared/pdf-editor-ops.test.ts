import {
  type EditObject,
  editDocumentSchema,
  editObjectSchema,
  emptyEditDocument,
  PDF_EDITOR_OPS_VERSION,
  pageRefSchema,
  redactEditDocumentSecrets,
  STAMP_PRESETS,
} from "@snapotter/shared";
import { describe, expect, it } from "vitest";

const page = pageRefSchema.parse({ id: "p1", kind: "source", source: "base", index: 0, rotate: 0 });
const rect = { x0: 0, y0: 0, x1: 10, y1: 10 };
const pt = (x: number, y: number) => ({ x, y });
const base = { pageId: "p1" };
const font = { family: "noto-sans" };
const tri = [pt(0, 0), pt(10, 0), pt(5, 10)];
const strokeStyle = { color: "#ff0000" };

// Raw (input-shaped) samples, one per object type and per shape, stamp kind and field type.
const RAW_SAMPLES: unknown[] = [
  {
    ...base,
    id: "textEdit",
    type: "textEdit",
    bbox: rect,
    origin: pt(0, 8),
    dir: [1, 0],
    originalText: "Hello",
    text: "World",
    font,
    originalFont: { name: "Helvetica", xref: 12, flags: 0 },
    size: 11,
    color: "#000000",
  },
  { ...base, id: "textBox", type: "textBox", rect, text: "Hi", font, size: 12, color: "#112233" },
  { ...base, id: "image", type: "image", rect, assetId: "asset1" },
  { ...base, id: "whiteout", type: "whiteout", rect, color: "#ffffff" },
  {
    ...base,
    id: "linkUrl",
    type: "link",
    rect,
    target: { kind: "url", url: "https://example.com" },
  },
  { ...base, id: "linkPage", type: "link", rect, target: { kind: "page", pageId: "p1", y: 5 } },
  {
    ...base,
    id: "markup",
    type: "markup",
    subtype: "highlight",
    quads: [[pt(0, 0), pt(10, 0), pt(0, 10), pt(10, 10)]],
    color: "#ffff00",
  },
  { ...base, id: "note", type: "note", point: pt(3, 3) },
  { ...base, id: "ink", type: "ink", strokes: [[pt(0, 0), pt(5, 5)]], color: "#0000ff", width: 2 },
  { ...base, id: "shapeRect", type: "shape", shape: "rect", rect, ...strokeStyle },
  { ...base, id: "shapeEllipse", type: "shape", shape: "ellipse", rect, ...strokeStyle },
  {
    ...base,
    id: "shapeLine",
    type: "shape",
    shape: "line",
    points: [pt(0, 0), pt(9, 9)],
    ...strokeStyle,
  },
  {
    ...base,
    id: "shapeArrow",
    type: "shape",
    shape: "arrow",
    points: [pt(0, 0), pt(9, 9)],
    ...strokeStyle,
  },
  {
    ...base,
    id: "shapePolyline",
    type: "shape",
    shape: "polyline",
    points: tri,
    ...strokeStyle,
  },
  { ...base, id: "shapePolygon", type: "shape", shape: "polygon", points: tri, ...strokeStyle },
  { ...base, id: "shapeCloud", type: "shape", shape: "cloud", points: tri, ...strokeStyle },
  {
    ...base,
    id: "stampPreset",
    type: "stamp",
    rect,
    stamp: { kind: "preset", name: STAMP_PRESETS[0] },
  },
  {
    ...base,
    id: "stampText",
    type: "stamp",
    rect,
    stamp: { kind: "text", text: "PAID", color: "#00aa00" },
  },
  {
    ...base,
    id: "stampImage",
    type: "stamp",
    rect,
    stamp: { kind: "image", assetId: "asset2" },
  },
  {
    ...base,
    id: "measure",
    type: "measure",
    kind: "distance",
    points: [pt(0, 0), pt(72, 0)],
    scale: { pdfPoints: 72, value: 1, unit: "in" },
  },
  { ...base, id: "redaction", type: "redaction", rects: [rect] },
  ...(["text", "checkbox", "radio", "combo", "list", "signature", "button"] as const).map((t) => ({
    ...base,
    id: `field-${t}`,
    type: "formField",
    fieldType: t,
    name: `form.${t}`,
    rect,
  })),
  { ...base, id: "annotPatch", type: "annotPatch", xref: 7, rect },
  { ...base, id: "annotDelete", type: "annotDelete", xref: 8 },
];

const ALL_OBJECT_SAMPLES: EditObject[] = RAW_SAMPLES.map((o) => editObjectSchema.parse(o));

describe("editDocumentSchema", () => {
  it("accepts the empty document", () => {
    const doc = emptyEditDocument([page]);
    expect(editDocumentSchema.parse(doc)).toEqual(doc);
    expect(doc.version).toBe(PDF_EDITOR_OPS_VERSION);
  });

  it("rejects an object on an unknown page", () => {
    const doc = emptyEditDocument([page]);
    doc.objects.push({
      id: "o1",
      pageId: "nope",
      type: "whiteout",
      rect,
      color: "#ffffff",
    });
    expect(() => editDocumentSchema.parse(doc)).toThrow(/unknown page/);
  });

  it("rejects duplicate object ids", () => {
    const doc = emptyEditDocument([page]);
    const w = {
      id: "o1",
      pageId: "p1",
      type: "whiteout" as const,
      rect: { x0: 0, y0: 0, x1: 1, y1: 1 },
      color: "#ffffff",
    };
    doc.objects.push(w, { ...w });
    expect(() => editDocumentSchema.parse(doc)).toThrow(/duplicate/);
  });

  it("rejects duplicate page ids", () => {
    const doc = emptyEditDocument([page, { ...page }]);
    expect(() => editDocumentSchema.parse(doc)).toThrow(/duplicate page/);
  });

  it("rejects an inverted rect", () => {
    const doc = emptyEditDocument([page]);
    doc.objects.push({
      id: "o1",
      pageId: "p1",
      type: "whiteout",
      rect: { x0: 10, y0: 0, x1: 1, y1: 1 },
      color: "#ffffff",
    });
    expect(() => editDocumentSchema.parse(doc)).toThrow();
  });

  it("rejects javascript: links", () => {
    const doc = emptyEditDocument([page]);
    doc.objects.push({
      id: "o1",
      pageId: "p1",
      type: "link",
      rect: { x0: 0, y0: 0, x1: 1, y1: 1 },
      target: { kind: "url", url: "javascript:alert(1)" },
    });
    expect(() => editDocumentSchema.parse(doc)).toThrow();
  });

  it("rejects a page link to an unknown page", () => {
    const doc = emptyEditDocument([page]);
    doc.objects.push({
      id: "o1",
      pageId: "p1",
      type: "link",
      rect,
      target: { kind: "page", pageId: "ghost" },
    });
    expect(() => editDocumentSchema.parse(doc)).toThrow(/unknown page/);
  });

  it("requires at least one page", () => {
    expect(() => editDocumentSchema.parse(emptyEditDocument([]))).toThrow();
  });

  it("accepts every object type", () => {
    const doc = emptyEditDocument([page]);
    doc.objects.push(...ALL_OBJECT_SAMPLES);
    expect(() => editDocumentSchema.parse(doc)).not.toThrow();
  });

  it("samples cover every object type, shape, stamp kind and field type", () => {
    const types = new Set(ALL_OBJECT_SAMPLES.map((o) => o.type));
    expect([...types].sort()).toEqual(
      [
        "textEdit",
        "textBox",
        "image",
        "whiteout",
        "link",
        "markup",
        "note",
        "ink",
        "shape",
        "stamp",
        "measure",
        "redaction",
        "formField",
        "annotPatch",
        "annotDelete",
      ].sort(),
    );
    const shapes = ALL_OBJECT_SAMPLES.flatMap((o) => (o.type === "shape" ? [o.shape] : []));
    expect(shapes.sort()).toEqual(
      ["rect", "ellipse", "line", "arrow", "polyline", "polygon", "cloud"].sort(),
    );
    const stamps = ALL_OBJECT_SAMPLES.flatMap((o) => (o.type === "stamp" ? [o.stamp.kind] : []));
    expect(stamps.sort()).toEqual(["image", "preset", "text"]);
    const fields = ALL_OBJECT_SAMPLES.flatMap((o) => (o.type === "formField" ? [o.fieldType] : []));
    expect(fields).toHaveLength(7);
  });

  it("applies defaults when parsing minimal input", () => {
    const parsed = editObjectSchema.parse({
      ...base,
      id: "tb",
      type: "textBox",
      rect,
      text: "x",
      font,
      size: 10,
      color: "#000000",
    });
    expect(parsed.type === "textBox" && parsed.mode).toBe("content");
    expect(parsed.type === "textBox" && parsed.font.bold).toBe(false);
  });

  it("rejects bad ids and colors", () => {
    expect(() =>
      editObjectSchema.parse({ ...base, id: "bad id!", type: "whiteout", rect }),
    ).toThrow();
    expect(() =>
      editObjectSchema.parse({ ...base, id: "w", type: "whiteout", rect, color: "red" }),
    ).toThrow();
  });
});

describe("redactEditDocumentSecrets", () => {
  it("removes both passwords and the cert password and keeps the rest", () => {
    const doc = emptyEditDocument([page]);
    doc.export.encrypt = {
      userPassword: "user-secret",
      ownerPassword: "owner-secret",
      allowPrint: true,
      allowCopy: false,
      allowModify: false,
      allowAnnotate: true,
      allowFillForms: true,
    };
    doc.export.digitalSignature = {
      certAssetId: "cert1",
      certPassword: "cert-secret",
      field: { kind: "invisible" },
      reason: "r",
      location: "l",
      contactInfo: "c",
    };
    const out = redactEditDocumentSecrets(doc);
    const json = JSON.stringify(out);
    expect(json).not.toContain("user-secret");
    expect(json).not.toContain("owner-secret");
    expect(json).not.toContain("cert-secret");
    expect(out.export.encrypt?.userPassword).toBe("<redacted>");
    expect(out.export.encrypt?.ownerPassword).toBe("<redacted>");
    expect(out.export.digitalSignature?.certPassword).toBe("<redacted>");

    const restored = structuredClone(out);
    restored.export.encrypt = doc.export.encrypt;
    restored.export.digitalSignature = doc.export.digitalSignature;
    expect(restored).toEqual(doc);
    expect(doc.export.encrypt.ownerPassword).toBe("owner-secret");
  });

  it("passes a document without secrets through unchanged", () => {
    const doc = emptyEditDocument([page]);
    expect(redactEditDocumentSecrets(doc)).toEqual(doc);
  });
});
