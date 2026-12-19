// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ariaKeyShortcuts,
  DOWNLOAD_SHORTCUT,
  OPEN_HELP_EVENT,
  PROCESS_SHORTCUT,
  useKeyboardShortcuts,
} from "@/hooks/use-keyboard-shortcuts";

vi.mock("@/hooks/use-theme", () => ({ useTheme: () => ({ toggleTheme: vi.fn() }) }));

/**
 * The shortcuts lived only in the Help dialog, and that dialog opened only
 * from the top-bar icon (#5449). "?" now asks for it from anywhere a typed
 * "?" is not text.
 */
function Harness() {
  useKeyboardShortcuts();
  return (
    <>
      <button type="button">elsewhere</button>
      <input aria-label="field" />
      <textarea aria-label="notes" />
      <div data-testid="editable" contentEditable suppressContentEditableWarning>
        text
      </div>
    </>
  );
}

function renderHarness() {
  render(
    <MemoryRouter>
      <Harness />
    </MemoryRouter>,
  );
}

/** Listens the way the layout that owns the Help dialog does. */
function helpOwner(): { opened: () => number; stop: () => void } {
  let count = 0;
  const listener = (e: Event) => {
    e.preventDefault();
    count += 1;
  };
  window.addEventListener(OPEN_HELP_EVENT, listener);
  return {
    opened: () => count,
    stop: () => window.removeEventListener(OPEN_HELP_EVENT, listener),
  };
}

function press(target: Element, init: KeyboardEventInit): KeyboardEvent {
  const e = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(e);
  return e;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('the "?" shortcut', () => {
  it("opens the Help dialog and keeps the key from the page", () => {
    renderHarness();
    const owner = helpOwner();
    try {
      const e = press(screen.getByRole("button", { name: "elsewhere" }), {
        key: "?",
        shiftKey: true,
      });
      expect(owner.opened()).toBe(1);
      expect(e.defaultPrevented).toBe(true);
    } finally {
      owner.stop();
    }
  });

  it.each([
    ["field", () => screen.getByLabelText("field")],
    ["textarea", () => screen.getByLabelText("notes")],
    ["editable content", () => screen.getByTestId("editable")],
  ])("types a question mark in a %s", (_where, target) => {
    renderHarness();
    const owner = helpOwner();
    try {
      const e = press(target(), { key: "?", shiftKey: true });
      expect(owner.opened()).toBe(0);
      expect(e.defaultPrevented).toBe(false);
    } finally {
      owner.stop();
    }
  });

  it("does nothing with a modifier held", () => {
    renderHarness();
    const owner = helpOwner();
    try {
      const target = screen.getByRole("button", { name: "elsewhere" });
      press(target, { key: "?", ctrlKey: true });
      press(target, { key: "?", metaKey: true });
      press(target, { key: "?", altKey: true });
      expect(owner.opened()).toBe(0);
    } finally {
      owner.stop();
    }
  });

  it("lets the key through on a page with no Help dialog", () => {
    renderHarness();
    const e = press(screen.getByRole("button", { name: "elsewhere" }), {
      key: "?",
      shiftKey: true,
    });
    expect(e.defaultPrevented).toBe(false);
  });

  it("does not fire while an IME composes text", () => {
    renderHarness();
    const owner = helpOwner();
    try {
      press(screen.getByRole("button", { name: "elsewhere" }), { key: "?", isComposing: true });
      expect(owner.opened()).toBe(0);
    } finally {
      owner.stop();
    }
  });

  it("lets the key through when a listener does not claim it", () => {
    renderHarness();
    const ignored = vi.fn();
    window.addEventListener(OPEN_HELP_EVENT, ignored);
    try {
      const e = press(screen.getByRole("button", { name: "elsewhere" }), { key: "?" });
      expect(ignored).toHaveBeenCalledTimes(1);
      expect(e.defaultPrevented).toBe(false);
    } finally {
      window.removeEventListener(OPEN_HELP_EVENT, ignored);
    }
  });
});

describe("ariaKeyShortcuts", () => {
  it("names Control off Apple platforms", () => {
    expect(ariaKeyShortcuts(DOWNLOAD_SHORTCUT, false)).toBe("Control+S");
    expect(ariaKeyShortcuts(PROCESS_SHORTCUT, false)).toBe("Control+Enter");
  });

  it("names Meta on Apple platforms", () => {
    expect(ariaKeyShortcuts(DOWNLOAD_SHORTCUT, true)).toBe("Meta+S");
    expect(ariaKeyShortcuts(PROCESS_SHORTCUT, true)).toBe("Meta+Enter");
  });

  it("keeps Shift and Alt", () => {
    expect(ariaKeyShortcuts("mod+shift+d", false)).toBe("Control+Shift+D");
    expect(ariaKeyShortcuts("mod+alt+1", true)).toBe("Meta+Alt+1");
  });
});
