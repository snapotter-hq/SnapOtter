import { z } from "zod";
import { findPdfEditorFont } from "./fonts.js";

export const PDF_EDITOR_OPS_VERSION = 1;

const num = z.number().finite();
const ID = /^[A-Za-z0-9_-]{1,64}$/;
export const idSchema = z.string().regex(ID);
export const colorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const opacitySchema = z.number().min(0).max(1);
export const pointSchema = z.object({ x: num, y: num });
export const rectSchema = z
  .object({ x0: num, y0: num, x1: num, y1: num })
  .refine((r) => r.x1 >= r.x0 && r.y1 >= r.y0, "rect must have x1>=x0 and y1>=y0");
/** PyMuPDF Quad order: upper-left, upper-right, lower-left, lower-right. */
export const quadSchema = z.tuple([pointSchema, pointSchema, pointSchema, pointSchema]);
const rotationSchema = z.number().min(-360).max(360);
const pageRotateSchema = z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]);
const text = (max: number) => z.string().max(max);

export const fontSpecSchema = z.object({
  /** Catalog id from fonts.ts, or "original" to reuse the span's embedded font. */
  family: z
    .string()
    .max(64)
    .refine((f) => f === "original" || findPdfEditorFont(f) !== undefined, "unknown font family"),
  bold: z.boolean().default(false),
  italic: z.boolean().default(false),
});

export const replySchema = z.object({
  id: idSchema,
  contents: text(10_000),
  createdAt: z.string().max(40),
});
export const annotMetaSchema = z.object({
  contents: text(10_000).default(""),
  replies: z.array(replySchema).max(200).default([]),
  status: z.enum(["none", "accepted", "rejected", "completed", "cancelled"]).default("none"),
  /** When the annotation was made in the editor, for the comment list; the server uses the job date. */
  createdAt: z.string().max(40).optional(),
});

const base = { id: idSchema, pageId: idSchema };
const annotBase = {
  ...base,
  meta: annotMetaSchema.optional(),
  replacesXref: z.number().int().positive().optional(),
};

const textEditSchema = z.object({
  ...base,
  type: z.literal("textEdit"),
  bbox: rectSchema,
  origin: pointSchema,
  /** Unit direction vector of the line, [1,0] for horizontal text. */
  dir: z.tuple([num, num]),
  originalText: text(20_000),
  text: text(20_000),
  font: fontSpecSchema,
  originalFont: z.object({
    name: text(256),
    xref: z.number().int().nonnegative().nullable(),
    flags: z.number().int(),
  }),
  size: z.number().min(1).max(1000),
  color: colorSchema,
  /** Span came from an OCR invisible text layer: also repaint the image under it. */
  ocr: z.boolean().default(false),
});

const textBoxSchema = z.object({
  ...base,
  type: z.literal("textBox"),
  rect: rectSchema,
  rotation: rotationSchema.default(0),
  text: text(20_000),
  font: fontSpecSchema,
  underline: z.boolean().default(false),
  size: z.number().min(1).max(1000),
  color: colorSchema,
  align: z.enum(["left", "center", "right", "justify"]).default("left"),
  lineHeight: z.number().min(0.8).max(3).default(1.2),
  background: colorSchema.nullable().default(null),
  border: z
    .object({ color: colorSchema, width: z.number().min(0).max(50) })
    .nullable()
    .default(null),
  opacity: opacitySchema.default(1),
  /** content: drawn into the page; annotation: a FreeText annotation. */
  mode: z.enum(["content", "annotation"]).default("content"),
});

const imageSchema = z.object({
  ...base,
  type: z.literal("image"),
  rect: rectSchema,
  rotation: rotationSchema.default(0),
  assetId: idSchema,
  opacity: opacitySchema.default(1),
  /** Crop in fractions of the source image. */
  crop: z
    .object({
      x0: z.number().min(0).max(1),
      y0: z.number().min(0).max(1),
      x1: z.number().min(0).max(1),
      y1: z.number().min(0).max(1),
    })
    .nullable()
    .default(null),
  role: z.enum(["image", "signature", "initials"]).default("image"),
});

const whiteoutSchema = z.object({
  ...base,
  type: z.literal("whiteout"),
  rect: rectSchema,
  color: colorSchema.default("#ffffff"),
});

