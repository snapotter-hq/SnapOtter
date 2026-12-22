import {
  type EditDocument,
  type EditObject,
  editObjectSchema,
  emptyEditDocument,
  type InspectAnnot,
  type InspectPage,
  type PageRef,
} from "@snapotter/shared";
import { beforeEach, describe, expect, it } from "vitest";
import { duplicateSelection } from "../../../apps/web/src/components/pdf-editor/selection-actions.js";
import { clearAssets, getAssetBlob } from "../../../apps/web/src/lib/pdf-editor/assets.js";
import { collectComments } from "../../../apps/web/src/lib/pdf-editor/comments.js";
import {
  appearanceStamp,
  clearExistingDisplayCache,
  deleteWithExisting,
  detachedCopy,
  displayById,
  editableObjects,
  existingDisplays,
  existingObjectId,
  hiddenExistingKeys,
  inspectAnnotToObject,
  normalizeQuad,
  updateWithExisting,
} from "../../../apps/web/src/lib/pdf-editor/existing-annots.js";
import {
  selectEditableObjects,
  usePdfEditorStore,
} from "../../../apps/web/src/stores/pdf-editor-store.js";

function annot(partial: Partial<InspectAnnot> & { xref: number; type: string }): InspectAnnot {
  return {
    rect: { x0: 10, y0: 10, x1: 50, y1: 30 },
    color: "#ff0000",
    fill: null,
    opacity: 1,
    width: 2,
    dash: null,
    contents: "",
    author: "",
    created: "",
    modified: "",
    rd: null,
    irtXref: null,
    state: null,
    appearance: null,
    ...partial,
  };
}

function inspectPage(index: number, annots: InspectAnnot[]): InspectPage {
  return {
    index,
    rotation: 0,
    rect: { x0: 0, y0: 0, x1: 612, y1: 792 },
    mediabox: { x0: 0, y0: 0, x1: 612, y1: 792 },
    cropbox: { x0: 0, y0: 0, x1: 612, y1: 792 },
    transform: [1, 0, 0, -1, 0, 792],
    label: "",
    spans: [],
    widgets: [],
    annots,
    links: [],
  };
}

const P = "p1";
const pages: PageRef[] = [
  { id: P, kind: "source", source: "base", index: 0, rotate: 0, cropBox: null },
];

const valid = (object: EditObject | null) => {
  expect(object).not.toBeNull();
  expect(editObjectSchema.safeParse(object).success).toBe(true);
};

describe("normalizeQuad", () => {
  const ul = { x: 0, y: 0 };
  const ur = { x: 10, y: 0 };
  const ll = { x: 0, y: 5 };
  const lr = { x: 10, y: 5 };

  it("keeps Acrobat's order (UL, UR, LL, LR)", () => {
    expect(normalizeQuad([ul, ur, ll, lr])).toEqual([ul, ur, ll, lr]);
  });

  it("reorders the spec's counter-clockwise order (LL, LR, UR, UL)", () => {
    expect(normalizeQuad([ll, lr, ur, ul])).toEqual([ul, ur, ll, lr]);
  });

  it("orders a turned quad along its own text direction", () => {
    // Text running down the page (turned 90 degrees clockwise): "up" is +x.
    const a = { x: 10, y: 0 };
    const b = { x: 10, y: 20 };
    const c = { x: 0, y: 0 };
    const d = { x: 0, y: 20 };
    expect(normalizeQuad([c, d, a, b])).toEqual([a, b, c, d]);
    expect(normalizeQuad([a, b, c, d])).toEqual([a, b, c, d]);
  });
});

