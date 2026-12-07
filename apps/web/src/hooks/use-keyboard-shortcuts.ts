import { useCallback, useEffect } from "react";
import { useNavigate } from "react-router";
import { isApplePlatform } from "@/lib/platform";
import { routeOf } from "@/lib/tool-route";
import { useCommandPaletteStore } from "@/stores/command-palette-store";
import { useTheme } from "./use-theme";

interface ShortcutDef {
  /** Keys: "mod" = Cmd on Mac, Ctrl on others. Plus key names separated by "+" */
  keys: string;
  description: string;
  /** Returns false when it had nothing to do, so the key carries on to the page. */
  action: () => unknown;
}

/**
 * Check if a keyboard event matches a shortcut definition.
 */
function matchesShortcut(e: KeyboardEvent, keys: string): boolean {
  const parts = keys
    .toLowerCase()
    .split("+")
    .map((s) => s.trim());
  const mac = isApplePlatform();

  const needsMod = parts.includes("mod");
  const needsShift = parts.includes("shift");
  const needsAlt = parts.includes("alt");

  // The actual key is the last non-modifier part
  const key = parts.filter((p) => !["mod", "shift", "alt"].includes(p))[0];
  if (!key) return false;

  const modPressed = mac ? e.metaKey : e.ctrlKey;

  if (needsMod && !modPressed) return false;
  if (!needsMod && modPressed) return false;
  if (needsShift && !e.shiftKey) return false;
  if (!needsShift && e.shiftKey) return false;
  if (needsAlt && !e.altKey) return false;
  if (!needsAlt && e.altKey) return false;

  return e.key.toLowerCase() === key;
}

/**
 * Hook that registers global keyboard shortcuts.
 * Call once in the root App component.
 */
export function useKeyboardShortcuts() {
  const navigate = useNavigate();
  const { toggleTheme } = useTheme();

  const focusSearchBar = useCallback(() => {
    // The palette is already the search surface; Cmd+K should not pull focus
    // back to a box behind its overlay.
    if (useCommandPaletteStore.getState().open) return;
    const searchInput = document.querySelector<HTMLInputElement>("[data-search-input]");
    if (searchInput) {
      searchInput.focus();
      searchInput.select();
      return;
    }
    // No inline search box on this page: open the palette over it instead of
    // navigating to the home page and losing the work in progress (#5442).
    useCommandPaletteStore.getState().openPalette();
  }, []);

  const triggerProcess = useCallback(() => {
    // Try submitting a form inside the settings panel first
    const form = document.querySelector<HTMLFormElement>(".settings-container form");
    if (form) {
      form.requestSubmit();
      return;
    }
    // Fall back to clicking a submit-like button inside the settings panel
    const btn = document.querySelector<HTMLButtonElement>(
      '.settings-container button[data-testid$="-submit"]',
    );
    if (btn && !btn.disabled) {
      btn.click();
    }
  }, []);

  const triggerDownload = useCallback(() => {
    const el = document.querySelector<HTMLElement>("[data-download-button]");
    if (!el) return false;
    el.click();
    return true;
  }, []);

  useEffect(() => {
    const shortcuts: ShortcutDef[] = [
      { keys: "mod+k", description: "Focus search bar", action: focusSearchBar },
      { keys: "mod+/", description: "Go to tools", action: () => navigate("/") },
      { keys: "mod+shift+d", description: "Toggle theme", action: toggleTheme },
      { keys: "mod+enter", description: "Process file", action: triggerProcess },
      { keys: "mod+s", description: "Download result", action: triggerDownload },
      { keys: "mod+alt+1", description: "Go to Resize", action: () => navigate(routeOf("resize")) },
      { keys: "mod+alt+2", description: "Go to Crop", action: () => navigate(routeOf("crop")) },
      {
        keys: "mod+alt+3",
        description: "Go to Compress",
        action: () => navigate(routeOf("compress")),
      },
      {
        keys: "mod+alt+4",
        description: "Go to Convert",
        action: () => navigate(routeOf("convert")),
      },
      {
        keys: "mod+alt+5",
        description: "Go to Remove Background",
        action: () => navigate(routeOf("remove-background")),
      },
      {
        keys: "mod+alt+6",
        description: "Go to Watermark Text",
        action: () => navigate(routeOf("watermark-text")),
      },
      {
        keys: "mod+alt+7",
        description: "Go to Strip Metadata",
        action: () => navigate(routeOf("strip-metadata")),
      },
      {
        keys: "mod+alt+8",
        description: "Go to Image Info",
        action: () => navigate(routeOf("info")),
      },
    ];

    // Shortcuts that should work even when focused on an input/textarea
    const inputSafeKeys = new Set(["mod+k", "mod+s", "mod+enter"]);

    function handler(e: KeyboardEvent) {
      // Don't intercept when typing in inputs/textareas (except input-safe shortcuts)
      const tag = (e.target as HTMLElement)?.tagName;
      const isInput = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";

      for (const shortcut of shortcuts) {
        if (matchesShortcut(e, shortcut.keys)) {
          if (isInput && !inputSafeKeys.has(shortcut.keys)) continue;
          e.preventDefault();
          // Nothing to download: let a page's own binding have the key (the
          // editor saves its state on Ctrl+S).
          if (shortcut.action() === false) return;
          e.stopPropagation();
          return;
        }
      }
    }

    window.addEventListener("keydown", handler, { capture: true });
    return () => window.removeEventListener("keydown", handler, { capture: true });
  }, [navigate, toggleTheme, focusSearchBar, triggerProcess, triggerDownload]);
}

/**
 * Returns a human-readable label for a keyboard shortcut. `mac` picks the
 * Apple glyphs; it defaults to this module's own handler's rule, so a hint for
 * a key some other handler listens for (the editor's react-hotkeys-hook
 * bindings) passes that handler's rule instead.
 */
export function formatShortcut(keys: string, mac: boolean = isApplePlatform()): string {
  return keys
    .split("+")
    .map((k) => {
      const lk = k.trim().toLowerCase();
      if (lk === "mod") return mac ? "\u2318" : "Ctrl";
      if (lk === "shift") return mac ? "\u21E7" : "Shift";
      if (lk === "alt") return mac ? "\u2325" : "Alt";
      if (lk === "enter") return mac ? "↩" : "Enter";
      if (lk === "/") return "/";
      return k.trim().toUpperCase();
    })
    .join(mac ? "" : "+");
}
