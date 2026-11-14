// The diagnostics overlay's state machine. No imports, so tests/unit/desktop
// can load it without React or Vite.

/**
 * The Diagnostics menu item puts `#diagnostics` on the page, over whatever
 * the shell state shows. A state change (Repair, Retry, a runtime that dies)
 * dismisses it so the new state's card shows. `dismissed` holds until the
 * hash is gone, so the overlay can't reopen over the new state before the
 * hashchange arrives.
 */
export type Overlay = { kind: "closed" } | { kind: "open"; phase: string } | { kind: "dismissed" };

export const CLOSED: Overlay = { kind: "closed" };

/** `phase` is null until the first shell state arrives. */
export function nextOverlay(prev: Overlay, view: string, phase: string | null): Overlay {
  if (view !== "diagnostics") return CLOSED;
  if (phase === null || prev.kind === "dismissed") return prev;
  if (prev.kind === "closed") return { kind: "open", phase };
  return prev.phase === phase ? prev : { kind: "dismissed" };
}
