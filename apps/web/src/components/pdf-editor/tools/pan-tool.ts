import { registerToolHandler } from "./tool-handlers";

// One drag at a time is enough for a hand tool; a second pointer is a pinch,
// which the viewport handles itself.
let last: { pointerId: number; x: number; y: number } | null = null;

registerToolHandler("pan", {
  cursor: "grab",
  onPointerDown: ({ event }) => {
    last = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
  },
  onPointerMove: ({ event, viewport }) => {
    if (!last || last.pointerId !== event.pointerId) return;
    viewport.scrollBy(last.x - event.clientX, last.y - event.clientY);
    last = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
  },
  onPointerUp: () => {
    last = null;
  },
  onPointerCancel: () => {
    last = null;
  },
});
