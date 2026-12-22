import {
  type AnnotMeta,
  type EditDocument,
  type EditObject,
  type InspectAnnot,
  type InspectPage,
  LINE_ENDS,
  type Point,
  type Quad,
  type Rect,
} from "@snapotter/shared";
import { type Command, createCommand, type ObjectChange } from "@/stores/pdf-editor-history";
import {
  type AnnotationObject,
  type CommentTarget,
  childrenByParent,
  existingThread,
  inspectPageFor,
  isAnnotationObject,
} from "./comments";
import { deepEqual, type ObjectUpdate, updateObjects } from "./doc-commands";
import type { LineEnd } from "./draw";
import { type IdFactory, newId } from "./ids";
import type { InspectPages } from "./inspect-pages";
import { NOTE_ICONS, type NoteIcon } from "./markup";

/*
 * Annotations already in the PDF, on the editor's overlay. pdf.js paints
 * pages without annotations, so the overlay is the only place they show.
 *
 * Each one becomes a display object, an EditObject the object layer, the
 * select tool and the properties panel treat like any other:
 *
 * - Vector types (text markup, ink, shapes, sticky notes) convert to the
 *   object the editor would create for them, carrying `replacesXref` and the
 *   annotation's comment thread as meta. The first change adds that object to
 *   the document (same id, so the selection holds), which hides the original.
 * - Every other type (FreeText, Stamp, FileAttachment...) is an annotPatch
 *   with the annotation's rect, drawn from its appearance image. Moving or
 *   resizing it adds (or updates) the patch.
 *
 * Whether an original shows is derived from the document alone: it is hidden
 * once an object replaces its xref or an annotDelete removes it. Undo, redo
 * and drafts therefore need no bookkeeping of their own.
 */

type AnnotPatch = Extract<EditObject, { type: "annotPatch" }>;
type AnnotDelete = Extract<EditObject, { type: "annotDelete" }>;

/** Inspect types that never show as an annotation of their own. */
const SKIPPED_TYPES = new Set(["Popup", "Widget", "Link"]);

const MARKUP_SUBTYPES: Record<string, Extract<EditObject, { type: "markup" }>["subtype"]> = {
  Highlight: "highlight",
  Underline: "underline",
  StrikeOut: "strikeout",
  Squiggly: "squiggly",
};

const ARROW_ENDS = new Set(["OpenArrow", "ClosedArrow", "ROpenArrow", "RClosedArrow"]);
const HEX = /^#[0-9a-fA-F]{6}$/;
const MAX_STROKES = 500;
const MAX_STROKE_POINTS = 5000;
const MAX_POINTS = 1000;
const MAX_QUADS = 2000;

/** Display id of an existing annotation; a replacement object keeps it. */
export function existingObjectId(pageId: string, xref: number): string {
  return `xa${xref}_${pageId}`;
}

export function existingKey(pageId: string, xref: number): string {
  return `${pageId}:${xref}`;
}

/** Keys (existingKey) of the annotations an object replaces or an annotDelete removes. */
export function hiddenExistingKeys(objects: readonly EditObject[]): Set<string> {
  const hidden = new Set<string>();
  for (const object of objects) {
    if (object.type === "annotDelete") hidden.add(existingKey(object.pageId, object.xref));
    else if (isAnnotationObject(object) && object.replacesXref) {
      hidden.add(existingKey(object.pageId, object.replacesXref));
    }
  }
  return hidden;
}

function hex(value: string | null | undefined, fallback: string): string {
  return value && HEX.test(value) ? value.toLowerCase() : fallback;
}

function clamp(value: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, value));
}

/** Border width as the editor stores it: a missing border (-1) is PDF's default of 1. */
function borderWidth(annot: InspectAnnot): number {
  return annot.width < 0 ? 1 : clamp(annot.width, 0, 100);
}

function dashOf(annot: InspectAnnot): number[] | null {
  const dash = (annot.dash ?? []).filter((d) => d >= 0 && d <= 100).slice(0, 8);
  return dash.length > 0 ? dash : null;
}

function opacityOf(annot: InspectAnnot): number {
  return clamp(Number.isFinite(annot.opacity) ? annot.opacity : 1, 0, 1);
}

