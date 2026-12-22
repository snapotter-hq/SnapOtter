import type {
  Bookmark,
  DocumentOps,
  EditDocument,
  EditObject,
  ExportOptions,
  PageRef,
  Rect,
} from "@snapotter/shared";
import { type Command, createCommand, type ObjectChange } from "@/stores/pdf-editor-history";
import { type IdFactory, newId } from "./ids";

// Every builder returns null when the edit would change nothing, so callers
// never push empty undo steps. Labels are stable keys, translated at display.

type PageRotation = PageRef["rotate"];
export type ObjectPatch = Partial<EditObject>;

/** Structural equality for plain JSON values (objects, arrays, primitives). */
export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = Object.keys(left);
  if (keys.length !== Object.keys(right).length) return false;
  return keys.every((key) => key in right && deepEqual(left[key], right[key]));
}

export function addObjects(doc: EditDocument, objects: EditObject[]): Command | null {
  if (objects.length === 0) return null;
  const pageIds = new Set(doc.pages.map((page) => page.id));
  const taken = new Set(doc.objects.map((object) => object.id));
  for (const object of objects) {
    if (!pageIds.has(object.pageId)) throw new Error(`unknown page ${object.pageId}`);
    if (taken.has(object.id)) throw new Error(`duplicate object id ${object.id}`);
    taken.add(object.id);
  }
  const after: ObjectChange[] = objects.map((object, i) => ({
    id: object.id,
    object,
    index: doc.objects.length + i,
  }));
  const before: ObjectChange[] = objects.map((object) => ({
    id: object.id,
    object: null,
    index: 0,
  }));
  return createCommand("objects.add", { objects: before }, { objects: after });
}

export function updateObject(doc: EditDocument, id: string, patch: ObjectPatch): Command | null {
  const index = doc.objects.findIndex((object) => object.id === id);
  if (index < 0) return null;
  const current = doc.objects[index] as EditObject;
  const { id: _id, type: _type, ...fields } = patch as Record<string, unknown>;
  const changed = Object.entries(fields).some(
    ([key, value]) => !deepEqual((current as Record<string, unknown>)[key], value),
  );
  if (!changed) return null;
  const next = { ...current, ...fields } as EditObject;
  if (!doc.pages.some((page) => page.id === next.pageId)) {
    throw new Error(`unknown page ${next.pageId}`);
  }
  return createCommand(
    "objects.update",
    { objects: [{ id, object: current, index }] },
    { objects: [{ id, object: next, index }] },
  );
}

export interface ObjectUpdate {
  id: string;
  patch: ObjectPatch;
}

/** Several object edits as one step (a group move or resize, align, distribute). */
export function updateObjects(doc: EditDocument, updates: readonly ObjectUpdate[]): Command | null {
  const before: ObjectChange[] = [];
  const after: ObjectChange[] = [];
  const seen = new Set<string>();
  for (const { id, patch } of updates) {
    if (seen.has(id)) throw new Error(`updateObjects: ${id} listed twice`);
    seen.add(id);
    const single = updateObject(doc, id, patch);
    if (!single?.before.objects || !single.after.objects) continue;
    before.push(...single.before.objects);
    after.push(...single.after.objects);
  }
  if (after.length === 0) return null;
  return createCommand("objects.update", { objects: before }, { objects: after });
}

export type ZOrderMove = "forward" | "backward" | "front" | "back";

/**
 * Restack objects within their page. Z-order is array order, and each page's
 * objects keep the array slots they held, so other pages never move. Forward
 * and backward step past one unselected neighbour on the same page.
 */
export function reorderObjects(
  doc: EditDocument,
  ids: readonly string[],
  move: ZOrderMove,
): Command | null {
  const wanted = new Set(ids);
  const pages = new Set(doc.objects.filter((o) => wanted.has(o.id)).map((o) => o.pageId));
  const before: ObjectChange[] = [];
  const after: ObjectChange[] = [];
  for (const pageId of pages) {
    const slots: number[] = [];
    const stack: EditObject[] = [];
    doc.objects.forEach((object, index) => {
      if (object.pageId !== pageId) return;
      slots.push(index);
      stack.push(object);
    });
    const next = restack(stack, wanted, move);
    next.forEach((object, i) => {
      if (object === stack[i]) return;
      after.push({ id: object.id, object, index: slots[i] });
    });
    const moved = new Set(after.map((change) => change.id));
    stack.forEach((object, i) => {
      if (moved.has(object.id)) before.push({ id: object.id, object, index: slots[i] });
    });
  }
  if (after.length === 0) return null;
  return createCommand("objects.reorder", { objects: before }, { objects: after });
}

