import type { Bookmark, EditDocument, OutlineItem, PageRef } from "@snapotter/shared";

/** A node's position: the child index at each level, root first. */
export type OutlinePath = number[];

/** The server rejects deeper trees (ops.ts MAX_BOOKMARK_DEPTH). */
export const MAX_OUTLINE_DEPTH = 16;
/** ops.ts MAX_BOOKMARKS, counted over the whole tree. */
export const MAX_OUTLINE_NODES = 10_000;

/**
 * Marks a bookmark whose page is gone. Never stored in the document: it only
 * exists in the tree built from inspect, and is stripped before a commit.
 */
export const REMOVED_PAGE_ID = "";

/**
 * Inspect's outline names pages by base page index. The document's bookmarks
 * name pages by PageRef id, so each entry maps to the first PageRef showing
 * that base page; an entry whose page is no longer in the document, or that
 * never had a destination (page -1), becomes REMOVED_PAGE_ID.
 */
export function outlineToBookmarks(outline: OutlineItem[], pages: PageRef[]): Bookmark[] {
  const byBaseIndex = new Map<number, string>();
  for (const ref of pages) {
    if (ref.kind === "source" && ref.source === "base" && !byBaseIndex.has(ref.index)) {
      byBaseIndex.set(ref.index, ref.id);
    }
  }
  const convert = (items: OutlineItem[]): Bookmark[] =>
    items.map((item) => {
      const node: Bookmark = {
        title: item.title.slice(0, 500) || " ",
        pageId: byBaseIndex.get(item.page) ?? REMOVED_PAGE_ID,
        children: convert(item.children),
      };
      if (item.y !== null && Number.isFinite(item.y)) node.y = item.y;
      return node;
    });
  return convert(outline);
}

/** Drop bookmarks whose page fails `keep`, promoting their children into their place. */
export function pruneBookmarks(tree: Bookmark[], keep: (pageId: string) => boolean): Bookmark[] {
  return tree.flatMap((node) => {
    const children = pruneBookmarks(node.children, keep);
    return keep(node.pageId) ? [{ ...node, children }] : children;
  });
}

/** The tree without bookmarks that never had a page (inspect entries with no destination). */
export function withoutPlaceholders(tree: Bookmark[]): Bookmark[] {
  return pruneBookmarks(tree, (pageId) => pageId !== REMOVED_PAGE_ID);
}

export interface OutlineRow {
  node: Bookmark;
  path: OutlinePath;
  depth: number;
}

/** The tree in reading order, one row per node. */
export function flattenOutline(
  tree: Bookmark[],
  prefix: OutlinePath = [],
  out: OutlineRow[] = [],
): OutlineRow[] {
  tree.forEach((node, i) => {
    const path = [...prefix, i];
    out.push({ node, path, depth: path.length });
    flattenOutline(node.children, path, out);
  });
  return out;
}

export function samePath(a: OutlinePath | null, b: OutlinePath | null): boolean {
  return a !== null && b !== null && a.length === b.length && a.every((v, i) => v === b[i]);
}

export function countBookmarks(tree: Bookmark[]): number {
  let n = 0;
  for (const node of tree) n += 1 + countBookmarks(node.children);
  return n;
}

/** Levels in a subtree: a leaf is 1. */
export function subtreeHeight(node: Bookmark): number {
  let height = 0;
  for (const child of node.children) height = Math.max(height, subtreeHeight(child));
  return height + 1;
}

export function getNode(tree: Bookmark[], path: OutlinePath): Bookmark | null {
  let list = tree;
  let node: Bookmark | undefined;
  for (const index of path) {
    node = list[index];
    if (!node) return null;
    list = node.children;
  }
  return node ?? null;
}

function updateList(
  tree: Bookmark[],
  parent: OutlinePath,
  fn: (list: Bookmark[]) => Bookmark[],
): Bookmark[] {
  if (parent.length === 0) return fn(tree);
  const [head, ...rest] = parent;
  return tree.map((node, i) =>
    i === head ? { ...node, children: updateList(node.children, rest, fn) } : node,
  );
}

export interface OutlineEdit {
  tree: Bookmark[];
  /** Where the edited node ended up, for keeping the selection on it. */
  path: OutlinePath;
}

/** Add `node` right after the node at `after`, or at the end of the top level. */
export function insertBookmark(
  tree: Bookmark[],
  after: OutlinePath | null,
  node: Bookmark,
): OutlineEdit | null {
  if (countBookmarks(tree) + 1 > MAX_OUTLINE_NODES) return null;
  if (!after || after.length === 0) {
    return { tree: [...tree, node], path: [tree.length] };
  }
  const parent = after.slice(0, -1);
  const index = after[after.length - 1] + 1;
  return {
    tree: updateList(tree, parent, (list) => [...list.slice(0, index), node, ...list.slice(index)]),
    path: [...parent, index],
  };
}

