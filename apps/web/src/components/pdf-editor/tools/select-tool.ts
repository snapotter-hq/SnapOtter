import {
  applyMatrix,
  type EditObject,
  normalizeRect,
  type Point,
  type Rect,
} from "@snapotter/shared";
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from "react";
import { marqueeSelect, objectBounds, rectCenter, unionRects } from "@/lib/pdf-editor/hit-test";
import {
  displayDeltaToU,
  HANDLE_DIRECTION,
  type Handle,
  isRectObject,
  objectCaps,
  objectRotation,
  resizeRect,
  rotationFromDrag,
  scaleObject,
  translateObject,
  uToDisplay,
} from "@/lib/pdf-editor/object-transform";
import {
  clampDelta,
  SNAP_DISTANCE_PX,
  snapMove,
  snapTargets,
  snapValue,
} from "@/lib/pdf-editor/snapping";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import type { PageGeometry } from "../page-geometry-context";
import { useSelectionOverlay } from "../selection-overlay-store";

/*
 * The select tool. Its capture layer stays off (pointer-events: none), so the
 * text layer keeps native selection; this module handles the pointer events
 * that bubble to the page element instead:
 *
 * - On an object's hit proxy ([data-pe-hit]): select it (Shift, Cmd or Ctrl
 *   toggles) and drag to move the selection.
 * - On a transform handle ([data-pe-handle]): resize or rotate.
 * - On a text run of the text layer: nothing; the browser selects text.
 * - Anywhere else on the page (margins, gaps between lines): drag a marquee
 *   with a mouse or pen, or click to deselect. Alt starts a marquee even over
 *   text. On touch, a drag there scrolls and a tap deselects.
 *
 * A gesture previews in useSelectionOverlay and commits to the editor store
 * once, on release, so a whole drag is one undo step.
 */

const DRAG_START_PX = { mouse: 3, touch: 8 } as const;
export const LONG_PRESS_MS = 500;
const ROTATE_SNAP_SHIFT = 15;

type GestureKind = "move" | "resize" | "rotate" | "marquee" | "tap";

interface Gesture {
  kind: GestureKind;
  pointerId: number;
  pointerType: string;
  page: HTMLElement;
  geometry: PageGeometry;
  startClient: Point;
  startU: Point;
  started: boolean;
  /** Selected objects on this page when the gesture began. */
  originals: EditObject[];
  handle?: Handle;
  /** Plain click on an object that was already part of a group selection. */
  collapseTo?: string;
  additive: boolean;
  longPress?: number;
  preview: EditObject[] | null;
}

let gesture: Gesture | null = null;

function pageRect(geometry: PageGeometry): Rect {
  const corners = [
    { x: 0, y: 0 },
    { x: geometry.width, y: 0 },
    { x: 0, y: geometry.height },
    { x: geometry.width, y: geometry.height },
  ].map((p) => applyMatrix(geometry.viewportToU, p));
  return {
    x0: Math.min(...corners.map((p) => p.x)),
    y0: Math.min(...corners.map((p) => p.y)),
    x1: Math.max(...corners.map((p) => p.x)),
    y1: Math.max(...corners.map((p) => p.y)),
  };
}

function toU(g: { page: HTMLElement; geometry: PageGeometry }, clientX: number, clientY: number) {
  const box = g.page.getBoundingClientRect();
  return applyMatrix(g.geometry.viewportToU, { x: clientX - box.left, y: clientY - box.top });
}

function pageObjects(pageId: string): EditObject[] {
  return usePdfEditorStore.getState().doc.objects.filter((object) => object.pageId === pageId);
}

function selectedOnPage(pageId: string): EditObject[] {
  const { selection, doc } = usePdfEditorStore.getState();
  const wanted = new Set(selection);
  return doc.objects.filter((object) => object.pageId === pageId && wanted.has(object.id));
}

function clearTextSelection() {
  const selection = window.getSelection();
  if (selection && !selection.isCollapsed) selection.removeAllRanges();
}

// While a gesture runs, the browser must not start a text selection under it.
const blockSelectStart = (event: Event) => event.preventDefault();

function begin(next: Gesture, event: ReactPointerEvent<HTMLElement>) {
  gesture = next;
  if (next.kind !== "tap") {
    event.preventDefault();
    clearTextSelection();
    next.page.setPointerCapture?.(event.pointerId);
    document.addEventListener("selectstart", blockSelectStart);
  }
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
  window.addEventListener("pointercancel", onCancel);
}

