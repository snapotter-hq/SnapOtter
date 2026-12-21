import { useEffect } from "react";
import { ownsNavigationKeys, shouldIgnoreShortcut } from "@/lib/pdf-editor/keyboard";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import {
  copySelection,
  cutSelection,
  deleteSelection,
  duplicateSelection,
  nudgeSelection,
  pasteClipboard,
  selectAllOnPage,
} from "./selection-actions";
import { useSelectionOverlay } from "./selection-overlay-store";
import { cancelSelectGesture } from "./tools/select-tool";

const NUDGE = 1;
const NUDGE_SHIFT = 10;

const ARROWS: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

function hasTextSelection(): boolean {
  const selection = window.getSelection();
  return selection !== null && !selection.isCollapsed && selection.toString().length > 0;
}

/**
 * Runs one selection shortcut for a keydown. Returns whether it acted (the
 * caller then prevents the browser default).
 */
export function runSelectionShortcut(event: KeyboardEvent): boolean {
  if (event.altKey) return false;
  const state = usePdfEditorStore.getState();
  const mod = event.ctrlKey || event.metaKey;
  const hasSelection = state.selection.length > 0;

  if (event.key === "Escape") {
    if (cancelSelectGesture()) return true;
    if (useSelectionOverlay.getState().menu) {
      useSelectionOverlay.getState().closeMenu();
      return true;
    }
    if (!hasSelection) return false;
    state.select([]);
    return true;
  }
  if (!mod) {
    if (ownsNavigationKeys(event.target)) return false;
    if (event.key === "Delete" || event.key === "Backspace") return deleteSelection();
    const arrow = ARROWS[event.key];
    if (arrow && hasSelection) {
      const step = event.shiftKey ? NUDGE_SHIFT : NUDGE;
      return nudgeSelection(arrow[0] * step, arrow[1] * step);
    }
    return false;
  }
  switch (event.key.toLowerCase()) {
    // Text selected in the text layer copies as text, through the browser.
    case "c":
      return !hasTextSelection() && copySelection();
    case "x":
      return !hasTextSelection() && cutSelection();
    case "v":
      return pasteClipboard();
    case "d":
      return duplicateSelection();
    case "a":
      return (
        state.tool === "select" &&
        selectAllOnPage() &&
        usePdfEditorStore.getState().selection.length > 0
      );
    default:
      return false;
  }
}

/** Editing keys for selected objects, from window keydown outside fields and dialogs. */
export function useSelectionShortcuts(): void {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (shouldIgnoreShortcut(event)) return;
      if (runSelectionShortcut(event)) event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}