/**
 * A markup quad in the editor's order (upper-left, upper-right, lower-left,
 * lower-right along the text, as text-selection.ts builds them). /QuadPoints
 * come in Acrobat's order (UL, UR, LL, LR) or the spec's (LL, LR, UR, UL), and
 * the text may be turned, so the corners are sorted geometrically: the first
 * two points give the text direction, and of the two edges along it the one
 * further "up" (against the text's own down) is the top.
 */
export function normalizeQuad(points: readonly Point[]): Quad {
  const [a, b, c, d] = points;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (Math.hypot(dx, dy) < 1e-9) return [a, b, c, d];
  const along = (p: Point, q: Point) => (q.x - p.x) * dx + (q.y - p.y) * dy;
  // The other edge, ordered along the text direction too.
  const [c0, c1] = along(c, d) >= 0 ? [c, d] : [d, c];
  // "Up" for text running along (dx, dy) in y-down space.
  const up = (p: Point, q: Point) => ((p.x + q.x) / 2) * dy - ((p.y + q.y) / 2) * dx;
  return up(a, b) >= up(c0, c1) ? [a, b, c0, c1] : [c0, c1, a, b];
}

/**
 * The box of a Square or Circle: /Rect inset by /RD ([left, top, right,
 * bottom], which on an unrotated page are U-space's x0, y0, x1, y1 sides),
 * as readers draw it. Without /RD, PyMuPDF's habit is assumed: it grows the
 * box by 1 pt on each side whatever the border.
 */
function boxOf(annot: InspectAnnot): Rect {
  const { rect, rd } = annot;
  if (rd) {
    const [left, top, right, bottom] = rd;
    const box = {
      x0: rect.x0 + left,
      y0: rect.y0 + top,
      x1: rect.x1 - right,
      y1: rect.y1 - bottom,
    };
    return box.x1 > box.x0 && box.y1 > box.y0 ? box : rect;
  }
  const inset = rect.x1 - rect.x0 > 2 && rect.y1 - rect.y0 > 2 ? 1 : 0;
  return { x0: rect.x0 + inset, y0: rect.y0 + inset, x1: rect.x1 - inset, y1: rect.y1 - inset };
}

const LINE_END_NAMES = new Set<string>(LINE_ENDS);

/** Inspect's line endings as the ops take them; an ending the editor does not know is dropped. */
function lineEndsOf(annot: InspectAnnot): [LineEnd, LineEnd] {
  const [start = "None", end = "None"] = annot.lineEnds ?? [];
  const known = (name: string) => (LINE_END_NAMES.has(name) ? (name as LineEnd) : "None");
  return [known(start), known(end)];
}

const sameEnds = (a: readonly string[], b: readonly string[]) => a[0] === b[0] && a[1] === b[1];

/** Stroke and interior colours; a line's interior colour fills its closed endings. */
function strokeStyle(annot: InspectAnnot) {
  const stroke = annot.color && HEX.test(annot.color) ? annot.color.toLowerCase() : null;
  return {
    color: stroke ?? hex(annot.fill, "#000000"),
    fill: annot.fill && HEX.test(annot.fill) ? annot.fill.toLowerCase() : null,
    // No stroke colour means no outline.
    width: stroke ? borderWidth(annot) : 0,
    dash: dashOf(annot),
    opacity: opacityOf(annot),
  };
}

function noteIcon(icon: string | undefined): NoteIcon {
  return (NOTE_ICONS as readonly string[]).includes(icon ?? "") ? (icon as NoteIcon) : "Note";
}

/**
 * The object the editor would create for an existing vector annotation, with
 * `replacesXref` set and its thread as meta, or null for a type the editor
 * cannot redraw (FreeText, Stamp, files, media...) or geometry its schema does
 * not take. Measurements (Line or Polygon with /IT) come back as plain shapes:
 * their scale is not in the file.
 */