function isSafeUrl(raw: string): boolean {
  for (let i = 0; i < raw.length; i++) {
    const c = raw.charCodeAt(i);
    if (c <= 0x20 || (c >= 0x7f && c <= 0x9f)) return false;
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol === "http:" || url.protocol === "https:") return url.hostname !== "";
  if (url.protocol === "mailto:") return url.pathname !== "";
  return false;
}

const urlSchema = z
  .string()
  .max(2048)
  .refine(isSafeUrl, "only http(s) links with a host and mailto links with an address");
const linkSchema = z.object({
  ...base,
  type: z.literal("link"),
  rect: rectSchema,
  target: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("url"), url: urlSchema }),
    z.object({ kind: z.literal("page"), pageId: idSchema, y: num.optional() }),
  ]),
  replacesXref: z.number().int().positive().optional(),
});

const markupSchema = z.object({
  ...annotBase,
  type: z.literal("markup"),
  subtype: z.enum(["highlight", "underline", "strikeout", "squiggly"]),
  quads: z.array(quadSchema).min(1).max(2000),
  color: colorSchema,
  opacity: opacitySchema.default(1),
});

const noteSchema = z.object({
  ...annotBase,
  type: z.literal("note"),
  point: pointSchema,
  color: colorSchema.default("#ffd400"),
  icon: z
    .enum(["Comment", "Note", "Help", "Insert", "Key", "NewParagraph", "Paragraph"])
    .default("Comment"),
});

const inkSchema = z.object({
  ...annotBase,
  type: z.literal("ink"),
  strokes: z.array(z.array(pointSchema).min(1).max(5000)).min(1).max(500),
  color: colorSchema,
  width: z.number().min(0.25).max(100),
  opacity: opacitySchema.default(1),
});

const strokeStyle = {
  color: colorSchema,
  fill: colorSchema.nullable().default(null),
  width: z.number().min(0).max(100).default(1),
  dash: z.array(z.number().min(0).max(100)).max(8).nullable().default(null),
  opacity: opacitySchema.default(1),
};
export const LINE_ENDS = [
  "None",
  "Square",
  "Circle",
  "Diamond",
  "OpenArrow",
  "ClosedArrow",
  "Butt",
  "ROpenArrow",
  "RClosedArrow",
  "Slash",
] as const;
const lineEndSchema = z.enum(LINE_ENDS);
/** Start and end decoration of a line, arrow or polyline; arrow defaults to None and OpenArrow. */
const lineEnds = { lineEnds: z.tuple([lineEndSchema, lineEndSchema]).optional() };

const shapeSchema = z.discriminatedUnion("shape", [
  z.object({
    ...annotBase,
    type: z.literal("shape"),
    shape: z.literal("rect"),
    rect: rectSchema,
    ...strokeStyle,
  }),
  z.object({
    ...annotBase,
    type: z.literal("shape"),
    shape: z.literal("ellipse"),
    rect: rectSchema,
    ...strokeStyle,
  }),
  z.object({
    ...annotBase,
    type: z.literal("shape"),
    shape: z.literal("line"),
    points: z.array(pointSchema).length(2),
    ...lineEnds,
    ...strokeStyle,
  }),
  z.object({
    ...annotBase,
    type: z.literal("shape"),
    shape: z.literal("arrow"),
    points: z.array(pointSchema).length(2),
    ...lineEnds,
    ...strokeStyle,
  }),
  z.object({
    ...annotBase,
    type: z.literal("shape"),
    shape: z.literal("polyline"),
    points: z.array(pointSchema).min(2).max(1000),
    ...lineEnds,
    ...strokeStyle,
  }),
  z.object({
    ...annotBase,
    type: z.literal("shape"),
    shape: z.literal("polygon"),
    points: z.array(pointSchema).min(3).max(1000),
    ...strokeStyle,
  }),
  z.object({
    ...annotBase,
    type: z.literal("shape"),
    shape: z.literal("cloud"),
    points: z.array(pointSchema).min(3).max(1000),
    /** Scallop size of the cloud border: 1 small, 2 large (the default). */
    cloudIntensity: z.union([z.literal(1), z.literal(2)]).optional(),
    ...strokeStyle,
  }),
]);