function end() {
  const g = gesture;
  gesture = null;
  if (g?.longPress) window.clearTimeout(g.longPress);
  window.removeEventListener("pointermove", onMove);
  window.removeEventListener("pointerup", onUp);
  window.removeEventListener("pointercancel", onCancel);
  document.removeEventListener("selectstart", blockSelectStart);
  if (g?.page.hasPointerCapture?.(g.pointerId)) g.page.releasePointerCapture(g.pointerId);
  const overlay = useSelectionOverlay.getState();
  if (overlay.preview || overlay.marquee || overlay.guides) overlay.reset();
}

/** Abandon the gesture in progress (Escape). Returns whether there was one. */
export function cancelSelectGesture(): boolean {
  if (!gesture) return false;
  end();
  return true;
}

export function isSelectGestureActive(): boolean {
  return gesture !== null;
}

function snapThreshold(g: Gesture): number {
  return SNAP_DISTANCE_PX / g.geometry.scale;
}

function otherBounds(g: Gesture): Rect[] {
  const moving = new Set(g.originals.map((o) => o.id));
  return pageObjects(g.geometry.pageId).flatMap((object) => {
    if (moving.has(object.id)) return [];
    const b = objectBounds(object);
    return b ? [b] : [];
  });
}

function groupBounds(objects: readonly EditObject[]): Rect | null {
  return unionRects(objects.flatMap((object) => objectBounds(object) ?? []));
}

function previewMove(g: Gesture, p: Point, event: PointerEvent) {
  const bounds = groupBounds(g.originals);
  if (!bounds) return;
  let dx = p.x - g.startU.x;
  let dy = p.y - g.startU.y;
  if (event.shiftKey) {
    // Constrain to the axis the drag mostly follows, as the user sees it.
    const shown = uToDisplay({ x: dx, y: dy }, g.geometry.rotation);
    const along =
      Math.abs(shown.x) >= Math.abs(shown.y)
        ? displayDeltaToU(shown.x, 0, g.geometry.rotation)
        : displayDeltaToU(0, shown.y, g.geometry.rotation);
    dx = along.x;
    dy = along.y;
  }
  let guides = { x: null as number | null, y: null as number | null };
  // Cmd or Ctrl held during the drag turns snapping off.
  if (!(event.metaKey || event.ctrlKey)) {
    const moved = {
      x0: bounds.x0 + dx,
      y0: bounds.y0 + dy,
      x1: bounds.x1 + dx,
      y1: bounds.y1 + dy,
    };
    const snap = snapMove(
      moved,
      snapTargets(pageRect(g.geometry), otherBounds(g)),
      snapThreshold(g),
    );
    dx += snap.dx;
    dy += snap.dy;
    guides = snap.guides;
  }
  const clamped = clampDelta(bounds, dx, dy, pageRect(g.geometry));
  if (clamped.dx !== dx) guides.x = null;
  if (clamped.dy !== dy) guides.y = null;
  g.preview = g.originals.map((object) => translateObject(object, clamped.dx, clamped.dy));
  useSelectionOverlay.getState().setPreview(g.preview, { pageId: g.geometry.pageId, ...guides });
}

/** Snap the dragged edges of an unturned box, then keep them on the page. */
function settleEdges(
  g: Gesture,
  r: Rect,
  handle: Handle,
  snap: boolean,
): { rect: Rect; guides: { x: number | null; y: number | null } } {
  const { hx, hy } = HANDLE_DIRECTION[handle];
  const page = pageRect(g.geometry);
  const next = { ...r };
  const guides = { x: null as number | null, y: null as number | null };
  const targets = snap ? snapTargets(page, otherBounds(g)) : null;
  const threshold = snapThreshold(g);
  if (hx !== 0) {
    const key = hx > 0 ? "x1" : "x0";
    const snapped = targets ? snapValue(next[key], targets.xs, threshold) : null;
    if (snapped?.guide != null) {
      next[key] = snapped.value;
      guides.x = snapped.guide;
    }
    next[key] = Math.min(Math.max(next[key], page.x0), page.x1);
  }
  if (hy !== 0) {
    const key = hy > 0 ? "y1" : "y0";
    const snapped = targets ? snapValue(next[key], targets.ys, threshold) : null;
    if (snapped?.guide != null) {
      next[key] = snapped.value;
      guides.y = snapped.guide;
    }
    next[key] = Math.min(Math.max(next[key], page.y0), page.y1);
  }
  return { rect: next, guides };
}