export function inspectAnnotToObject(
  annot: InspectAnnot,
  pageId: string,
  meta?: AnnotMeta,
): AnnotationObject | null {
  const base = {
    id: existingObjectId(pageId, annot.xref),
    pageId,
    replacesXref: annot.xref,
    ...(meta ? { meta } : {}),
  };
  const subtype = MARKUP_SUBTYPES[annot.type];
  if (subtype) {
    const quads = (annot.quads ?? []).map(normalizeQuad);
    if (quads.length === 0 || quads.length > MAX_QUADS) return null;
    const fallback = subtype === "highlight" ? "#ffd400" : "#ef4444";
    return {
      ...base,
      type: "markup",
      subtype,
      quads,
      color: hex(annot.color, fallback),
      opacity: opacityOf(annot),
    };
  }
  const points = annot.points ?? [];
  switch (annot.type) {
    case "Text":
      return {
        ...base,
        type: "note",
        point: { x: annot.rect.x0, y: annot.rect.y0 },
        color: hex(annot.color, "#ffd400"),
        icon: noteIcon(annot.icon),
      };
    case "Ink": {
      const strokes = (annot.inkList ?? []).filter((stroke) => stroke.length > 0);
      if (
        strokes.length === 0 ||
        strokes.length > MAX_STROKES ||
        strokes.some((stroke) => stroke.length > MAX_STROKE_POINTS)
      ) {
        return null;
      }
      return {
        ...base,
        type: "ink",
        strokes,
        color: hex(annot.color, "#000000"),
        width: clamp(annot.width > 0 ? annot.width : 1, 0.25, 100),
        opacity: opacityOf(annot),
      };
    }
    case "Square":
    case "Circle":
      return {
        ...base,
        type: "shape",
        shape: annot.type === "Square" ? "rect" : "ellipse",
        rect: boxOf(annot),
        ...strokeStyle(annot),
      };
    case "Line": {
      if (points.length !== 2) return null;
      const ends = lineEndsOf(annot);
      const shape = ends.some((end) => ARROW_ENDS.has(end)) ? "arrow" : "line";
      const defaults = shape === "arrow" ? ["None", "OpenArrow"] : ["None", "None"];
      return {
        ...base,
        type: "shape",
        shape,
        points,
        ...(sameEnds(ends, defaults) ? {} : { lineEnds: ends }),
        ...strokeStyle(annot),
      };
    }
    case "PolyLine": {
      if (points.length < 2 || points.length > MAX_POINTS) return null;
      const ends = lineEndsOf(annot);
      return {
        ...base,
        type: "shape",
        shape: "polyline",
        points,
        ...(sameEnds(ends, ["None", "None"]) ? {} : { lineEnds: ends }),
        ...strokeStyle(annot),
      };
    }
    case "Polygon":
      if (points.length < 3 || points.length > MAX_POINTS) return null;
      if ((annot.clouds ?? 0) > 0) {
        return {
          ...base,
          type: "shape",
          shape: "cloud",
          points,
          // /BE /I runs 0 to 2; the ops keep the two visible sizes.
          cloudIntensity: (annot.clouds ?? 2) >= 1.5 ? 2 : 1,
          ...strokeStyle(annot),
        };
      }
      return { ...base, type: "shape", shape: "polygon", points, ...strokeStyle(annot) };
    default:
      return null;
  }
}

export type ExistingDisplay =
  | {
      kind: "vector";
      pageId: string;
      annot: InspectAnnot;
      object: AnnotationObject;
      /** A meta-only annotPatch of this annotation, folded into the object's meta. */
      patchId: string | null;
    }
  | {
      kind: "appearance";
      pageId: string;
      annot: InspectAnnot;
      /** The annotation's patch (its own id when one is in the document), rect filled in. */
      object: AnnotPatch;
    };

function hasArea(rect: Rect): boolean {
  return rect.x1 > rect.x0 && rect.y1 > rect.y0;
}

interface CacheEntry {
  annot: InspectAnnot;
  patch: AnnotPatch | undefined;
  display: ExistingDisplay;
}

/** Last display per annotation, so unchanged annotations keep their object identity. */
const displayCache = new Map<string, CacheEntry>();

/** Forget the cached displays (a new document: page ids and xrefs mean other things). */
export function clearExistingDisplayCache(): void {
  displayCache.clear();
}

function displayOf(
  pageId: string,
  page: InspectPage,
  annot: InspectAnnot,
  patch: AnnotPatch | undefined,
  children: () => ReadonlyMap<number, InspectAnnot[]>,
): ExistingDisplay | null {
  const key = existingKey(pageId, annot.xref);
  const cached = displayCache.get(key);
  if (cached && cached.annot === annot && cached.patch === patch) return cached.display;
  const meta = patch?.meta ?? existingThread(page, annot, children()).meta;
  const vector = inspectAnnotToObject(annot, pageId, meta);
  let display: ExistingDisplay | null = null;
  if (vector) {
    display = { kind: "vector", pageId, annot, object: vector, patchId: patch?.id ?? null };
  } else {
    const rect = patch?.rect ?? annot.rect;
    if (hasArea(rect)) {
      const object: AnnotPatch = patch
        ? { ...patch, rect }
        : {
            id: existingObjectId(pageId, annot.xref),
            pageId,
            type: "annotPatch",
            xref: annot.xref,
            rect,
          };
      display = { kind: "appearance", pageId, annot, object };
    }
  }
  if (display) displayCache.set(key, { annot, patch, display });
  return display;
}