export const STAMP_PRESETS = [
  "Approved",
  "AsIs",
  "Confidential",
  "Departmental",
  "Draft",
  "Experimental",
  "Expired",
  "Final",
  "ForComment",
  "ForPublicRelease",
  "NotApproved",
  "NotForPublicRelease",
  "Sold",
  "TopSecret",
] as const;
const stampSchema = z.object({
  ...annotBase,
  type: z.literal("stamp"),
  rect: rectSchema,
  rotation: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]).default(0),
  stamp: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("preset"), name: z.enum(STAMP_PRESETS) }),
    z.object({ kind: z.literal("text"), text: text(200).min(1), color: colorSchema }),
    z.object({ kind: z.literal("image"), assetId: idSchema }),
  ]),
});

export const measureScaleSchema = z.object({
  /** `pdfPoints` on the page correspond to `value` units in the real world. */
  pdfPoints: z.number().positive(),
  value: z.number().positive(),
  unit: z.enum(["mm", "cm", "m", "in", "ft"]),
});
const measureSchema = z.object({
  ...annotBase,
  type: z.literal("measure"),
  kind: z.enum(["distance", "perimeter", "area"]),
  points: z.array(pointSchema).min(2).max(1000),
  scale: measureScaleSchema,
  color: colorSchema.default("#e11d48"),
  width: z.number().min(0.25).max(20).default(1),
});

const redactionSchema = z.object({
  ...base,
  type: z.literal("redaction"),
  rects: z.array(rectSchema).min(1).max(2000),
  fill: colorSchema.default("#000000"),
  overlayText: text(200).default(""),
  /**
   * "area" (a drawn box, the default) removes every character it touches;
   * "text" (a text selection) removes only the characters it covers, so
   * neighbouring lines at tight leading survive.
   */
  source: z.enum(["area", "text"]).optional(),
});

const formFieldSchema = z.object({
  ...base,
  type: z.literal("formField"),
  fieldType: z.enum(["text", "checkbox", "radio", "combo", "list", "signature", "button"]),
  name: z
    .string()
    .min(1)
    .max(256)
    .regex(/^[^.]+(\.[^.]+)*$/)
    .refine((n) => !n.includes(String.fromCharCode(0)), "field name must not contain NUL"),
  rect: rectSchema,
  tooltip: text(500).default(""),
  required: z.boolean().default(false),
  readOnly: z.boolean().default(false),
  defaultValue: text(10_000).default(""),
  /**
   * Choices of a combo or list box: a string when the shown label is the
   * export value, or {value, label} written as an [export, display] /Opt pair.
   */
  options: z
    .array(z.union([text(500), z.object({ value: text(500), label: text(500) })]))
    .max(500)
    .default([]),
  exportValue: text(200).default("Yes"),
  multiline: z.boolean().default(false),
  maxLength: z.number().int().min(0).max(100_000).default(0),
  comb: z.boolean().default(false),
  fontSize: z.number().min(0).max(200).default(0),
  buttonLabel: text(200).default(""),
  buttonAction: z
    .discriminatedUnion("kind", [
      z.object({ kind: z.literal("none") }),
      z.object({ kind: z.literal("reset") }),
      z.object({ kind: z.literal("url"), url: urlSchema }),
    ])
    .default({ kind: "none" }),
  /** Text field that hides what is typed (Ff bit 14). */
  password: z.boolean().optional(),
  /** Text color of the typed value; absent keeps black. */
  textColor: colorSchema.optional(),
  /** List box that allows several picks (Ff bit 22). */
  multiSelect: z.boolean().optional(),
  /** Combo box that also takes typed text (Ff bit 19). */
  editable: z.boolean().optional(),
  /** Text alignment, written as /Q 0, 1 or 2. */
  alignment: z.enum(["left", "center", "right"]).optional(),
  /** Base-14 family of the typed value: Helvetica, Times or Courier. */
  fontFamily: z.enum(["helv", "tiro", "cour"]).optional(),
  /** Replace an existing widget by xref (edit = delete + recreate with the same name). */
  replacesXref: z.number().int().positive().optional(),
});

const annotPatchSchema = z.object({
  ...base,
  type: z.literal("annotPatch"),
  xref: z.number().int().positive(),
  rect: rectSchema.optional(),
  meta: annotMetaSchema.optional(),
});
const annotDeleteSchema = z.object({
  ...base,
  type: z.literal("annotDelete"),
  xref: z.number().int().positive(),
});

