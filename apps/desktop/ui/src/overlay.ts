// The diagnostics overlay's state machine. No imports, so tests/unit/desktop
// can load it without React or Vite.

/**
 * Counts phase changes as the shell's events arrive. React can batch several
 * events into one render (failed, checking, failed), so comparing the phase
 * at render time would miss a change; the count can't.
 */
export type Phases = { phase: string | null; changes: number };

export const NO_PHASE: Phases = { phase: null, changes: 0 };

export function notePhase(prev: Phases, phase: string): Phases {
  return prev.phase === phase ? prev : { phase, changes: prev.changes + 1 };
}

/**
 * The Diagnostics menu item puts `#diagnostics` on the page, over whatever
 * the shell state shows. A phase change after it opened (Repair, Retry, a
 * runtime that dies) dismisses it so the new state's card shows. Progress
 * within a phase doesn't. `dismissed` holds until the hash is gone, so the
 * overlay can't reopen over the new state before the hashchange arrives.
 */
export type Overlay =
  | { kind: "closed" }
  | { kind: "open"; changes: number }
  | { kind: "dismissed" };

export const CLOSED: Overlay = { kind: "closed" };

/** `changes` is null until the first shell state arrives. */
export function nextOverlay(prev: Overlay, view: string, changes: number | null): Overlay {
  if (view !== "diagnostics") return CLOSED;
  if (changes === null || prev.kind === "dismissed") return prev;
  if (prev.kind === "closed") return { kind: "open", changes };
  return prev.changes === changes ? prev : { kind: "dismissed" };
}

/**
 * Takes the view off the URL without adding a history entry. Setting
 * `location.hash` would push one, and Back from the app would then land on
 * the Diagnostics view. replaceState fires no hashchange, so this sends one.
 */
export function clearView(win: Window): void {
  if (!win.location.hash) return;
  win.history.replaceState(win.history.state, "", win.location.pathname + win.location.search);
  win.dispatchEvent(new Event("hashchange"));
}