function restack(stack: EditObject[], wanted: ReadonlySet<string>, move: ZOrderMove): EditObject[] {
  const picked = stack.filter((o) => wanted.has(o.id));
  const rest = stack.filter((o) => !wanted.has(o.id));
  if (move === "front") return [...rest, ...picked];
  if (move === "back") return [...picked, ...rest];
  const next = [...stack];
  if (move === "forward") {
    for (let i = next.length - 2; i >= 0; i--) {
      if (wanted.has(next[i].id) && !wanted.has(next[i + 1].id)) {
        [next[i], next[i + 1]] = [next[i + 1], next[i]];
      }
    }
  } else {
    for (let i = 1; i < next.length; i++) {
      if (wanted.has(next[i].id) && !wanted.has(next[i - 1].id)) {
        [next[i], next[i - 1]] = [next[i - 1], next[i]];
      }
    }
  }
  return next;
}

export function removeObjects(doc: EditDocument, ids: readonly string[]): Command | null {
  const wanted = new Set(ids);
  const before: ObjectChange[] = [];
  doc.objects.forEach((object, index) => {
    if (wanted.has(object.id)) before.push({ id: object.id, object, index });
  });
  if (before.length === 0) return null;
  const after = before.map((change) => ({ id: change.id, object: null, index: 0 }));
  return createCommand("objects.remove", { objects: before }, { objects: after });
}

/** Swap in a whole other document (a restored draft) as one step. */
export function replaceDocument(doc: EditDocument, next: EditDocument): Command | null {
  if (deepEqual(doc, next)) return null;
  const nextIds = new Set(next.objects.map((object) => object.id));
  const currentIds = new Set(doc.objects.map((object) => object.id));
  const before: ObjectChange[] = [
    ...doc.objects.map((object, index) => ({ id: object.id, object, index })),
    ...next.objects
      .filter((object) => !currentIds.has(object.id))
      .map((object) => ({ id: object.id, object: null, index: 0 })),
  ];
  const after: ObjectChange[] = [
    ...next.objects.map((object, index) => ({ id: object.id, object, index })),
    ...doc.objects
      .filter((object) => !nextIds.has(object.id))
      .map((object) => ({ id: object.id, object: null, index: 0 })),
  ];
  return createCommand(
    "document.replace",
    { pages: doc.pages, objects: before, document: doc.document, export: doc.export },
    { pages: next.pages, objects: after, document: next.document, export: next.export },
  );
}

export function setPages(doc: EditDocument, pages: PageRef[], label = "pages.set"): Command | null {
  if (pages.length === 0) throw new Error("a document needs at least one page");
  if (pages === doc.pages) return null;
  return createCommand(label, { pages: doc.pages }, { pages });
}

export function updateDocumentOps(doc: EditDocument, patch: Partial<DocumentOps>): Command | null {
  const changed = Object.entries(patch).some(
    ([key, value]) => doc.document[key as keyof DocumentOps] !== value,
  );
  if (!changed) return null;
  return createCommand(
    "document.update",
    { document: doc.document },
    { document: { ...doc.document, ...patch } },
  );
}

export function updateExport(doc: EditDocument, patch: Partial<ExportOptions>): Command | null {
  const changed = Object.entries(patch).some(
    ([key, value]) => doc.export[key as keyof ExportOptions] !== value,
  );
  if (!changed) return null;
  return createCommand(
    "export.update",
    { export: doc.export },
    { export: { ...doc.export, ...patch } },
  );
}

/**
 * Move the selected pages, keeping their relative order, so the first of them
 * lands at `toIndex` of the list left after lifting them out.
 */
export function movePages(
  doc: EditDocument,
  pageIds: readonly string[],
  toIndex: number,
): Command | null {
  const wanted = new Set(pageIds);
  const moving = doc.pages.filter((page) => wanted.has(page.id));
  if (moving.length === 0) return null;
  const rest = doc.pages.filter((page) => !wanted.has(page.id));
  const at = Math.max(0, Math.min(toIndex, rest.length));
  const pages = [...rest.slice(0, at), ...moving, ...rest.slice(at)];
  if (pages.every((page, i) => page === doc.pages[i])) return null;
  return setPages(doc, pages, "pages.move");
}