function previewResize(g: Gesture, p: Point, event: PointerEvent) {
  const handle = g.handle;
  if (!handle) return;
  const keepAspect = event.shiftKey;
  const snap = !keepAspect && !(event.metaKey || event.ctrlKey);
  const single = g.originals.length === 1 ? g.originals[0] : null;
  if (single && isRectObject(single)) {
    const rotation = objectRotation(single);
    let rect = resizeRect(single.rect, rotation, handle, p, { keepAspect });
    let guides = { x: null as number | null, y: null as number | null };
    if (rotation % 360 === 0) ({ rect, guides } = settleEdges(g, rect, handle, snap));
    g.preview = [{ ...single, rect } as EditObject];
    useSelectionOverlay.getState().setPreview(g.preview, { pageId: g.geometry.pageId, ...guides });
    return;
  }
  const bounds = groupBounds(g.originals);
  if (!bounds) return;
  const resized = settleEdges(g, resizeRect(bounds, 0, handle, p, { keepAspect }), handle, snap);
  const w = bounds.x1 - bounds.x0;
  const h = bounds.y1 - bounds.y0;
  // A flat group (one straight line) keeps its flat axis.
  const sx = w > 1e-6 ? (resized.rect.x1 - resized.rect.x0) / w : 1;
  const sy = h > 1e-6 ? (resized.rect.y1 - resized.rect.y0) / h : 1;
  g.preview = g.originals.map((object) =>
    translateObject(
      scaleObject(object, { x: bounds.x0, y: bounds.y0 }, sx, sy),
      resized.rect.x0 - bounds.x0,
      resized.rect.y0 - bounds.y0,
    ),
  );
  useSelectionOverlay
    .getState()
    .setPreview(g.preview, { pageId: g.geometry.pageId, ...resized.guides });
}

function previewRotate(g: Gesture, p: Point, event: PointerEvent) {
  const object = g.originals[0];
  if (!object || !isRectObject(object)) return;
  const mode = objectCaps(object).rotate;
  const step = mode === "quarter" ? 90 : event.shiftKey ? ROTATE_SNAP_SHIFT : null;
  const rotation = rotationFromDrag(
    rectCenter(object.rect),
    g.startU,
    p,
    objectRotation(object),
    step,
  );
  g.preview = [{ ...object, rotation } as EditObject];
  useSelectionOverlay.getState().setPreview(g.preview);
}

function onMove(event: PointerEvent) {
  const g = gesture;
  if (!g || event.pointerId !== g.pointerId) return;
  if (!g.started) {
    const limit = g.pointerType === "touch" ? DRAG_START_PX.touch : DRAG_START_PX.mouse;
    const moved = Math.hypot(event.clientX - g.startClient.x, event.clientY - g.startClient.y);
    if (moved < limit) return;
    g.started = true;
    if (g.longPress) window.clearTimeout(g.longPress);
    // A touch that moves on empty page area is a scroll, which the browser owns.
    if (g.kind === "tap") {
      end();
      return;
    }
  }
  const p = toU(g, event.clientX, event.clientY);
  switch (g.kind) {
    case "move":
      previewMove(g, p, event);
      break;
    case "resize":
      previewResize(g, p, event);
      break;
    case "rotate":
      previewRotate(g, p, event);
      break;
    case "marquee":
      useSelectionOverlay
        .getState()
        .setMarquee({ pageId: g.geometry.pageId, rect: normalizeRect(g.startU, p) });
      break;
  }
}

function onUp(event: PointerEvent) {
  const g = gesture;
  if (!g || event.pointerId !== g.pointerId) return;
  const store = usePdfEditorStore.getState();
  if (!g.started) {
    if (g.kind === "move" && g.collapseTo) store.select([g.collapseTo]);
    if ((g.kind === "marquee" || g.kind === "tap") && !g.additive) store.select([]);
  } else if (g.kind === "marquee") {
    const p = toU(g, event.clientX, event.clientY);
    const picked = marqueeSelect(
      pageObjects(g.geometry.pageId),
      normalizeRect(g.startU, p),
      "intersect",
      (object) => objectCaps(object).selectable,
    ).map((object) => object.id);
    const keep = g.additive ? selectedOnPage(g.geometry.pageId).map((o) => o.id) : [];
    store.select([...new Set([...keep, ...picked])]);
  } else if (g.preview) {
    store.updateObjects(g.preview.map((object) => ({ id: object.id, patch: object })));
  }
  end();
}

