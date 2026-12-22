import { useEffect } from "react";
import { shouldIgnoreShortcut } from "@/lib/pdf-editor/keyboard";
import { useMeasureUi } from "./measure-store";
import { cancelInkStroke } from "./tools/ink-tool";
import { measureDrawer } from "./tools/measure-tool";
import { shapeDrawer } from "./tools/shape-tool";

/**
 * Keys for a figure being drawn: Enter finishes, Backspace drops the last
 * point, Escape cancels. They run before the selection shortcuts (capture
 * phase) so Backspace does not delete the selected object and Escape does not
 * deselect it while a figure is half drawn.
 */
export function runDrawShortcut(event: KeyboardEvent): boolean {
  if (event.ctrlKey || event.metaKey || event.altKey) return false;
  const drawers = [shapeDrawer, measureDrawer];
  switch (event.key) {
    case "Enter":
      return drawers.some((d) => d.finish());
    case "Backspace":
      return drawers.some((d) => d.removeLast());
    case "Escape": {
      if (useMeasureUi.getState().calibrating) {
        useMeasureUi.getState().cancelCalibration();
        return true;
      }
      const cancelled = drawers.map((d) => d.cancel());
      return cancelInkStroke() || cancelled.some(Boolean);
    }
    default:
      return false;
  }
}

export function useDrawShortcuts(): void {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (shouldIgnoreShortcut(event)) return;
      if (runDrawShortcut(event)) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
}