export function rotatePages(
  doc: EditDocument,
  pageIds: readonly string[],
  delta: 90 | 180 | 270 | -90,
): Command | null {
  const wanted = new Set(pageIds);
  if (!doc.pages.some((page) => wanted.has(page.id))) return null;
  const pages = doc.pages.map((page) =>
    wanted.has(page.id)
      ? ({
          ...page,
          rotate: ((((page.rotate + delta) % 360) + 360) % 360) as PageRotation,
        } as PageRef)
      : page,
  );
  return setPages(doc, pages, "pages.rotate");
}

/**
 * Set (or clear, with null) the crop box of several pages as one step. Crop
 * boxes are U-space rectangles of each page at rotation 0; objects outside a
 * crop stay in the document, they are just not shown.
 */
export function setPageCropBoxes(
  doc: EditDocument,
  updates: ReadonlyMap<string, Rect | null>,
): Command | null {
  let changed = false;
  const pages = doc.pages.map((page) => {
    if (!updates.has(page.id)) return page;
    const cropBox = updates.get(page.id) ?? null;
    if (deepEqual(page.cropBox, cropBox)) return page;
    changed = true;
    return { ...page, cropBox } as PageRef;
  });
  return changed ? setPages(doc, pages, "pages.crop") : null;
}

/**
 * Objects bound to something that exists once in the file (an existing
 * annotation or link by xref, a form field by its unique name) cannot be
 * copied: two copies would replace or claim the same thing.
 */
export function isCopyableObject(object: EditObject): boolean {
  if (
    object.type === "annotPatch" ||
    object.type === "annotDelete" ||
    object.type === "widgetDelete"
  )
    return false;
  if (object.type === "formField") return false;
  return !("replacesXref" in object && object.replacesXref !== undefined);
}

/**
 * Duplicate pages, each copy placed right after its original, along with the
 * objects on it (new ids). Edits bound to an existing xref or form field stay
 * on the original only: applying them twice would collide.
 */
export function duplicatePages(
  doc: EditDocument,
  pageIds: readonly string[],
  ids: IdFactory = newId,
): Command | null {
  const wanted = new Set(pageIds);
  if (!doc.pages.some((page) => wanted.has(page.id))) return null;
  const copyOf = new Map<string, string>();
  const pages: PageRef[] = [];
  for (const page of doc.pages) {
    pages.push(page);
    if (!wanted.has(page.id)) continue;
    const id = ids();
    copyOf.set(page.id, id);
    pages.push({ ...page, id });
  }
  const copies: EditObject[] = doc.objects
    .filter((object) => copyOf.has(object.pageId) && isCopyableObject(object))
    .map((object) => ({ ...object, id: ids(), pageId: copyOf.get(object.pageId) as string }));
  const objectAfter: ObjectChange[] = copies.map((object, i) => ({
    id: object.id,
    object,
    index: doc.objects.length + i,
  }));
  return createCommand(
    "pages.duplicate",
    {
      pages: doc.pages,
      objects: copies.map((object) => ({ id: object.id, object: null, index: 0 })),
    },
    { pages, objects: objectAfter },
  );
}

/** Insert page refs so the first lands at `atIndex` (0 = before the first page). */
export function insertPages(
  doc: EditDocument,
  newPages: PageRef[],
  atIndex: number,
  label = "pages.insert",
): Command | null {
  if (newPages.length === 0) return null;
  const taken = new Set(doc.pages.map((page) => page.id));
  for (const page of newPages) {
    if (taken.has(page.id)) throw new Error(`duplicate page id ${page.id}`);
    taken.add(page.id);
  }
  const at = Math.max(0, Math.min(atIndex, doc.pages.length));
  return setPages(doc, [...doc.pages.slice(0, at), ...newPages, ...doc.pages.slice(at)], label);
}

export function makeBlankPage(
  size: { width: number; height: number },
  ids: IdFactory = newId,
): PageRef {
  return {
    id: ids(),
    kind: "blank",
    width: size.width,
    height: size.height,
    rotate: 0,
    cropBox: null,
  };
}

export function makeImagePage(
  assetId: string,
  size: { width: number; height: number },
  ids: IdFactory = newId,
): PageRef {
  return {
    id: ids(),
    kind: "image",
    assetId,
    width: size.width,
    height: size.height,
    rotate: 0,
    cropBox: null,
  };
}

/** Refs for pages of an inserted PDF; `rotations` carries each page's own /Rotate when known. */
export function makeSourcePages(
  source: string,
  indices: readonly number[],
  rotations: readonly PageRotation[] = [],
  ids: IdFactory = newId,
): PageRef[] {
  return indices.map((index, i) => ({
    id: ids(),
    kind: "source",
    source,
    index,
    rotate: rotations[i] ?? 0,
    cropBox: null,
  }));
}