/** Delete one existing widget by xref, e.g. a single radio button of a group; the group goes with its last button. */
const widgetDeleteSchema = z.object({
  ...base,
  type: z.literal("widgetDelete"),
  xref: z.number().int().positive(),
});

export const editObjectSchema = z.union([
  textEditSchema,
  textBoxSchema,
  imageSchema,
  whiteoutSchema,
  linkSchema,
  markupSchema,
  noteSchema,
  inkSchema,
  shapeSchema,
  stampSchema,
  measureSchema,
  redactionSchema,
  formFieldSchema,
  annotPatchSchema,
  annotDeleteSchema,
  widgetDeleteSchema,
]);

export const pageRefSchema = z.discriminatedUnion("kind", [
  z.object({
    id: idSchema,
    kind: z.literal("source"),
    /** "base" is the session PDF; otherwise the asset id of an inserted PDF. */
    source: z.union([z.literal("base"), idSchema]),
    index: z.number().int().min(0),
    rotate: pageRotateSchema,
    cropBox: rectSchema.nullable().default(null),
  }),
  z.object({
    id: idSchema,
    kind: z.literal("blank"),
    width: z.number().min(36).max(14_400),
    height: z.number().min(36).max(14_400),
    rotate: pageRotateSchema,
    cropBox: rectSchema.nullable().default(null),
  }),
  z.object({
    id: idSchema,
    kind: z.literal("image"),
    assetId: idSchema,
    width: z.number().min(36).max(14_400),
    height: z.number().min(36).max(14_400),
    rotate: pageRotateSchema,
    cropBox: rectSchema.nullable().default(null),
  }),
]);

const pageRange = z.union([
  z.literal("all"),
  z.object({ from: z.number().int().min(1), to: z.number().int().min(1) }),
]);
const textStyle = {
  font: fontSpecSchema,
  size: z.number().min(4).max(200).default(10),
  color: colorSchema.default("#000000"),
};
const triple = z.object({
  left: text(500).default(""),
  center: text(500).default(""),
  right: text(500).default(""),
});

export type Bookmark = { title: string; pageId: string; y?: number; children: Bookmark[] };
export const bookmarkSchema: z.ZodType<Bookmark> = z.lazy(() =>
  z.object({
    title: z.string().min(1).max(500),
    pageId: idSchema,
    y: num.optional(),
    children: z.array(bookmarkSchema).max(1000),
  }),
);

const MAX_FORM_VALUES = 5000;

export const documentOpsSchema = z.object({
  formValues: z
    .record(
      z.string().max(256),
      z.union([z.string().max(100_000), z.boolean(), z.array(z.string().max(500)).max(500)]),
    )
    .refine((r) => Object.keys(r).length <= MAX_FORM_VALUES, "too many form values")
    .default({}),
  deleteFields: z.array(z.string().max(256)).max(5000).default([]),
  redactSearch: z
    .array(
      z.object({
        query: z.string().min(1).max(500),
        caseSensitive: z.boolean().default(false),
        wholeWord: z.boolean().default(false),
        pageIds: z.union([z.literal("all"), z.array(idSchema)]).default("all"),
        fill: colorSchema.default("#000000"),
      }),
    )
    .max(100)
    .default([]),
  replaceAll: z
    .array(
      z.object({
        find: z.string().min(1).max(500),
        replace: z.string().max(500),
        caseSensitive: z.boolean().default(false),
        wholeWord: z.boolean().default(false),
      }),
    )
    .max(100)
    .default([]),
  bookmarks: z.array(bookmarkSchema).max(5000).nullable().default(null),
  metadata: z
    .object({ title: text(1000), author: text(1000), subject: text(1000), keywords: text(2000) })
    .nullable()
    .default(null),
  pageLabels: z
    .array(
      z.object({
        startPageId: idSchema,
        style: z.enum(["D", "r", "R", "a", "A", ""]),
        prefix: text(50).default(""),
        firstNumber: z.number().int().min(1).default(1),
      }),
    )
    .max(1000)
    .nullable()
    .default(null),
  headerFooter: z
    .object({
      header: triple,
      footer: triple,
      ...textStyle,
      margin: z.number().min(0).max(200).default(24),
      pages: pageRange.default("all"),
      skipFirst: z.boolean().default(false),
    })
    .nullable()
    .default(null),
  bates: z
    .object({
      prefix: text(50).default(""),
      suffix: text(50).default(""),
      start: z.number().int().min(0).default(1),
      digits: z.number().int().min(1).max(12).default(6),
      position: z
        .enum([
          "top-left",
          "top-center",
          "top-right",
          "bottom-left",
          "bottom-center",
          "bottom-right",
        ])
        .default("bottom-right"),
      ...textStyle,
      margin: z.number().min(0).max(200).default(24),
      pages: pageRange.default("all"),
    })
    .nullable()
    .default(null),
  watermark: z
    .object({
      kind: z.enum(["text", "image"]),
      text: text(500).default(""),
      assetId: idSchema.optional(),
      ...textStyle,
      opacity: opacitySchema.default(0.25),
      rotation: rotationSchema.default(45),
      position: z.enum(["center", "tile"]).default("center"),
      layer: z.enum(["over", "under"]).default("over"),
      pages: pageRange.default("all"),
    })
    .nullable()
    .default(null),
  attachments: z
    .object({
      add: z
        .array(
          z.object({
            assetId: idSchema,
            name: z.string().min(1).max(255),
            description: text(1000).default(""),
          }),
        )
        .max(100)
        .default([]),
      remove: z.array(z.string().max(255)).max(1000).default([]),
    })
    .default({ add: [], remove: [] }),
});