/**
 * The existing annotations still shown, in page order and, within a page, in
 * the PDF's order. Replies, popups, widgets and links are left out (links
 * belong to the link tool).
 */
export function existingDisplays(
  doc: Pick<EditDocument, "pages" | "objects">,
  inspectPages: InspectPages,
): ExistingDisplay[] {
  const hidden = hiddenExistingKeys(doc.objects);
  const patches = new Map<string, AnnotPatch>();
  for (const object of doc.objects) {
    const key = object.type === "annotPatch" ? existingKey(object.pageId, object.xref) : null;
    if (key && !patches.has(key)) patches.set(key, object as AnnotPatch);
  }
  const out: ExistingDisplay[] = [];
  doc.pages.forEach((ref, index) => {
    const page = inspectPageFor(doc, inspectPages, index);
    if (!page) return;
    let children: ReadonlyMap<number, InspectAnnot[]> | null = null;
    const childIndex = () => {
      children ??= childrenByParent(page);
      return children;
    };
    for (const annot of page.annots) {
      if (annot.irtXref || SKIPPED_TYPES.has(annot.type)) continue;
      const key = existingKey(ref.id, annot.xref);
      if (hidden.has(key)) continue;
      const display = displayOf(ref.id, page, annot, patches.get(key), childIndex);
      if (display) out.push(display);
    }
  });
  return out;
}

export function displayById(displays: readonly ExistingDisplay[]): Map<string, ExistingDisplay> {
  return new Map(displays.map((display) => [display.object.id, display]));
}

/**
 * Everything the select tool can pick: existing annotations first (below),
 * then the document's objects in z-order. Patches and deletions of existing
 * annotations are not shown themselves; their annotations' displays are.
 */
export function editableObjects(
  doc: Pick<EditDocument, "objects">,
  displays: readonly ExistingDisplay[],
): EditObject[] {
  return [
    ...displays.map((display) => display.object),
    ...doc.objects.filter((o) => o.type !== "annotPatch" && o.type !== "annotDelete"),
  ];
}

function merge(commands: (Command | null)[], label: string): Command | null {
  const before: ObjectChange[] = [];
  const after: ObjectChange[] = [];
  for (const command of commands) {
    before.push(...(command?.before.objects ?? []));
    after.push(...(command?.after.objects ?? []));
  }
  if (after.length === 0) return null;
  return createCommand(label, { objects: before }, { objects: after });
}

/**
 * updateObjects for edits that may touch existing annotations. A change to a
 * vector annotation adds its replacing object (with the patch applied, below
 * the editor's own objects) and drops a meta-only patch it had; a move or
 * resize of an appearance annotation adds an annotPatch with the new rect.
 * Everything else is a plain update.
 */
export function updateWithExisting(
  doc: EditDocument,
  displays: ReadonlyMap<string, ExistingDisplay>,
  updates: readonly ObjectUpdate[],
): Command | null {
  const ids = new Set(doc.objects.map((object) => object.id));
  const real = updates.filter((update) => ids.has(update.id));
  const before: ObjectChange[] = [];
  const after: ObjectChange[] = [];
  for (const { id, patch } of updates) {
    if (ids.has(id)) continue;
    const display = displays.get(id);
    if (!display) continue;
    const { id: _id, type: _type, pageId: _page, ...fields } = patch as Record<string, unknown>;
    let next: EditObject;
    if (display.kind === "vector") {
      next = { ...display.object, ...fields } as EditObject;
    } else {
      const rect = (fields.rect as Rect | undefined) ?? display.object.rect;
      if (!rect || deepEqual(rect, display.annot.rect)) continue;
      next = { id, pageId: display.pageId, type: "annotPatch", xref: display.annot.xref, rect };
    }
    if (deepEqual(next, display.object)) continue;
    before.push({ id, object: null, index: 0 });
    after.push({ id, object: next, index: 0 });
    if (display.kind === "vector" && display.patchId) {
      const index = doc.objects.findIndex((object) => object.id === display.patchId);
      if (index >= 0) {
        before.push({ id: display.patchId, object: doc.objects[index], index });
        after.push({ id: display.patchId, object: null, index: 0 });
      }
    }
  }
  const own = createCommand("objects.update", { objects: before }, { objects: after });
  return merge(
    [after.length > 0 ? own : null, real.length > 0 ? updateObjects(doc, real) : null],
    "objects.update",
  );
}