function onCancel(event: PointerEvent) {
  if (gesture && event.pointerId === gesture.pointerId) end();
}

function isTextRun(target: Element): boolean {
  return target.closest(".textLayer span, .textLayer br") !== null;
}

function hitId(target: Element): string | null {
  return target.closest<HTMLElement | SVGElement>("[data-pe-hit]")?.dataset.peHit ?? null;
}

function baseGesture(
  kind: GestureKind,
  event: ReactPointerEvent<HTMLElement>,
  geometry: PageGeometry,
): Gesture {
  const page = event.currentTarget;
  return {
    kind,
    pointerId: event.pointerId,
    pointerType: event.pointerType,
    page,
    geometry,
    startClient: { x: event.clientX, y: event.clientY },
    startU: toU({ page, geometry }, event.clientX, event.clientY),
    started: false,
    originals: [],
    additive: event.shiftKey || event.metaKey || event.ctrlKey,
    preview: null,
  };
}

function armLongPress(g: Gesture) {
  if (g.pointerType !== "touch") return;
  g.longPress = window.setTimeout(() => {
    if (gesture !== g || g.started) return;
    const { startClient } = g;
    end();
    useSelectionOverlay.getState().openMenu({ clientX: startClient.x, clientY: startClient.y });
  }, LONG_PRESS_MS);
}

/** Pointer down anywhere on a page while the select tool is active. */
export function selectPagePointerDown(
  event: ReactPointerEvent<HTMLElement>,
  geometry: PageGeometry,
): void {
  const store = usePdfEditorStore.getState();
  if (store.tool !== "select" || gesture) return;
  const target = event.target as Element;
  if (event.button === 2) {
    // A right click on an object picks it first, so the menu acts on it.
    const id = hitId(target);
    if (id && !store.selection.includes(id)) store.select([id]);
    return;
  }
  if (event.button !== 0) return;
  useSelectionOverlay.getState().closeMenu();

  const handleEl = target.closest<HTMLElement>("[data-pe-handle]");
  if (handleEl) {
    const name = handleEl.dataset.peHandle;
    const g = baseGesture(name === "rotate" ? "rotate" : "resize", event, geometry);
    g.handle = name === "rotate" ? undefined : (name as Handle);
    g.originals = selectedOnPage(geometry.pageId);
    if (g.originals.length > 0) begin(g, event);
    return;
  }

  const id = hitId(target);
  if (id) {
    const g = baseGesture("move", event, geometry);
    const selection = store.selection;
    const onThisPage = selectedOnPage(geometry.pageId).map((o) => o.id);
    const wasSelected = selection.includes(id);
    if (g.additive) {
      if (wasSelected) {
        store.select(selection.filter((s) => s !== id));
        // Toggled off: nothing left to drag under the pointer.
        event.preventDefault();
        return;
      }
      // A selection never spans pages: group handles belong to one page.
      store.select([...onThisPage, id]);
    } else if (!wasSelected) {
      store.select([id]);
    } else if (selection.length > 1) {
      g.collapseTo = id;
    }
    g.originals = selectedOnPage(geometry.pageId).filter((o) => objectCaps(o).movable);
    begin(g, event);
    armLongPress(g);
    return;
  }

  if (isTextRun(target) && !event.altKey) {
    // The browser selects text; a plain click on text also drops the object selection.
    if (!event.shiftKey && store.selection.length > 0) store.select([]);
    return;
  }

  if (event.pointerType === "touch") {
    begin(baseGesture("tap", event, geometry), event);
    return;
  }
  const g = baseGesture("marquee", event, geometry);
  g.additive = event.shiftKey;
  begin(g, event);
}

/** Right click or long press: the editor's menu over objects, the browser's elsewhere. */
export function selectPageContextMenu(event: ReactMouseEvent<HTMLElement>): void {
  const store = usePdfEditorStore.getState();
  if (store.tool !== "select") return;
  const target = event.target as Element;
  const id = hitId(target);
  // A handle stands for the selection it belongs to.
  const onHandle = target.closest("[data-pe-handle]") !== null && store.selection.length > 0;
  if (!id && !onHandle) return;
  event.preventDefault();
  if (id && !store.selection.includes(id)) store.select([id]);
  if (gesture) end();
  useSelectionOverlay.getState().openMenu({ clientX: event.clientX, clientY: event.clientY });
}