describe("inspectAnnotToObject", () => {
  it("text markup: subtype, quads in editor order, colour and opacity", () => {
    const object = inspectAnnotToObject(
      annot({
        xref: 5,
        type: "StrikeOut",
        color: "#3366FF",
        opacity: 0.5,
        quads: [
          [
            { x: 70, y: 126 },
            { x: 270, y: 126 },
            { x: 270, y: 96 },
            { x: 70, y: 96 },
          ],
        ],
      }),
      P,
    );
    valid(object);
    expect(object).toMatchObject({
      id: existingObjectId(P, 5),
      type: "markup",
      subtype: "strikeout",
      replacesXref: 5,
      color: "#3366ff",
      opacity: 0.5,
      quads: [
        [
          { x: 70, y: 96 },
          { x: 270, y: 96 },
          { x: 70, y: 126 },
          { x: 270, y: 126 },
        ],
      ],
    });
    for (const [type, subtype] of [
      ["Highlight", "highlight"],
      ["Underline", "underline"],
      ["Squiggly", "squiggly"],
    ]) {
      const q = { x: 0, y: 0 };
      const markup = inspectAnnotToObject(
        annot({ xref: 6, type, quads: [[q, { x: 5, y: 0 }, { x: 0, y: 5 }, { x: 5, y: 5 }]] }),
        P,
      );
      valid(markup);
      expect(markup).toMatchObject({ subtype });
    }
  });

  it("markup without quads is not redrawn", () => {
    expect(inspectAnnotToObject(annot({ xref: 5, type: "Highlight" }), P)).toBeNull();
  });

  it("ink keeps its strokes, width and colour", () => {
    const strokes = [
      [
        { x: 1, y: 1 },
        { x: 5, y: 9 },
      ],
      [{ x: 3, y: 3 }],
    ];
    const object = inspectAnnotToObject(
      annot({ xref: 7, type: "Ink", inkList: strokes, width: 3, color: "#00aa00" }),
      P,
    );
    valid(object);
    expect(object).toMatchObject({ type: "ink", strokes, width: 3, color: "#00aa00" });
    // A borderless ink still gets a drawable width.
    const thin = inspectAnnotToObject(
      annot({ xref: 8, type: "Ink", inkList: strokes, width: 0 }),
      P,
    );
    expect(thin).toMatchObject({ width: 1 });
  });

  it("square and circle: the shape is /Rect inset by /RD, as Acrobat writes it", () => {
    const rect = { x0: 98, y0: 197, x1: 203, y1: 264 };
    const square = inspectAnnotToObject(
      annot({ xref: 9, type: "Square", rect, rd: [2, 3, 3, 4], fill: "#ffff00", dash: [3, 2] }),
      P,
    );
    valid(square);
    expect(square).toMatchObject({
      type: "shape",
      shape: "rect",
      rect: { x0: 100, y0: 200, x1: 200, y1: 260 },
      color: "#ff0000",
      fill: "#ffff00",
      width: 2,
      dash: [3, 2],
    });
    const circle = inspectAnnotToObject(
      annot({ xref: 10, type: "Circle", rect, rd: [0, 0, 0, 0] }),
      P,
    );
    valid(circle);
    expect(circle).toMatchObject({ shape: "ellipse", fill: null, rect });
  });

  it("without /RD the 1 pt PyMuPDF adds round the box is taken back", () => {
    const rect = { x0: 99, y0: 199, x1: 201, y1: 261 };
    expect(inspectAnnotToObject(annot({ xref: 9, type: "Square", rect }), P)).toMatchObject({
      rect: { x0: 100, y0: 200, x1: 200, y1: 260 },
    });
  });

  it("an /RD larger than the rect leaves the rect as it is", () => {
    const rect = { x0: 0, y0: 0, x1: 10, y1: 10 };
    expect(
      inspectAnnotToObject(annot({ xref: 9, type: "Square", rect, rd: [6, 6, 6, 6] }), P),
    ).toMatchObject({ rect });
  });

  it("a missing border width is PDF's default of 1; no stroke colour means no outline", () => {
    const rect = { x0: 0, y0: 0, x1: 50, y1: 50 };
    expect(
      inspectAnnotToObject(annot({ xref: 1, type: "Square", rect, width: -1 }), P),
    ).toMatchObject({ width: 1 });
    const filled = inspectAnnotToObject(
      annot({ xref: 2, type: "Square", rect, color: null, fill: "#00ff00" }),
      P,
    );
    valid(filled);
    expect(filled).toMatchObject({ width: 0, fill: "#00ff00" });
  });

  it("lines keep their endings: plain, a default arrow, and any other pair as given", () => {
    const points = [
      { x: 100, y: 400 },
      { x: 300, y: 420 },
    ];
    const line = inspectAnnotToObject(
      annot({ xref: 11, type: "Line", points, fill: "#00ff00" }),
      P,
    );
    valid(line);
    expect(line).toMatchObject({ shape: "line", points, fill: "#00ff00" });
    expect(line).not.toHaveProperty("lineEnds");
    const arrow = inspectAnnotToObject(
      annot({ xref: 12, type: "Line", points, lineEnds: ["None", "OpenArrow"] }),
      P,
    );
    valid(arrow);
    expect(arrow).toMatchObject({ shape: "arrow", points });
    expect(arrow).not.toHaveProperty("lineEnds");
    const back = inspectAnnotToObject(
      annot({ xref: 13, type: "Line", points, lineEnds: ["ClosedArrow", "None"] }),
      P,
    );
    valid(back);
    expect(back).toMatchObject({ shape: "arrow", points, lineEnds: ["ClosedArrow", "None"] });
    const dots = inspectAnnotToObject(
      annot({ xref: 14, type: "Line", points, lineEnds: ["Circle", "Diamond"] }),
      P,
    );
    valid(dots);
    expect(dots).toMatchObject({ shape: "line", lineEnds: ["Circle", "Diamond"] });
    const odd = inspectAnnotToObject(
      annot({ xref: 15, type: "Line", points, lineEnds: ["Butt", "Mystery"] }),
      P,
    );
    expect(odd).toMatchObject({ lineEnds: ["Butt", "None"] });
    expect(
      inspectAnnotToObject(annot({ xref: 16, type: "Line", points: [points[0]] }), P),
    ).toBeNull();
  });

  it("polylines keep their endings", () => {
    const points = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
    ];
    const polyline = inspectAnnotToObject(
      annot({ xref: 17, type: "PolyLine", points, lineEnds: ["Slash", "ROpenArrow"] }),
      P,
    );
    valid(polyline);
    expect(polyline).toMatchObject({ shape: "polyline", lineEnds: ["Slash", "ROpenArrow"] });
  });

  it("polylines, polygons and revision clouds", () => {
    const points = [
      { x: 300, y: 100 },
      { x: 400, y: 100 },
      { x: 350, y: 180 },
    ];
    const polyline = inspectAnnotToObject(annot({ xref: 15, type: "PolyLine", points }), P);
    valid(polyline);
    expect(polyline).toMatchObject({ shape: "polyline", points });
    const polygon = inspectAnnotToObject(
      annot({ xref: 16, type: "Polygon", points, fill: "#0000ff" }),
      P,
    );
    valid(polygon);
    expect(polygon).toMatchObject({ shape: "polygon", fill: "#0000ff" });
    const cloud = inspectAnnotToObject(annot({ xref: 17, type: "Polygon", points, clouds: 2 }), P);
    valid(cloud);
    expect(cloud).toMatchObject({ shape: "cloud", cloudIntensity: 2 });
    const small = inspectAnnotToObject(annot({ xref: 17, type: "Polygon", points, clouds: 1 }), P);
    valid(small);
    expect(small).toMatchObject({ shape: "cloud", cloudIntensity: 1 });
    expect(
      inspectAnnotToObject(annot({ xref: 18, type: "Polygon", points: points.slice(0, 2) }), P),
    ).toBeNull();
  });

  it("sticky notes keep their icon and colour; unknown icons become Note", () => {
    const rect = { x0: 400, y0: 400, x1: 416, y1: 416 };
    const note = inspectAnnotToObject(
      annot({ xref: 19, type: "Text", rect, icon: "Help", color: "#ffd400" }),
      P,
      { contents: "Hi", replies: [], status: "none" },
    );
    valid(note);
    expect(note).toMatchObject({
      type: "note",
      point: { x: 400, y: 400 },
      icon: "Help",
      meta: { contents: "Hi" },
    });
    expect(
      inspectAnnotToObject(annot({ xref: 20, type: "Text", rect, icon: "Star" }), P),
    ).toMatchObject({ icon: "Note" });
  });

  it("types drawn from their appearance are not converted", () => {
    for (const type of ["FreeText", "Stamp", "FileAttachment", "Sound", "Caret", "Redact"]) {
      expect(inspectAnnotToObject(annot({ xref: 21, type }), P)).toBeNull();
    }
  });
});

