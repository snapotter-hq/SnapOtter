import {
  annotMetaSchema,
  type Bookmark,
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
const TRI_QUAD = [pt(0, 0), pt(10, 0), pt(0, 10), pt(10, 10)];

function issues(doc: unknown) {
  const r = editDocumentSchema.safeParse(doc);
  if (r.success) throw new Error("expected the document to be rejected");
  return r.error.issues.map((i) => ({ path: i.path, message: i.message }));
}

function docWith(patch: (d: ReturnType<typeof emptyEditDocument>) => void) {
  const second = pageRefSchema.parse({
    id: "p2",
    kind: "source",
    source: "base",
    index: 1,
    rotate: 0,
  });
  const d = emptyEditDocument([page, second]);
  patch(d);
  return d;
}

function nest(depth: number): Bookmark {
  let node: Bookmark = { title: "leaf", pageId: "p1", children: [] };
  for (let i = 1; i < depth; i++) node = { title: `n${i}`, pageId: "p1", children: [node] };
  return node;
}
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
  { ...base, id: "widgetDelete", type: "widgetDelete", xref: 9 },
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
    expect(issues(doc)).toContainEqual({
      path: ["objects", 0],
      message: "object o1 is on unknown page nope",
    });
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
    expect(issues(doc)).toContainEqual({ path: ["objects", 1], message: "duplicate object id o1" });
  });

  it("rejects duplicate page ids", () => {
    const doc = emptyEditDocument([page, { ...page }]);
    expect(issues(doc)).toContainEqual({ path: ["pages", 1], message: "duplicate page id p1" });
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
    const found = editDocumentSchema.safeParse(doc);
    expect(found.success).toBe(false);
    const hit = found.error?.issues.find((i) => i.path.join(".") === "objects.0.rect");
    expect(hit?.message).toBe("rect must have x1>=x0 and y1>=y0");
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
    const found = editDocumentSchema.safeParse(doc);
    expect(found.success).toBe(false);
    expect(found.error?.issues.some((i) => i.path.join(".") === "objects.0.target.url")).toBe(true);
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
    expect(issues(doc)).toContainEqual({
      path: ["objects", 0],
      message: "link o1 targets unknown page",
    });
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
        "widgetDelete",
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

describe("url validation", () => {
  const linkWith = (url: string) =>
    editObjectSchema.safeParse({
      ...base,
      id: "l",
      type: "link",
      rect,
      target: { kind: "url", url },
    });

  it.each(["https://example.com/a?b=1", "HTTP://EXAMPLE.COM", "mailto:a@b.c"])(
    "accepts %s",
    (url) => {
      expect(linkWith(url).success).toBe(true);
    },
  );

  it.each([
    "http:",
    "https://",
    "mailto:",
    "javascript:alert(1)",
    "data:text/html,hi",
    "ftp://example.com",
    "https://exa mple.com",
    "https://example.com/\nx",
    "https://example.com/\u0000",
    " https://example.com",
  ])("rejects %j", (url) => {
    expect(linkWith(url).success).toBe(false);
  });

  it("rejects a javascript: button action url", () => {
    const r = editObjectSchema.safeParse({
      ...base,
      id: "b",
      type: "formField",
      fieldType: "button",
      name: "go",
      rect,
      buttonAction: { kind: "url", url: "javascript:alert(1)" },
    });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.path).toContain("url");
  });
});

describe("form field names and fonts", () => {
  const field = (name: string) =>
    editObjectSchema.safeParse({
      ...base,
      id: "f",
      type: "formField",
      fieldType: "text",
      name,
      rect,
    });

  it("keeps the optional style fields and rejects bad values", () => {
    const parse = (extra: Record<string, unknown>) =>
      editObjectSchema.safeParse({
        ...base,
        id: "f",
        type: "formField",
        fieldType: "text",
        name: "a",
        rect,
        ...extra,
      });
    const style = {
      password: true,
      textColor: "#112233",
      multiSelect: true,
      editable: true,
      alignment: "center",
      fontFamily: "cour",
    };
    const ok = parse(style);
    expect(ok.success && ok.data).toMatchObject(style);
    const bare = parse({});
    expect(bare.success && "alignment" in bare.data).toBe(false);
    expect(parse({ alignment: "justify" }).success).toBe(false);
    expect(parse({ fontFamily: "comic" }).success).toBe(false);
    expect(parse({ textColor: "red" }).success).toBe(false);
  });

  it("takes choice options as strings or value/label pairs", () => {
    const parse = (options: unknown) =>
      editObjectSchema.safeParse({
        ...base,
        id: "c",
        type: "formField",
        fieldType: "combo",
        name: "country",
        rect,
        options,
      });
    const mixed = ["ca", { value: "us", label: "United States" }];
    const ok = parse(mixed);
    expect(ok.success && ok.data.type === "formField" && ok.data.options).toEqual(mixed);
    expect(parse([{ value: "us" }]).success).toBe(false);
    expect(parse([{ value: "x".repeat(501), label: "x" }]).success).toBe(false);
  });

  it("accepts dotted hierarchical names", () => {
    expect(field("form.section.name").success).toBe(true);
  });

  it.each([
    ["a NUL character", "a\u0000b"],
    ["a leading dot", ".a"],
    ["an empty segment", "a..b"],
    ["a trailing dot", "a."],
  ])("rejects a name with %s", (_label, name) => {
    const r = field(name);
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.path).toEqual(["name"]);
  });

  it("accepts original and catalog families and rejects others", () => {
    const tb = (family: string) =>
      editObjectSchema.safeParse({
        ...base,
        id: "t",
        type: "textBox",
        rect,
        text: "x",
        font: { family },
        size: 10,
        color: "#000000",
      });
    expect(tb("original").success).toBe(true);
    expect(tb("noto-serif").success).toBe(true);
    const bad = tb("comic-sans");
    expect(bad.success).toBe(false);
    expect(bad.error?.issues[0]?.path).toEqual(["font", "family"]);
  });
});

