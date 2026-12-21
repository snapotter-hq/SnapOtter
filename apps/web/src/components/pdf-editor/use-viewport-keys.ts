import { useEffect, useRef } from "react";
import { shouldIgnoreShortcut } from "@/lib/pdf-editor/keyboard";
import type { FitMode } from "@/lib/pdf-editor/viewport-math";

export type ViewportKeyCommand =
  | { kind: "page"; to: "next" | "previous" | "first" | "last" }
  | { kind: "zoom"; direction: 1 | -1 }
  | { kind: "fit"; mode: FitMode }
  | { kind: "actual" };

/**
 * The viewport's keys. Ctrl/Cmd+1 and +2 switch browser tabs, so actual size
 * and fit width sit on Ctrl/Cmd+Alt+1 and +2, matched by physical key because
 * Alt changes the produced character on macOS.
 */
export function viewportKeyCommand(event: KeyboardEvent): ViewportKeyCommand | null {
  const mod = event.ctrlKey || event.metaKey;
  if (event.altKey) {
    if (!mod) return null;
    if (event.code === "Digit1") return { kind: "actual" };
    if (event.code === "Digit2") return { kind: "fit", mode: "width" };
    return null;
  }
  switch (event.key) {
    case "PageDown":
      return { kind: "page", to: "next" };
    case "PageUp":
      return { kind: "page", to: "previous" };
    case "Home":
      return { kind: "page", to: "first" };
    case "End":
      return { kind: "page", to: "last" };
    case "+":
    case "=":
      return { kind: "zoom", direction: 1 };
    case "-":
    case "_":
      return { kind: "zoom", direction: -1 };
    case "0":
      return { kind: "fit", mode: "page" };
    default:
      return null;
  }
}

/** Run viewport key commands from window keydown, outside fields and modals. */
export function useViewportKeys(run: (command: ViewportKeyCommand) => void): void {
  const runRef = useRef(run);
  runRef.current = run;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (shouldIgnoreShortcut(event)) return;
      const command = viewportKeyCommand(event);
      if (!command) return;
      event.preventDefault();
      runRef.current(command);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}