function docWith(objects: EditObject[] = []): EditDocument {
  return { ...emptyEditDocument(pages), objects };
}

const highlightAnnot = annot({
  xref: 30,
  type: "Highlight",
  color: "#ffd400",
  contents: "Look",
  author: "Ana",
  quads: [
    [
      { x: 70, y: 96 },
      { x: 270, y: 96 },
      { x: 70, y: 126 },
      { x: 270, y: 126 },
    ],
  ],
});
const replyAnnot = annot({
  xref: 31,
  type: "Text",
  irtXref: 30,
  contents: "Agreed",
  author: "Ben",
});
const stampAnnot = annot({
  xref: 32,
  type: "Stamp",
  rect: { x0: 50, y0: 600, x1: 250, y1: 660 },
  appearance: "data:image/png;base64,AAAA",
});
const popupAnnot = annot({ xref: 33, type: "Popup" });
const inspect = new Map([
  ["base:0", inspectPage(0, [highlightAnnot, replyAnnot, stampAnnot, popupAnnot])],
]);

const HL = existingObjectId(P, 30);
const ST = existingObjectId(P, 32);
let counter = 0;
const ids = () => `n${++counter}`;

beforeEach(() => {
  clearExistingDisplayCache();
  counter = 0;
});

describe("hiddenExistingKeys", () => {
  it("hides annotations an object replaces or an annotDelete removes", () => {
    const objects: EditObject[] = [
      { id: "a", pageId: P, type: "annotDelete", xref: 1 },
      {
        id: "b",
        pageId: P,
        type: "note",
        point: { x: 0, y: 0 },
        color: "#ffd400",
        icon: "Note",
        replacesXref: 2,
      },
      { id: "c", pageId: P, type: "annotPatch", xref: 3, rect: { x0: 0, y0: 0, x1: 1, y1: 1 } },
    ];
    expect([...hiddenExistingKeys(objects)].sort()).toEqual([`${P}:1`, `${P}:2`]);
  });
});

