import { type Point, type Rect, rectToViewport } from "@snapotter/shared";
import { useRef } from "react";
import { useTranslation } from "@/contexts/i18n-context";
import {
  type CropHandle,
  MIN_CROP_PT,
  moveRect,
  resizeRect,
  visibleRect,
} from "@/lib/pdf-editor/crop";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { useCropDraft } from "./crop-store";
import { usePageGeometry } from "./page-geometry-context";

const HANDLES: ReadonlyArray<{ id: CropHandle; x: number; y: number; cursor: string }> = [
  { id: "nw", x: 0, y: 0, cursor: "nwse-resize" },
  { id: "n", x: 0.5, y: 0, cursor: "ns-resize" },
  { id: "ne", x: 1, y: 0, cursor: "nesw-resize" },
  { id: "e", x: 1, y: 0.5, cursor: "ew-resize" },
  { id: "se", x: 1, y: 1, cursor: "nwse-resize" },
  { id: "s", x: 0.5, y: 1, cursor: "ns-resize" },
  { id: "sw", x: 0, y: 1, cursor: "nesw-resize" },
  { id: "w", x: 0, y: 0.5, cursor: "ew-resize" },
];

const round2 = (v: number) => Math.round(v * 100) / 100;

type Gesture =
  | { kind: "move"; pointerId: number; origin: Point; start: Rect }
  | { kind: "resize"; pointerId: number; handle: CropHandle; start: Rect };

/**
 * The crop rectangle on a page: everything outside it dimmed, a handle on
 * each corner and edge, and the body draggable. The rectangle shown is the
 * unapplied draft for this page, else the crop the page already has. Edits
 * go to the draft; the properties panel applies it.
 */
export function CropOverlay() {
  const { t } = useTranslation();
  const geometry = usePageGeometry();
  const ref = usePdfEditorStore((s) => s.doc.pages.find((p) => p.id === geometry.pageId));
  const draft = useCropDraft((s) => (s.draft?.pageId === geometry.pageId ? s.draft.rect : null));
  const frameRef = useRef<HTMLDivElement>(null);
  const gestureRef = useRef<Gesture | null>(null);

  const full = rectToViewport(geometry.viewportToU, {
    x0: 0,
    y0: 0,
    x1: geometry.width,
    y1: geometry.height,
  });
  const uRect = draft ?? (ref?.cropBox ? visibleRect(ref.cropBox, fullDims(full)) : null);
  if (!uRect) return null;

  const px = rectToViewport(geometry.uToViewport, uRect);
  const bounds: Rect = { x0: 0, y0: 0, x1: geometry.width, y1: geometry.height };
  const minPx = MIN_CROP_PT * geometry.scale;

  const pointer = (event: React.PointerEvent): Point => {
    const box = frameRef.current?.getBoundingClientRect();
    return { x: event.clientX - (box?.left ?? 0), y: event.clientY - (box?.top ?? 0) };
  };
  const publish = (rect: Rect) => {
    const u = rectToViewport(geometry.viewportToU, rect);
    useCropDraft.getState().setDraft(geometry.pageId, {
      x0: round2(u.x0),
      y0: round2(u.y0),
      x1: round2(u.x1),
      y1: round2(u.y1),
    });
  };
  const begin = (event: React.PointerEvent, gesture: Gesture) => {
    event.stopPropagation();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    gestureRef.current = gesture;
  };
  const track = (event: React.PointerEvent) => {
    const gesture = gestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    const p = pointer(event);
    if (gesture.kind === "move") {
      publish(moveRect(gesture.start, p.x - gesture.origin.x, p.y - gesture.origin.y, bounds));
    } else {
      publish(resizeRect(gesture.start, gesture.handle, p, bounds, minPx, event.shiftKey));
    }
  };
  const end = (event: React.PointerEvent) => {
    if (gestureRef.current?.pointerId !== event.pointerId) return;
    gestureRef.current = null;
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  return (
    <div
      ref={frameRef}
      data-testid="pe-crop-overlay"
      className="pointer-events-none absolute inset-0 z-[5]"
    >
      {
        // biome-ignore lint/a11y/useSemanticElements: a fieldset cannot be a positioned, draggable box
        <div
          data-testid="pe-crop-rect"
          data-draft={draft ? "true" : "false"}
          role="group"
          aria-label={t.pdfEditor.crop.area}
          className="pointer-events-auto absolute cursor-move touch-none border border-white outline outline-1 outline-primary"
          style={{
            left: px.x0,
            top: px.y0,
            width: px.x1 - px.x0,
            height: px.y1 - px.y0,
            boxShadow: "0 0 0 9999px rgba(0, 0, 0, 0.5)",
          }}
          onPointerDown={(event) =>
            begin(event, {
              kind: "move",
              pointerId: event.pointerId,
              origin: pointer(event),
              start: px,
            })
          }
          onPointerMove={track}
          onPointerUp={end}
          onPointerCancel={end}
        >
          {HANDLES.map((handle) => (
            <button
              key={handle.id}
              type="button"
              tabIndex={-1}
              data-testid={`pe-crop-handle-${handle.id}`}
              aria-label={t.pdfEditor.crop.handles[handle.id]}
              className="pointer-events-auto absolute h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 touch-none rounded-sm border border-primary bg-white before:absolute before:-inset-3 before:content-['']"
              style={{
                left: `${handle.x * 100}%`,
                top: `${handle.y * 100}%`,
                cursor: handle.cursor,
              }}
              onPointerDown={(event) =>
                begin(event, {
                  kind: "resize",
                  pointerId: event.pointerId,
                  handle: handle.id,
                  start: px,
                })
              }
              onPointerMove={track}
              onPointerUp={end}
              onPointerCancel={end}
            />
          ))}
        </div>
      }
    </div>
  );
}

function fullDims(full: Rect) {
  return { width: full.x1 - full.x0, height: full.y1 - full.y0 };
}
