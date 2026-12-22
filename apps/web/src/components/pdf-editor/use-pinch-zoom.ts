import { type RefObject, useEffect, useRef } from "react";
import { wheelZoomFactor } from "@/lib/pdf-editor/viewport-math";

export interface PinchZoomHandlers {
  /** Current zoom, read when a gesture starts. */
  getZoom: () => number;
  /**
   * A gesture started at viewport point (x, y): capture whatever must stay
   * under the fingers (the viewport stores a document anchor).
   */
  onStart: (x: number, y: number) => void;
  /** Zoom to `zoom` with the start point now under viewport point (x, y). */
  onZoom: (zoom: number, x: number, y: number) => void;
  /** One discrete ctrl/cmd+wheel step about viewport point (x, y). */
  onWheelZoom: (factor: number, x: number, y: number) => void;
}

/**
 * Pinch zoom on `ref`: two-finger touch, plus ctrl/cmd+wheel (Chromium also
 * reports trackpad pinches that way).
 *
 * Touch events rather than pointer events: a browser that starts panning
 * cancels the pointers mid-gesture, while a non-passive touchmove can claim
 * it. The pdf.js viewer pinches the same way. Updates are batched per frame.
 */
export function usePinchZoom(ref: RefObject<HTMLElement | null>, handlers: PinchZoomHandlers) {
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const local = (clientX: number, clientY: number) => {
      const rect = el.getBoundingClientRect();
      return { x: clientX - rect.left, y: clientY - rect.top };
    };

    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const p = local(event.clientX, event.clientY);
      handlersRef.current.onWheelZoom(wheelZoomFactor(event.deltaY, event.deltaMode), p.x, p.y);
    };

    let pinch: { distance: number; zoom: number } | null = null;
    let latest: { zoom: number; x: number; y: number } | null = null;
    let frame = 0;
    const midpoint = (touches: TouchList) =>
      local(
        (touches[0].clientX + touches[1].clientX) / 2,
        (touches[0].clientY + touches[1].clientY) / 2,
      );
    const spread = (touches: TouchList) =>
      Math.hypot(touches[0].clientX - touches[1].clientX, touches[0].clientY - touches[1].clientY);
    const flush = () => {
      frame = 0;
      if (pinch && latest) handlersRef.current.onZoom(latest.zoom, latest.x, latest.y);
    };
    const onStart = (event: TouchEvent) => {
      if (event.touches.length !== 2) return;
      const mid = midpoint(event.touches);
      handlersRef.current.onStart(mid.x, mid.y);
      pinch = { distance: Math.max(1, spread(event.touches)), zoom: handlersRef.current.getZoom() };
    };
    const onMove = (event: TouchEvent) => {
      if (!pinch || event.touches.length !== 2) return;
      event.preventDefault();
      const mid = midpoint(event.touches);
      latest = { zoom: (pinch.zoom * spread(event.touches)) / pinch.distance, x: mid.x, y: mid.y };
      if (!frame) frame = requestAnimationFrame(flush);
    };
    const onEnd = (event: TouchEvent) => {
      if (event.touches.length < 2) {
        pinch = null;
        latest = null;
      }
    };

    el.addEventListener("wheel", onWheel, { passive: false });
    el.addEventListener("touchstart", onStart, { passive: true });
    el.addEventListener("touchmove", onMove, { passive: false });
    el.addEventListener("touchend", onEnd);
    el.addEventListener("touchcancel", onEnd);
    return () => {
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("touchstart", onStart);
      el.removeEventListener("touchmove", onMove);
      el.removeEventListener("touchend", onEnd);
      el.removeEventListener("touchcancel", onEnd);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [ref]);
}