describe("existingDisplays", () => {
  it("lists vector annots as objects and the rest as patches, skipping replies and popups", () => {
    const displays = existingDisplays(docWith(), inspect);
    expect(displays.map((d) => [d.kind, d.annot.xref])).toEqual([
      ["vector", 30],
      ["appearance", 32],
    ]);
    const [highlight, stamp] = displays;
    expect(highlight.object).toMatchObject({
      id: HL,
      type: "markup",
      replacesXref: 30,
      meta: { contents: "Look", replies: [{ id: "x31", contents: "Agreed" }] },
    });
    expect(stamp.object).toEqual({
      id: ST,
      pageId: P,
      type: "annotPatch",
      xref: 32,
      rect: stampAnnot.rect,
    });
  });

  it("keeps object identity while nothing about an annotation changes", () => {
    const first = existingDisplays(docWith(), inspect);
    const second = existingDisplays(docWith([]), inspect);
    expect(second[0].object).toBe(first[0].object);
  });

  it("a page shown twice lists its annotations under each page id", () => {
    const twice: EditDocument = {
      ...docWith(),
      pages: [...pages, { ...pages[0], id: "p2" }],
    };
    expect(existingDisplays(twice, inspect).map((d) => d.object.id)).toEqual([
      HL,
      ST,
      existingObjectId("p2", 30),
      existingObjectId("p2", 32),
    ]);
  });

  it("an existing patch is the appearance display, with the annotation's rect when it has none", () => {
    const patch: EditObject = {
      id: "pt",
      pageId: P,
      type: "annotPatch",
      xref: 32,
      meta: { contents: "c", replies: [], status: "none" },
    };
    const doc = docWith([patch]);
    const displays = existingDisplays(doc, inspect);
    expect(displays[1].object).toEqual({ ...patch, rect: stampAnnot.rect });
    // Patches are shown through their displays, not as objects of their own.
    expect(editableObjects(doc, displays).map((o) => o.id)).toEqual([HL, "pt"]);
  });
});

