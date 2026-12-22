import { useLayoutEffect } from "react";
import type { ClientBox, SelectionFragment, SelectionPage } from "@/lib/pdf-editor/text-selection";
import type { PageGeometry } from "./page-geometry-context";

/*
 * Reads the browser's text selection over the pdf.js text layers into the
 * fragments lib/pdf-editor/text-selection.ts turns into quads: one client
 * rect per selected run piece, with the direction its text runs on screen.
 * Pages find each other by `data-pe-page-id` on the page element; their
 * geometry is registered here by PageView while they are mounted.
 */

const PAGE_GEOMETRIES = new Map<string, PageGeometry>();

/** Keep this page's geometry findable by the selection reader while it is mounted. */
export function useRegisterPageGeometry(geometry: PageGeometry): void {
  useLayoutEffect(() => {
    PAGE_GEOMETRIES.set(geometry.pageId, geometry);
    return () => {
      if (PAGE_GEOMETRIES.get(geometry.pageId) === geometry)
        PAGE_GEOMETRIES.delete(geometry.pageId);
    };
  }, [geometry]);
}

export const PAGE_ID_ATTRIBUTE = "data-pe-page-id";

export interface TextSelectionRead {
  fragments: SelectionFragment[];
  pages: Map<string, SelectionPage>;
  text: string;
  /** Union of the selected rects on screen, for placing a popover. */
  bounds: ClientBox;
}

interface RunFrame {
  angle: number;
  thickness: number;
  /** Index of the run in this read, so pieces of one run join. */
  run: number;
}

/** The screen direction and line thickness of a text run, from its CSS transforms. */
function runFrame(span: HTMLElement, page: HTMLElement, run: number): RunFrame {
  let m = new DOMMatrix();
  for (let el: HTMLElement | null = span; el && el !== page; el = el.parentElement) {
    const transform = getComputedStyle(el).transform;
    if (transform && transform !== "none") m = new DOMMatrix(transform).multiply(m);
  }
  return {
    angle: (Math.atan2(m.b, m.a) * 180) / Math.PI,
    thickness: span.offsetHeight * Math.hypot(m.c, m.d),
    run,
  };
}

function isTextRun(node: Node): node is Text {
  const parent = node.parentElement;
  return (
    node.nodeType === Node.TEXT_NODE &&
    parent !== null &&
    parent.tagName === "SPAN" &&
    parent.getAttribute("role") !== "img" &&
    parent.closest(".textLayer") !== null
  );
}

function textNodesIn(range: Range): Text[] {
  const root = range.commonAncestorContainer;
  if (root.nodeType === Node.TEXT_NODE) return isTextRun(root) ? [root as Text] : [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) =>
      range.intersectsNode(node) && isTextRun(node)
        ? NodeFilter.FILTER_ACCEPT
        : NodeFilter.FILTER_REJECT,
  });
  const nodes: Text[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) nodes.push(node as Text);
  return nodes;
}

/** Whether the selection starts or ends inside an editor page's text layer. */
export function selectionTouchesPages(selection: Selection | null): boolean {
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return false;
  const inside = (node: Node | null) => {
    const el = node?.nodeType === Node.ELEMENT_NODE ? (node as Element) : node?.parentElement;
    return el?.closest(`.textLayer`)?.closest(`[${PAGE_ID_ATTRIBUTE}]`) != null;
  };
  return inside(selection.anchorNode) || inside(selection.focusNode);
}

/** The selected text of the editor's pages, or null when none of it is on a page. */
export function readTextSelection(selection: Selection | null): TextSelectionRead | null {
  if (!selectionTouchesPages(selection) || !selection) return null;
  const fragments: SelectionFragment[] = [];
  const pages = new Map<string, SelectionPage>();
  const frames = new Map<HTMLElement, RunFrame>();
  const bounds = {
    left: Number.POSITIVE_INFINITY,
    top: Number.POSITIVE_INFINITY,
    right: Number.NEGATIVE_INFINITY,
    bottom: Number.NEGATIVE_INFINITY,
  };
  for (let i = 0; i < selection.rangeCount; i++) {
    const range = selection.getRangeAt(i);
    for (const node of textNodesIn(range)) {
      const span = node.parentElement as HTMLElement;
      const pageEl = span.closest<HTMLElement>(`[${PAGE_ID_ATTRIBUTE}]`);
      const pageId = pageEl?.getAttribute(PAGE_ID_ATTRIBUTE);
      const geometry = pageId ? PAGE_GEOMETRIES.get(pageId) : undefined;
      if (!pageEl || !pageId || !geometry) continue;
      const start = node === range.startContainer ? range.startOffset : 0;
      const end = node === range.endContainer ? range.endOffset : node.length;
      if (end <= start) continue;
      if (!pages.has(pageId)) {
        const box = pageEl.getBoundingClientRect();
        pages.set(pageId, { left: box.left, top: box.top, viewportToU: geometry.viewportToU });
      }
      let frame = frames.get(span);
      if (!frame) {
        frame = runFrame(span, pageEl, frames.size);
        frames.set(span, frame);
      }
      const piece = document.createRange();
      piece.setStart(node, start);
      piece.setEnd(node, end);
      for (const rect of piece.getClientRects()) {
        if (rect.width <= 0 || rect.height <= 0) continue;
        fragments.push({
          pageId,
          rect: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom },
          angle: frame.angle,
          thickness: frame.thickness,
          run: frame.run,
        });
        bounds.left = Math.min(bounds.left, rect.left);
        bounds.top = Math.min(bounds.top, rect.top);
        bounds.right = Math.max(bounds.right, rect.right);
        bounds.bottom = Math.max(bounds.bottom, rect.bottom);
      }
    }
  }
  if (fragments.length === 0) return null;
  return { fragments, pages, text: selection.toString(), bounds };
}