describe("bookmarks", () => {
  it("accepts nested bookmarks", () => {
    const doc = docWith((d) => {
      d.document.bookmarks = [nest(3)];
    });
    expect(editDocumentSchema.safeParse(doc).success).toBe(true);
  });

  it("accepts depth 16 and rejects depth 17", () => {
    const ok = docWith((d) => {
      d.document.bookmarks = [nest(16)];
    });
    expect(editDocumentSchema.safeParse(ok).success).toBe(true);
    const bad = docWith((d) => {
      d.document.bookmarks = [nest(17)];
    });
    expect(issues(bad).map((i) => i.message)).toContain("bookmarks nest deeper than 16 levels");
  });

  it("rejects more than 10000 bookmark nodes in total", () => {
    const doc = docWith((d) => {
      const group = {
        title: "g",
        pageId: "p1",
        children: Array.from({ length: 1000 }, () => nest(1)),
      };
      d.document.bookmarks = Array.from({ length: 10 }, () => group);
    });
    expect(issues(doc).map((i) => i.message)).toContain("more than 10000 bookmarks");
  });

  it("rejects a bookmark on an unknown page, at any depth", () => {
    const doc = docWith((d) => {
      const n = nest(3);
      n.children[0].children[0].pageId = "ghost";
      d.document.bookmarks = [n];
    });
    expect(issues(doc).map((i) => i.message)).toContain("bookmark targets unknown page ghost");
  });
});

describe("aggregate budgets", () => {
  const sizes = (doc: unknown) => issues(doc).map((i) => i.message);

  it("rejects more than 500000 ink points", () => {
    const stroke = Array.from({ length: 5000 }, () => pt(1, 1));
    const doc = docWith((d) => {
      d.objects.push(
        editObjectSchema.parse({
          ...base,
          id: "ink",
          type: "ink",
          strokes: Array.from({ length: 101 }, () => stroke),
          color: "#000000",
          width: 1,
        }),
      );
    });
    expect(sizes(doc)).toContain("more than 500000 ink points");
  });

  it("rejects more than 2000000 text characters", () => {
    const text = "a".repeat(20_000);
    const doc = docWith((d) => {
      for (let i = 0; i < 101; i++) {
        d.objects.push(
          editObjectSchema.parse({
            ...base,
            id: `t${i}`,
            type: "textBox",
            rect,
            text,
            font,
            size: 10,
            color: "#000000",
          }),
        );
      }
    });
    expect(sizes(doc)).toContain("more than 2000000 text characters");
  });

  it("rejects more than 100000 markup quads", () => {
    const quads = Array.from({ length: 2000 }, () => TRI_QUAD);
    const doc = docWith((d) => {
      for (let i = 0; i < 51; i++) {
        d.objects.push(
          editObjectSchema.parse({
            ...base,
            id: `m${i}`,
            type: "markup",
            subtype: "highlight",
            quads,
            color: "#ffff00",
          }),
        );
      }
    });
    expect(sizes(doc)).toContain("more than 100000 markup quads");
  });

  it("rejects more than 5000 form values", () => {
    const formValues: Record<string, string> = {};
    for (let i = 0; i <= 5000; i++) formValues[`f${i}`] = "x";
    const r = editDocumentSchema.safeParse(
      docWith((d) => {
        d.document.formValues = formValues;
      }),
    );
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.path).toEqual(["document", "formValues"]);
  });
});