describe("updateWithExisting", () => {
  const apply = (doc: EditDocument, updates: Parameters<typeof updateWithExisting>[2]) => {
    const displays = displayById(existingDisplays(doc, inspect));
    const command = updateWithExisting(doc, displays, updates);
    return { command, next: command ? command.apply(doc) : doc };
  };

  it("moving an existing highlight adds its replacement under the same id and hides the original", () => {
    const doc = docWith([
      {
        id: "own",
        pageId: P,
        type: "whiteout",
        rect: { x0: 0, y0: 0, x1: 1, y1: 1 },
        color: "#ffffff",
      },
    ]);
    const display = existingDisplays(doc, inspect)[0].object;
    const moved = { ...display, color: "#00ff00" } as EditObject;
    const { command, next } = apply(doc, [{ id: HL, patch: moved }]);
    expect(command).not.toBeNull();
    expect(next.objects.map((o) => o.id)).toEqual([HL, "own"]);
    expect(next.objects[0]).toMatchObject({ type: "markup", replacesXref: 30, color: "#00ff00" });
    expect(existingDisplays(next, inspect).map((d) => d.annot.xref)).toEqual([32]);
    // Undo brings the original back.
    const undone = command?.revert(next) as EditDocument;
    expect(undone.objects.map((o) => o.id)).toEqual(["own"]);
    expect(existingDisplays(undone, inspect).map((d) => d.annot.xref)).toEqual([30, 32]);
  });

  it("an unchanged update adds nothing", () => {
    const doc = docWith();
    const display = existingDisplays(doc, inspect)[0].object;
    expect(apply(doc, [{ id: HL, patch: display }]).command).toBeNull();
  });

  it("a replacement takes over a meta-only patch of the annotation", () => {
    const meta = { contents: "Edited", replies: [], status: "none" as const };
    const doc = docWith([{ id: "mp", pageId: P, type: "annotPatch", xref: 30, meta }]);
    const { next } = apply(doc, [{ id: HL, patch: { color: "#111111" } }]);
    expect(next.objects.map((o) => o.id)).toEqual([HL]);
    expect(next.objects[0]).toMatchObject({ color: "#111111", meta });
  });

  it("moving an appearance annotation adds an annotPatch with the new rect", () => {
    const doc = docWith();
    const rect = { x0: 60, y0: 610, x1: 260, y1: 670 };
    const { next } = apply(doc, [{ id: ST, patch: { rect } }]);
    expect(next.objects).toEqual([{ id: ST, pageId: P, type: "annotPatch", xref: 32, rect }]);
    // The patch is the display now; moving again updates it.
    const again = { x0: 70, y0: 610, x1: 270, y1: 670 };
    const { next: twice } = apply(next, [{ id: ST, patch: { rect: again } }]);
    expect(twice.objects).toEqual([{ ...next.objects[0], rect: again }]);
  });

  it("a meta-only patch of an appearance annotation gains the rect", () => {
    const meta = { contents: "c", replies: [], status: "none" as const };
    const doc = docWith([{ id: "pt", pageId: P, type: "annotPatch", xref: 32, meta }]);
    const rect = { x0: 60, y0: 610, x1: 260, y1: 670 };
    const { next } = apply(doc, [{ id: "pt", patch: { rect } }]);
    expect(next.objects).toEqual([
      { id: "pt", pageId: P, type: "annotPatch", xref: 32, meta, rect },
    ]);
  });

  it("plain objects update as before, in the same step", () => {
    const own: EditObject = {
      id: "own",
      pageId: P,
      type: "whiteout",
      rect: { x0: 0, y0: 0, x1: 1, y1: 1 },
      color: "#ffffff",
    };
    const { next } = apply(docWith([own]), [
      { id: "own", patch: { rect: { x0: 1, y0: 1, x1: 2, y1: 2 } } },
      { id: ST, patch: { rect: { x0: 51, y0: 600, x1: 251, y1: 660 } } },
    ]);
    expect(next.objects.map((o) => o.id).sort()).toEqual(["own", ST].sort());
  });
});