/**
 * Delete what the user picked. An existing annotation (its display, a patch
 * of it, or an object replacing it) becomes an annotDelete, so the original
 * leaves the saved file instead of showing again; anything else is removed.
 * One step, so undo brings all of it back.
 */
export function deleteWithExisting(
  doc: EditDocument,
  displays: ReadonlyMap<string, ExistingDisplay>,
  ids: readonly string[],
  makeId: IdFactory = newId,
): Command | null {
  const before: ObjectChange[] = [];
  const after: ObjectChange[] = [];
  const removed = new Set<string>();
  const deleted = new Set<string>();
  const remove = (id: string) => {
    if (removed.has(id)) return;
    const index = doc.objects.findIndex((object) => object.id === id);
    if (index < 0) return;
    removed.add(id);
    before.push({ id, object: doc.objects[index], index });
    after.push({ id, object: null, index: 0 });
  };
  const annotDelete = (pageId: string, xref: number) => {
    const key = existingKey(pageId, xref);
    if (deleted.has(key)) return;
    deleted.add(key);
    const object: AnnotDelete = { id: makeId(), pageId, type: "annotDelete", xref };
    before.push({ id: object.id, object: null, index: 0 });
    after.push({ id: object.id, object, index: doc.objects.length + deleted.size });
  };
  for (const id of ids) {
    const display = displays.get(id);
    if (display) {
      if (display.kind === "vector" && display.patchId) remove(display.patchId);
      remove(id);
      annotDelete(display.pageId, display.annot.xref);
      continue;
    }
    const object = doc.objects.find((o) => o.id === id);
    if (!object) continue;
    remove(id);
    if (isAnnotationObject(object) && object.replacesXref) {
      annotDelete(object.pageId, object.replacesXref);
    } else if (object.type === "annotPatch") {
      annotDelete(object.pageId, object.xref);
    }
  }
  if (after.length === 0) return null;
  return createCommand("objects.remove", { objects: before }, { objects: after });
}

type Stamp = Extract<EditObject, { type: "stamp" }>;

/**
 * A copy of an annotation the editor cannot redraw (FreeText, Stamp...) as it
 * looks: an image stamp of its appearance over its rect. Its text or kind is
 * not editable in the copy, which is a picture of it.
 */
export function appearanceStamp(patch: AnnotPatch, assetId: string): Stamp | null {
  if (!patch.rect) return null;
  return {
    id: patch.id,
    pageId: patch.pageId,
    type: "stamp",
    rect: patch.rect,
    rotation: 0,
    stamp: { kind: "image", assetId },
  };
}

/**
 * A copy of an object that stands on its own: a copy of an existing
 * annotation (or of an object replacing one) is a new annotation, without
 * the original's xref or comment thread.
 */
export function detachedCopy(object: EditObject): EditObject {
  if (!isAnnotationObject(object) || object.replacesXref === undefined) return object;
  const { replacesXref: _xref, meta: _meta, ...rest } = object;
  return rest as EditObject;
}

/**
 * The comment thread an object stands for: an existing annotation's own
 * thread while it is shown from the PDF (`inDocument` false, or a patch),
 * the object's meta otherwise.
 */
export function commentTargetOf(object: EditObject, inDocument: boolean): CommentTarget {
  if (object.type === "annotPatch") {
    return { kind: "existing", pageId: object.pageId, xref: object.xref };
  }
  if (!inDocument && isAnnotationObject(object) && object.replacesXref) {
    return { kind: "existing", pageId: object.pageId, xref: object.replacesXref };
  }
  return { kind: "object", objectId: object.id };
}

/** Id of the display showing existing annotation `xref` of a page, or null. */
export function displayIdOf(
  displays: readonly ExistingDisplay[],
  pageId: string,
  xref: number,
): string | null {
  return (
    displays.find((display) => display.pageId === pageId && display.annot.xref === xref)?.object
      .id ?? null
  );
}