function pruneBookmarks(nodes: Bookmark[], gone: ReadonlySet<string>): Bookmark[] {
  return nodes.flatMap((node) => {
    const children = pruneBookmarks(node.children, gone);
    return gone.has(node.pageId) ? children : [{ ...node, children }];
  });
}

/** Keep document ops pointing only at pages that survive a removal. */
function dropPageReferences(
  ops: DocumentOps,
  gone: ReadonlySet<string>,
  survivors: readonly PageRef[],
  originalOrder: readonly PageRef[],
): DocumentOps {
  const next: DocumentOps = { ...ops };
  if (ops.bookmarks) next.bookmarks = pruneBookmarks(ops.bookmarks, gone);
  if (ops.pageLabels) {
    // A label run that started on a removed page now starts on the next surviving page.
    const survivorIds = new Set(survivors.map((page) => page.id));
    const labels: typeof ops.pageLabels = [];
    for (const label of ops.pageLabels) {
      if (!gone.has(label.startPageId)) {
        labels.push(label);
        continue;
      }
      const from = originalOrder.findIndex((page) => page.id === label.startPageId);
      const heir = originalOrder.slice(from + 1).find((page) => survivorIds.has(page.id));
      const claimed =
        labels.some((l) => l.startPageId === heir?.id) ||
        ops.pageLabels.some((l) => l.startPageId === heir?.id);
      if (heir && !claimed) labels.push({ ...label, startPageId: heir.id });
    }
    next.pageLabels = labels.length > 0 ? labels : null;
  }
  next.redactSearch = ops.redactSearch.flatMap((spec) => {
    if (spec.pageIds === "all") return [spec];
    const pageIds = spec.pageIds.filter((id) => !gone.has(id));
    return pageIds.length > 0 ? [{ ...spec, pageIds }] : [];
  });
  return next;
}

/**
 * Remove pages in one command: their objects, links that target them,
 * bookmarks, page-label starts, search scopes and a signature field placed on
 * them go too, so the document still validates and undo restores all of it.
 * Returns null when nothing matches or every page would be removed.
 */
export function removePages(doc: EditDocument, pageIds: readonly string[]): Command | null {
  const gone = new Set(pageIds.filter((id) => doc.pages.some((page) => page.id === id)));
  if (gone.size === 0 || gone.size >= doc.pages.length) return null;
  const pages = doc.pages.filter((page) => !gone.has(page.id));

  const removed: ObjectChange[] = [];
  doc.objects.forEach((object, index) => {
    const onGonePage = gone.has(object.pageId);
    const linksToGonePage =
      object.type === "link" && object.target.kind === "page" && gone.has(object.target.pageId);
    if (onGonePage || linksToGonePage) removed.push({ id: object.id, object, index });
  });

  const document = dropPageReferences(doc.document, gone, pages, doc.pages);
  const documentChanged = JSON.stringify(document) !== JSON.stringify(doc.document);
  const signatureField = doc.export.digitalSignature?.field;
  const exportChanged = signatureField?.kind === "new" && gone.has(signatureField.pageId);

  const before = {
    pages: doc.pages,
    objects: removed,
    ...(documentChanged ? { document: doc.document } : {}),
    ...(exportChanged ? { export: doc.export } : {}),
  };
  const after = {
    pages,
    objects: removed.map((change) => ({ id: change.id, object: null, index: 0 })),
    ...(documentChanged ? { document } : {}),
    ...(exportChanged && doc.export.digitalSignature
      ? {
          export: {
            ...doc.export,
            digitalSignature: {
              ...doc.export.digitalSignature,
              field: { kind: "invisible" as const },
            },
          },
        }
      : {}),
  };
  return createCommand("pages.remove", before, after);
}

/**
 * Put `replacement` where page `pageId` is, as one step: the old page goes the
 * way removePages takes it (its objects and the references to it), and the
 * new one starts with no edits.
 */
export function replacePage(
  doc: EditDocument,
  pageId: string,
  replacement: PageRef,
): Command | null {
  const at = doc.pages.findIndex((page) => page.id === pageId);
  if (at < 0) return null;
  const inserted = insertPages(doc, [replacement], at + 1, "pages.replace");
  if (!inserted) return null;
  const withNew = inserted.apply(doc);
  const removed = removePages(withNew, [pageId]);
  if (!removed) return null;
  return createCommand("pages.replace", { ...removed.before, pages: doc.pages }, removed.after);
}