describe("deleteWithExisting", () => {
  const run = (doc: EditDocument, targets: string[]) => {
    const displays = displayById(existingDisplays(doc, inspect));
    const command = deleteWithExisting(doc, displays, targets, ids);
    return { command, next: command ? command.apply(doc) : doc };
  };

  it("deleting an existing annotation adds an annotDelete, and undo shows it again", () => {
    const doc = docWith();
    const { command, next } = run(doc, [ST, HL]);
    expect(next.objects).toEqual([
      { id: "n1", pageId: P, type: "annotDelete", xref: 32 },
      { id: "n2", pageId: P, type: "annotDelete", xref: 30 },
    ]);
    expect(existingDisplays(next, inspect)).toEqual([]);
    const undone = command?.revert(next) as EditDocument;
    expect(existingDisplays(undone, inspect).map((d) => d.annot.xref)).toEqual([30, 32]);
  });

  it("deleting a replacement deletes the original instead of bringing it back", () => {
    const doc = docWith();
    const displays = displayById(existingDisplays(doc, inspect));
    const moved = updateWithExisting(doc, displays, [{ id: HL, patch: { color: "#000000" } }]);
    const replaced = moved?.apply(doc) as EditDocument;
    const { next } = run(replaced, [HL]);
    expect(next.objects).toEqual([{ id: "n1", pageId: P, type: "annotDelete", xref: 30 }]);
    expect(existingDisplays(next, inspect).map((d) => d.annot.xref)).toEqual([32]);
  });

  it("deleting a patched appearance annotation drops the patch", () => {
    const doc = docWith([
      { id: "pt", pageId: P, type: "annotPatch", xref: 32, rect: stampAnnot.rect },
    ]);
    const { next } = run(doc, ["pt"]);
    expect(next.objects).toEqual([{ id: "n1", pageId: P, type: "annotDelete", xref: 32 }]);
  });

  it("other objects are just removed", () => {
    const own: EditObject = {
      id: "own",
      pageId: P,
      type: "whiteout",
      rect: { x0: 0, y0: 0, x1: 1, y1: 1 },
      color: "#ffffff",
    };
    expect(run(docWith([own]), ["own"]).next.objects).toEqual([]);
  });
});

describe("detachedCopy", () => {
  it("a copy of an existing annotation is a new one, without xref or thread", () => {
    const display = existingDisplays(docWith(), inspect)[0].object;
    const copy = detachedCopy(display);
    expect(copy).not.toHaveProperty("replacesXref");
    expect(copy).not.toHaveProperty("meta");
    expect(copy).toMatchObject({ type: "markup", color: "#ffd400" });
  });
});