describe("cross references", () => {
  const messages = (patch: (d: ReturnType<typeof emptyEditDocument>) => void) =>
    issues(docWith(patch)).map((i) => i.message);

  it("drops the regex field from redactSearch", () => {
    const raw = JSON.parse(JSON.stringify(emptyEditDocument([page])));
    raw.document.redactSearch = [{ query: "x", regex: true }];
    const parsed = editDocumentSchema.parse(raw);
    expect(parsed.document.redactSearch[0]).not.toHaveProperty("regex");
    expect(parsed.document.redactSearch[0]?.query).toBe("x");
  });

  it("rejects page labels that start on an unknown page", () => {
    expect(
      messages((d) => {
        d.document.pageLabels = [{ startPageId: "ghost", style: "D", prefix: "", firstNumber: 1 }];
      }),
    ).toContain("page label starts on unknown page ghost");
  });

  it("rejects redactSearch page ids that do not exist", () => {
    expect(
      messages((d) => {
        d.document.redactSearch = [
          {
            query: "x",
            caseSensitive: false,
            wholeWord: false,
            pageIds: ["p1", "ghost"],
            fill: "#000000",
          },
        ];
      }),
    ).toContain("redaction search targets unknown page ghost");
  });

  it("rejects a new signature field on an unknown page", () => {
    expect(
      messages((d) => {
        d.export.digitalSignature = {
          certAssetId: "c",
          certPassword: "x",
          field: { kind: "new", pageId: "ghost", rect },
          reason: "",
          location: "",
          contactInfo: "",
        };
      }),
    ).toContain("signature field is on unknown page ghost");
  });

  it("requires an asset for image watermarks and text for text watermarks", () => {
    const wm =
      (kind: "text" | "image", extra: object) => (d: ReturnType<typeof emptyEditDocument>) => {
        d.document.watermark = {
          kind,
          text: "",
          font: { family: "noto-sans", bold: false, italic: false },
          size: 10,
          color: "#000000",
          opacity: 0.25,
          rotation: 45,
          position: "center",
          layer: "over",
          pages: "all",
          ...extra,
        };
      };
    expect(messages(wm("image", {}))).toContain("image watermark needs an assetId");
    expect(messages(wm("text", {}))).toContain("text watermark needs text");
    expect(editDocumentSchema.safeParse(docWith(wm("image", { assetId: "a1" }))).success).toBe(
      true,
    );
    expect(editDocumentSchema.safeParse(docWith(wm("text", { text: "DRAFT" }))).success).toBe(true);
  });
});

describe("annotation meta", () => {
  it("keeps an optional creation time and bounds its length", () => {
    expect(annotMetaSchema.parse({}).createdAt).toBeUndefined();
    expect(annotMetaSchema.parse({ createdAt: "2026-12-22T08:00:00.000Z" }).createdAt).toBe(
      "2026-12-22T08:00:00.000Z",
    );
    expect(annotMetaSchema.safeParse({ createdAt: "x".repeat(41) }).success).toBe(false);
  });
});

describe("shape fidelity fields", () => {
  const shape = (extra: Record<string, unknown>) =>
    editObjectSchema.safeParse({ ...base, id: "s", type: "shape", ...strokeStyle, ...extra });

  it("accepts lineEnds on line, arrow and polyline", () => {
    for (const kind of ["line", "arrow"]) {
      const r = shape({
        shape: kind,
        points: [pt(0, 0), pt(9, 9)],
        lineEnds: ["Circle", "ClosedArrow"],
      });
      expect(r.success).toBe(true);
    }
    expect(shape({ shape: "polyline", points: tri, lineEnds: ["Slash", "None"] }).success).toBe(
      true,
    );
  });

  it("rejects an unknown line ending or a wrong tuple length", () => {
    const points = [pt(0, 0), pt(9, 9)];
    expect(shape({ shape: "line", points, lineEnds: ["Bogus", "None"] }).success).toBe(false);
    expect(shape({ shape: "line", points, lineEnds: ["None"] }).success).toBe(false);
  });

  it("accepts cloudIntensity 1 or 2 only", () => {
    expect(shape({ shape: "cloud", points: tri, cloudIntensity: 1 }).success).toBe(true);
    expect(shape({ shape: "cloud", points: tri, cloudIntensity: 2 }).success).toBe(true);
    expect(shape({ shape: "cloud", points: tri, cloudIntensity: 3 }).success).toBe(false);
  });

  it("leaves both fields optional", () => {
    expect(shape({ shape: "cloud", points: tri }).success).toBe(true);
    expect(shape({ shape: "arrow", points: [pt(0, 0), pt(9, 9)] }).success).toBe(true);
  });
});