export function renameBookmark(tree: Bookmark[], path: OutlinePath, title: string): Bookmark[] {
  const parent = path.slice(0, -1);
  const index = path[path.length - 1];
  return updateList(tree, parent, (list) =>
    list.map((node, i) => (i === index ? { ...node, title } : node)),
  );
}

/** Delete a node; its children move up into its place, or go with it. */
export function removeBookmark(
  tree: Bookmark[],
  path: OutlinePath,
  children: "promote" | "delete",
): Bookmark[] {
  const parent = path.slice(0, -1);
  const index = path[path.length - 1];
  return updateList(tree, parent, (list) =>
    list.flatMap((node, i) => {
      if (i !== index) return [node];
      return children === "promote" ? node.children : [];
    }),
  );
}

/** Swap a node with its previous (-1) or next (1) sibling. */
export function moveBookmark(
  tree: Bookmark[],
  path: OutlinePath,
  direction: -1 | 1,
): OutlineEdit | null {
  const parent = path.slice(0, -1);
  const index = path[path.length - 1];
  const target = index + direction;
  const siblings = parent.length === 0 ? tree : getNode(tree, parent)?.children;
  if (!siblings || target < 0 || target >= siblings.length) return null;
  return {
    tree: updateList(tree, parent, (list) => {
      const next = [...list];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    }),
    path: [...parent, target],
  };
}

export function canIndent(tree: Bookmark[], path: OutlinePath): boolean {
  const node = getNode(tree, path);
  const index = path[path.length - 1];
  if (!node || index === 0) return false;
  // The node moves one level down; its deepest descendant must stay within the cap.
  return path.length + subtreeHeight(node) <= MAX_OUTLINE_DEPTH;
}

export function canOutdent(path: OutlinePath): boolean {
  return path.length > 1;
}

/** Make a node the last child of its previous sibling. */
export function indentBookmark(tree: Bookmark[], path: OutlinePath): OutlineEdit | null {
  if (!canIndent(tree, path)) return null;
  const node = getNode(tree, path) as Bookmark;
  const previous = [...path.slice(0, -1), path[path.length - 1] - 1];
  const previousChildren = (getNode(tree, previous) as Bookmark).children.length;
  const without = removeBookmark(tree, path, "delete");
  return {
    tree: attach(without, previous, node),
    path: [...previous, previousChildren],
  };
}

function attach(tree: Bookmark[], parent: OutlinePath, node: Bookmark): Bookmark[] {
  const [head, ...rest] = parent;
  return tree.map((n, i) => {
    if (i !== head) return n;
    return rest.length === 0
      ? { ...n, children: [...n.children, node] }
      : { ...n, children: attach(n.children, rest, node) };
  });
}

/** Move a node out of its parent, to sit right after it. */
export function outdentBookmark(tree: Bookmark[], path: OutlinePath): OutlineEdit | null {
  if (!canOutdent(path)) return null;
  const node = getNode(tree, path) as Bookmark;
  const parent = path.slice(0, -1);
  const grandparent = parent.slice(0, -1);
  const index = parent[parent.length - 1] + 1;
  const without = removeBookmark(tree, path, "delete");
  return {
    tree: updateList(without, grandparent, (list) => [
      ...list.slice(0, index),
      node,
      ...list.slice(index),
    ]),
    path: [...grandparent, index],
  };
}

/** Path of the first node (depth first) matching `pred`, for tests and selection repair. */
export function findBookmark(
  tree: Bookmark[],
  pred: (node: Bookmark) => boolean,
  prefix: OutlinePath = [],
): OutlinePath | null {
  for (let i = 0; i < tree.length; i++) {
    const path = [...prefix, i];
    if (pred(tree[i])) return path;
    const inner = findBookmark(tree[i].children, pred, path);
    if (inner) return inner;
  }
  return null;
}

/** The set of page ids in a document, for removed-page checks. */
export function pageIdSet(pages: PageRef[]): Set<string> {
  return new Set(pages.map((p) => p.id));
}

/**
 * The document as it goes to the server, which rejects a page id that is no
 * longer in the document. Bookmarks on a deleted page are dropped (their
 * children move up) and a label range that starts on a deleted page is
 * dropped; undoing the deletion before saving keeps both.
 */
export function withoutDeadPageRefs(doc: EditDocument): EditDocument {
  const ids = pageIdSet(doc.pages);
  const { bookmarks, pageLabels } = doc.document;
  const nextBookmarks = bookmarks ? pruneBookmarks(bookmarks, (id) => ids.has(id)) : bookmarks;
  const nextLabels = pageLabels
    ? pageLabels.filter((label) => ids.has(label.startPageId))
    : pageLabels;
  const bookmarksChanged =
    bookmarks && nextBookmarks && countBookmarks(bookmarks) !== countBookmarks(nextBookmarks);
  const labelsChanged = pageLabels && nextLabels && pageLabels.length !== nextLabels.length;
  if (!bookmarksChanged && !labelsChanged) return doc;
  return {
    ...doc,
    document: { ...doc.document, bookmarks: nextBookmarks, pageLabels: nextLabels },
  };
}