describe("store: existing annotations", () => {
  const store = usePdfEditorStore;
  const open = () =>
    store.getState().openSession({
      session: { id: "s1", filename: "a.pdf", fileId: null },
      inspectDocument: null,
      pages,
      inspectPages: [...inspect.values()],
    });

  beforeEach(() => {
    store.getState().closeSession();
    open();
  });

  it("existing annotations are selectable objects below the document's own", () => {
    expect(selectEditableObjects(store.getState()).map((o) => o.id)).toEqual([HL, ST]);
  });

  it("a change replaces the annotation in one undo step, keeping the selection", () => {
    store.getState().select([HL]);
    store.getState().updateObject(HL, { color: "#00ff00" });
    const s = store.getState();
    expect(s.doc.objects).toHaveLength(1);
    expect(s.doc.objects[0]).toMatchObject({ id: HL, replacesXref: 30, color: "#00ff00" });
    expect(s.selection).toEqual([HL]);
    expect(s.dirty).toBe(true);
    store.getState().undo();
    expect(store.getState().doc.objects).toEqual([]);
    expect(store.getState().selection).toEqual([HL]);
    expect(selectEditableObjects(store.getState())[0]).toMatchObject({ color: "#ffd400" });
  });

  it("deleteObjects removes an existing annotation; undo shows it again", () => {
    store.getState().select([ST]);
    store.getState().deleteObjects([ST]);
    expect(store.getState().doc.objects).toMatchObject([{ type: "annotDelete", xref: 32 }]);
    expect(store.getState().selection).toEqual([]);
    expect(selectEditableObjects(store.getState()).map((o) => o.id)).toEqual([HL]);
    store.getState().undo();
    expect(selectEditableObjects(store.getState()).map((o) => o.id)).toEqual([HL, ST]);
  });

  it("an edited copy keeps the original's author and replies in the comment list", () => {
    store.getState().updateObject(HL, { color: "#00ff00" });
    const s = store.getState();
    const entries = collectComments(s.doc, s.inspect.pages, "admin");
    // The original's own entry is gone.
    expect(entries.some((e) => e.target.kind === "existing" && e.target.xref === 30)).toBe(false);
    const entry = entries.find((e) => e.target.kind === "object");
    expect(entry?.target).toEqual({ kind: "object", objectId: HL });
    expect(entry?.author).toBe("Ana");
    expect(entry?.replies).toMatchObject([{ id: "x31", author: "Ben", editable: false }]);
  });
});

describe("copying an annotation shown from its appearance", () => {
  const store = usePdfEditorStore;

  beforeEach(() => {
    store.getState().closeSession();
    clearAssets();
    store.getState().openSession({
      session: { id: "s1", filename: "a.pdf", fileId: null },
      inspectDocument: null,
      pages,
      inspectPages: [...inspect.values()],
    });
  });

  it("appearanceStamp is an image stamp over the annotation's rect", () => {
    const patch = existingDisplays(docWith(), inspect)[1].object;
    expect(appearanceStamp(patch as never, "asset1")).toEqual({
      id: ST,
      pageId: P,
      type: "stamp",
      rect: stampAnnot.rect,
      rotation: 0,
      stamp: { kind: "image", assetId: "asset1" },
    });
  });

  it("duplicating a stamp from the PDF adds an image stamp of its appearance", () => {
    store.getState().select([ST]);
    expect(duplicateSelection()).toBe(true);
    const [copy] = store.getState().doc.objects;
    valid(copy);
    expect(copy).toMatchObject({ type: "stamp", stamp: { kind: "image" } });
    const assetId = (copy as Extract<EditObject, { type: "stamp" }>).stamp;
    const blob = getAssetBlob((assetId as { assetId: string }).assetId);
    expect(blob?.type).toBe("image/png");
    // The original is untouched and still shown.
    expect(selectEditableObjects(store.getState()).map((o) => o.id)).toContain(ST);
  });
});