export const exportOptionsSchema = z.object({
  flatten: z.boolean().default(false),
  scrubMetadata: z.boolean().default(false),
  linearize: z.boolean().default(false),
  encrypt: z
    .object({
      userPassword: z.string().max(256).default(""),
      ownerPassword: z.string().min(1).max(256),
      allowPrint: z.boolean().default(true),
      allowCopy: z.boolean().default(true),
      allowModify: z.boolean().default(false),
      allowAnnotate: z.boolean().default(true),
      allowFillForms: z.boolean().default(true),
    })
    .nullable()
    .default(null),
  digitalSignature: z
    .object({
      certAssetId: idSchema,
      certPassword: z.string().max(1024),
      field: z.discriminatedUnion("kind", [
        z.object({ kind: z.literal("existing"), name: z.string().min(1).max(256) }),
        z.object({ kind: z.literal("new"), pageId: idSchema, rect: rectSchema }),
        z.object({ kind: z.literal("invisible") }),
      ]),
      reason: text(500).default(""),
      location: text(500).default(""),
      contactInfo: text(500).default(""),
    })
    .nullable()
    .default(null),
});

const MAX_INK_POINTS = 500_000;
const MAX_TEXT_CHARS = 2_000_000;
const MAX_MARKUP_QUADS = 100_000;
const MAX_BOOKMARK_DEPTH = 16;
const MAX_BOOKMARKS = 10_000;

