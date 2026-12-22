import type {
  AnnotMeta,
  EditDocument,
  EditObject,
  InspectAnnot,
  InspectPage,
  Rect,
} from "@snapotter/shared";
import { objectBounds } from "./hit-test";

/*
 * The comment list, pure: every annotation of the document (objects added in
 * the editor and annotations already in the PDF, from inspect) with its
 * comment thread, in one shape the comments panel and the "Comment"
 * properties section share.
 *
 * Replies and review status are hidden Text annotations linked by /IRT on the
 * server, so an existing annotation's thread is rebuilt from its children in
 * inspect. Editing that thread sends an annotPatch whose meta replaces the
 * whole thread, so the meta always carries the existing replies too.
 */

export type CommentStatus = AnnotMeta["status"];
export const COMMENT_STATUSES: readonly CommentStatus[] = [
  "none",
  "accepted",
  "rejected",
  "completed",
  "cancelled",
];

export type CommentKind =
  | "highlight"
  | "underline"
  | "strikeout"
  | "squiggly"
  | "note"
  | "ink"
  | "shape"
  | "stamp"
  | "measure"
  | "freeText"
  | "other";

export const COMMENT_KINDS: readonly CommentKind[] = [
  "highlight",
  "underline",
  "strikeout",
  "squiggly",
  "note",
  "ink",
  "shape",
  "stamp",
  "measure",
  "freeText",
  "other",
];

export type AnnotationObject = Extract<
  EditObject,
  { type: "markup" | "note" | "ink" | "shape" | "stamp" | "measure" }
>;

const ANNOTATION_TYPES = new Set<EditObject["type"]>([
  "markup",
  "note",
  "ink",
  "shape",
  "stamp",
  "measure",
]);

export function isAnnotationObject(object: EditObject): object is AnnotationObject {
  return ANNOTATION_TYPES.has(object.type);
}

export type CommentTarget =
  | { kind: "object"; objectId: string }
  | { kind: "existing"; pageId: string; xref: number };

export interface CommentReply {
  id: string;
  contents: string;
  /** ISO date, or null when unknown. */
  createdAt: string | null;
  author: string;
  /** Added in this editing session, so the user may still change or remove it. */
  editable: boolean;
}

export interface CommentEntry {
  key: string;
  target: CommentTarget;
  pageId: string;
  /** Position of the page in doc.pages. */
  pageIndex: number;
  kind: CommentKind;
  author: string;
  /** ISO date the annotation was made, or null when unknown. */
  date: string | null;
  contents: string;
  replies: CommentReply[];
  status: CommentStatus;
  /** Not in the saved PDF yet (new, or an existing one with unsaved comment changes). */
  pending: boolean;
  bounds: Rect | null;
}

export function targetKey(target: CommentTarget): string {
  return target.kind === "object" ? `o:${target.objectId}` : `x:${target.pageId}:${target.xref}`;
}