export const editDocumentSchema = z
  .object({
    version: z.literal(PDF_EDITOR_OPS_VERSION),
    pages: z.array(pageRefSchema).min(1).max(20_000),
    objects: z.array(editObjectSchema).max(50_000),
    document: documentOpsSchema,
    export: exportOptionsSchema,
  })
  .superRefine((doc, ctx) => {
    const issue = (message: string, path: (string | number)[] = []) =>
      ctx.addIssue({ code: "custom", message, path });
    const pageIds = new Set<string>();
    doc.pages.forEach((p, i) => {
      if (pageIds.has(p.id)) issue(`duplicate page id ${p.id}`, ["pages", i]);
      pageIds.add(p.id);
    });
    const objectIds = new Set<string>();
    let inkPoints = 0;
    let textChars = 0;
    let quads = 0;
    doc.objects.forEach((o, i) => {
      if (objectIds.has(o.id)) issue(`duplicate object id ${o.id}`, ["objects", i]);
      objectIds.add(o.id);
      if (!pageIds.has(o.pageId))
        issue(`object ${o.id} is on unknown page ${o.pageId}`, ["objects", i]);
      if (o.type === "link" && o.target.kind === "page" && !pageIds.has(o.target.pageId))
        issue(`link ${o.id} targets unknown page`, ["objects", i]);
      if (o.type === "ink") for (const s of o.strokes) inkPoints += s.length;
      if (o.type === "textEdit" || o.type === "textBox") textChars += o.text.length;
      if (o.type === "markup") quads += o.quads.length;
    });
    // Per-object caps are in the schemas and the route body limit is the outer backstop;
    // these bound the sum so many small-but-legal objects cannot stall the Python apply step.
    if (inkPoints > MAX_INK_POINTS) issue(`more than ${MAX_INK_POINTS} ink points`, ["objects"]);
    if (textChars > MAX_TEXT_CHARS)
      issue(`more than ${MAX_TEXT_CHARS} text characters`, ["objects"]);
    if (quads > MAX_MARKUP_QUADS) issue(`more than ${MAX_MARKUP_QUADS} markup quads`, ["objects"]);

    const ops = doc.document;
    if (ops.bookmarks) {
      let count = 0;
      const stack: { node: Bookmark; depth: number }[] = ops.bookmarks.map((node) => ({
        node,
        depth: 1,
      }));
      let tooDeep = false;
      let tooMany = false;
      while (stack.length > 0) {
        const item = stack.pop() as { node: Bookmark; depth: number };
        count++;
        if (!pageIds.has(item.node.pageId))
          issue(`bookmark targets unknown page ${item.node.pageId}`, ["document", "bookmarks"]);
        if (item.depth > MAX_BOOKMARK_DEPTH) {
          tooDeep = true;
          continue;
        }
        if (count > MAX_BOOKMARKS) {
          tooMany = true;
          break;
        }
        for (const child of item.node.children) stack.push({ node: child, depth: item.depth + 1 });
      }
      if (tooDeep)
        issue(`bookmarks nest deeper than ${MAX_BOOKMARK_DEPTH} levels`, ["document", "bookmarks"]);
      if (tooMany) issue(`more than ${MAX_BOOKMARKS} bookmarks`, ["document", "bookmarks"]);
    }
    ops.pageLabels?.forEach((l, i) => {
      if (!pageIds.has(l.startPageId))
        issue(`page label starts on unknown page ${l.startPageId}`, ["document", "pageLabels", i]);
    });
    ops.redactSearch.forEach((r, i) => {
      if (r.pageIds === "all") return;
      for (const id of r.pageIds)
        if (!pageIds.has(id))
          issue(`redaction search targets unknown page ${id}`, ["document", "redactSearch", i]);
    });
    const wm = ops.watermark;
    if (wm?.kind === "image" && !wm.assetId)
      issue("image watermark needs an assetId", ["document", "watermark"]);
    if (wm?.kind === "text" && wm.text.length === 0)
      issue("text watermark needs text", ["document", "watermark"]);
    const field = doc.export.digitalSignature?.field;
    if (field?.kind === "new" && !pageIds.has(field.pageId))
      issue(`signature field is on unknown page ${field.pageId}`, [
        "export",
        "digitalSignature",
        "field",
      ]);
  });

export type EditDocument = z.infer<typeof editDocumentSchema>;
export type EditDocumentInput = z.input<typeof editDocumentSchema>;
export type EditObject = z.infer<typeof editObjectSchema>;
export type EditObjectType = EditObject["type"];
export type PageRef = z.infer<typeof pageRefSchema>;
export type DocumentOps = z.infer<typeof documentOpsSchema>;
export type ExportOptions = z.infer<typeof exportOptionsSchema>;
export type Rect = z.infer<typeof rectSchema>;
export type Point = z.infer<typeof pointSchema>;
export type Quad = z.infer<typeof quadSchema>;
export type FontSpec = z.infer<typeof fontSpecSchema>;
export type AnnotMeta = z.infer<typeof annotMetaSchema>;

export function emptyEditDocument(pages: PageRef[]): EditDocument {
  return {
    version: PDF_EDITOR_OPS_VERSION,
    pages,
    objects: [],
    document: documentOpsSchema.parse({}),
    export: exportOptionsSchema.parse({}),
  };
}

/** Settings copy safe for the audit log and the jobs row: no passwords. */
export function redactEditDocumentSecrets(doc: EditDocument): EditDocument {
  return {
    ...doc,
    export: {
      ...doc.export,
      encrypt: doc.export.encrypt
        ? { ...doc.export.encrypt, userPassword: "<redacted>", ownerPassword: "<redacted>" }
        : null,
      digitalSignature: doc.export.digitalSignature
        ? { ...doc.export.digitalSignature, certPassword: "<redacted>" }
        : null,
    },
  };
}