/** "D:YYYYMMDDHHmmSS+hh'mm'" (any tail may be missing) to an ISO date, or null. */
export function parsePdfDate(value: string | null | undefined): string | null {
  const m = /^(?:D:)?(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?(Z|[+-]\d{2}'?\d{2}'?)?/.exec(
    (value ?? "").trim(),
  );
  if (!m) return null;
  const [, y, mo = "01", d = "01", h = "00", mi = "00", s = "00", zone] = m;
  let offset = "Z";
  if (zone && zone !== "Z") {
    const digits = zone.replace(/'/g, "");
    offset = `${digits.slice(0, 3)}:${digits.slice(3, 5)}`;
  }
  const date = new Date(`${y}-${mo}-${d}T${h}:${mi}:${s}${offset}`);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** A review /State name from inspect ("/Accepted") as a status. */
export function statusFromState(state: string | null | undefined): CommentStatus | null {
  if (!state) return null;
  const name = state.replace(/^\//, "").toLowerCase();
  return (COMMENT_STATUSES as readonly string[]).includes(name) ? (name as CommentStatus) : null;
}

export function kindOfObject(object: AnnotationObject): CommentKind {
  return object.type === "markup" ? object.subtype : object.type;
}

const INSPECT_KINDS: Record<string, CommentKind> = {
  Highlight: "highlight",
  Underline: "underline",
  StrikeOut: "strikeout",
  Squiggly: "squiggly",
  Text: "note",
  Ink: "ink",
  Square: "shape",
  Circle: "shape",
  Line: "shape",
  PolyLine: "shape",
  Polygon: "shape",
  Stamp: "stamp",
  FreeText: "freeText",
};

export function kindOfAnnot(annot: Pick<InspectAnnot, "type">): CommentKind {
  return INSPECT_KINDS[annot.type] ?? "other";
}

/** Reply id for an existing reply annotation; ids must match the ops idSchema. */
export function existingReplyId(xref: number): string {
  return `x${xref}`;
}

const byDate = (a: InspectAnnot, b: InspectAnnot) =>
  (parsePdfDate(a.created || a.modified) ?? "").localeCompare(
    parsePdfDate(b.created || b.modified) ?? "",
  ) || a.xref - b.xref;

/** A page's annotations by the xref they reply to (/IRT). */
export function childrenByParent(page: InspectPage): Map<number, InspectAnnot[]> {
  const index = new Map<number, InspectAnnot[]>();
  for (const annot of page.annots) {
    if (!annot.irtXref) continue;
    const list = index.get(annot.irtXref);
    if (list) list.push(annot);
    else index.set(annot.irtXref, [annot]);
  }
  return index;
}

/** The comment thread of an existing annotation as the PDF stores it. */
export function existingThread(
  page: InspectPage,
  annot: InspectAnnot,
  index: ReadonlyMap<number, InspectAnnot[]> = childrenByParent(page),
): { meta: AnnotMeta; authors: Map<string, string> } {
  const children = index.get(annot.xref) ?? [];
  const replies = children.filter((a) => !a.state).sort(byDate);
  const states = children.filter((a) => a.state).sort(byDate);
  const last = states.length > 0 ? statusFromState(states[states.length - 1].state) : null;
  const authors = new Map<string, string>();
  for (const reply of replies) authors.set(existingReplyId(reply.xref), reply.author);
  return {
    meta: {
      contents: annot.contents,
      replies: replies.map((reply) => ({
        id: existingReplyId(reply.xref),
        contents: reply.contents,
        createdAt: parsePdfDate(reply.created || reply.modified) ?? "",
      })),
      status: last ?? "none",
    },
    authors,
  };
}

/** Meta of an entry, as an object or annotPatch carries it. */
export function entryMeta(entry: Pick<CommentEntry, "contents" | "replies" | "status">): AnnotMeta {
  return {
    contents: entry.contents,
    replies: entry.replies.map((reply) => ({
      id: reply.id,
      contents: reply.contents,
      createdAt: reply.createdAt ?? "",
    })),
    status: entry.status,
  };
}

export const EMPTY_META: AnnotMeta = { contents: "", replies: [], status: "none" };

function annotRectBounds(annot: InspectAnnot): Rect | null {
  const r = annot.rect;
  return r.x1 > r.x0 || r.y1 > r.y0 ? r : null;
}

/** The inspect page shown as doc.pages[i], or undefined for blank, image and inserted pages. */
export function inspectPageFor(
  doc: Pick<EditDocument, "pages">,
  pages: ReadonlyMap<number, InspectPage>,
  pageIndex: number,
): InspectPage | undefined {
  const ref = doc.pages[pageIndex];
  return ref?.kind === "source" && ref.source === "base" ? pages.get(ref.index) : undefined;
}

/**
 * Every annotation with its thread, in page order and, within a page,
 * existing annotations first (as the PDF lists them) and then new objects in
 * z-order. `user` is the name the server will record as the author.
 */
export function collectComments(
  doc: Pick<EditDocument, "pages" | "objects">,
  inspectPages: ReadonlyMap<number, InspectPage>,
  user: string,
): CommentEntry[] {
  const deleted = new Set<string>();
  const replaced = new Set<string>();
  const patches = new Map<string, Extract<EditObject, { type: "annotPatch" }>>();
  for (const object of doc.objects) {
    const k = (xref: number) => `${object.pageId}:${xref}`;
    if (object.type === "annotDelete") deleted.add(k(object.xref));
    else if (object.type === "annotPatch") patches.set(k(object.xref), object);
    else if ("replacesXref" in object && object.replacesXref) replaced.add(k(object.replacesXref));
  }

  const objectsByPage = new Map<string, AnnotationObject[]>();
  for (const object of doc.objects) {
    if (!isAnnotationObject(object)) continue;
    const list = objectsByPage.get(object.pageId);
    if (list) list.push(object);
    else objectsByPage.set(object.pageId, [object]);
  }

  const out: CommentEntry[] = [];
  doc.pages.forEach((ref, index) => {
    const page = inspectPageFor(doc, inspectPages, index);
    const children = page ? childrenByParent(page) : null;
    for (const annot of page?.annots ?? []) {
      const k = `${ref.id}:${annot.xref}`;
      if (annot.irtXref || deleted.has(k) || replaced.has(k)) continue;
      const original = existingThread(page as InspectPage, annot, children ?? undefined);
      const patch = patches.get(k);
      const meta = patch?.meta ?? original.meta;
      const target: CommentTarget = { kind: "existing", pageId: ref.id, xref: annot.xref };
      out.push({
        key: targetKey(target),
        target,
        pageId: ref.id,
        pageIndex: index,
        kind: kindOfAnnot(annot),
        author: annot.author,
        date: parsePdfDate(annot.created || annot.modified),
        contents: meta.contents,
        replies: meta.replies.map((reply) => {
          const author = original.authors.get(reply.id);
          return {
            id: reply.id,
            contents: reply.contents,
            createdAt: reply.createdAt || null,
            author: author ?? user,
            editable: author === undefined,
          };
        }),
        status: meta.status,
        pending: patch?.meta !== undefined,
        bounds: patch?.rect ?? annotRectBounds(annot),
      });
    }
    for (const object of objectsByPage.get(ref.id) ?? []) {
      const meta = object.meta ?? EMPTY_META;
      const target: CommentTarget = { kind: "object", objectId: object.id };
      // An edited copy of an existing annotation keeps its author, date and replies on save.
      const original = object.replacesXref
        ? page?.annots.find((a) => a.xref === object.replacesXref)
        : undefined;
      const authors =
        page && original ? existingThread(page, original, children ?? undefined).authors : null;
      out.push({
        key: targetKey(target),
        target,
        pageId: ref.id,
        pageIndex: index,
        kind: kindOfObject(object),
        author: original ? original.author : user,
        date: original
          ? parsePdfDate(original.created || original.modified)
          : (meta.createdAt ?? null),
        contents: meta.contents,
        replies: meta.replies.map((reply) => {
          const author = authors?.get(reply.id);
          return {
            id: reply.id,
            contents: reply.contents,
            createdAt: reply.createdAt || null,
            author: author ?? user,
            editable: author === undefined,
          };
        }),
        status: meta.status,
        pending: true,
        bounds: objectBounds(object),
      });
    }
  });
  return out;
}

/** The original meta of an existing annotation, for telling an edit from a no-op. */
export function originalMeta(
  doc: Pick<EditDocument, "pages">,
  inspectPages: ReadonlyMap<number, InspectPage>,
  pageId: string,
  xref: number,
): AnnotMeta | null {
  const index = doc.pages.findIndex((page) => page.id === pageId);
  const page = index >= 0 ? inspectPageFor(doc, inspectPages, index) : undefined;
  const annot = page?.annots.find((a) => a.xref === xref);
  return page && annot ? existingThread(page, annot).meta : null;
}

export interface CommentFilter {
  kind: CommentKind | "all";
  author: string | "all";
  status: CommentStatus | "all";
}

export const NO_FILTER: CommentFilter = { kind: "all", author: "all", status: "all" };

export function filterComments(
  entries: readonly CommentEntry[],
  filter: CommentFilter,
): CommentEntry[] {
  return entries.filter(
    (entry) =>
      (filter.kind === "all" || entry.kind === filter.kind) &&
      (filter.author === "all" || entry.author === filter.author) &&
      (filter.status === "all" || entry.status === filter.status),
  );
}

/** Distinct authors, sorted, for the author filter. */
export function commentAuthors(entries: readonly CommentEntry[]): string[] {
  return [...new Set(entries.map((entry) => entry.author))].sort((a, b) => a.localeCompare(b));
}

export interface CommentPageGroup {
  pageId: string;
  pageIndex: number;
  entries: CommentEntry[];
}

export function groupByPage(entries: readonly CommentEntry[]): CommentPageGroup[] {
  const groups: CommentPageGroup[] = [];
  for (const entry of entries) {
    const last = groups[groups.length - 1];
    if (last && last.pageId === entry.pageId) last.entries.push(entry);
    else groups.push({ pageId: entry.pageId, pageIndex: entry.pageIndex, entries: [entry] });
  }
  return groups;
}

let memo: {
  pages: unknown;
  objects: unknown;
  inspect: unknown;
  user: string;
  entries: CommentEntry[];
} | null = null;

/**
 * collectComments for the current document, recomputed only when the pages,
 * objects, inspect data or user change, so every consumer (panel, popup,
 * properties) shares one list and a drag preview, which never touches the
 * document, costs nothing.
 */
export function cachedComments(
  doc: Pick<EditDocument, "pages" | "objects">,
  inspectPages: ReadonlyMap<number, InspectPage>,
  user: string,
): CommentEntry[] {
  if (
    memo &&
    memo.pages === doc.pages &&
    memo.objects === doc.objects &&
    memo.inspect === inspectPages &&
    memo.user === user
  ) {
    return memo.entries;
  }
  const entries = collectComments(doc, inspectPages, user);
  memo = { pages: doc.pages, objects: doc.objects, inspect: inspectPages, user, entries };
  return entries;
}
