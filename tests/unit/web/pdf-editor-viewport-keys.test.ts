// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { viewportKeyCommand } from "../../../apps/web/src/components/pdf-editor/use-viewport-keys.js";
import { shouldIgnoreShortcut } from "../../../apps/web/src/lib/pdf-editor/keyboard.js";

function key(init: KeyboardEventInit & { key: string }) {
  return new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
}

describe("viewportKeyCommand", () => {
  it("maps page navigation keys", () => {
    expect(viewportKeyCommand(key({ key: "PageDown" }))).toEqual({ kind: "page", to: "next" });
    expect(viewportKeyCommand(key({ key: "PageUp" }))).toEqual({ kind: "page", to: "previous" });
    expect(viewportKeyCommand(key({ key: "Home" }))).toEqual({ kind: "page", to: "first" });
    expect(viewportKeyCommand(key({ key: "End" }))).toEqual({ kind: "page", to: "last" });
  });

  it("zooms with + and -, bare or with ctrl/cmd, and fits the page with 0", () => {
    expect(viewportKeyCommand(key({ key: "+" }))).toEqual({ kind: "zoom", direction: 1 });
    expect(viewportKeyCommand(key({ key: "=", ctrlKey: true }))).toEqual({
      kind: "zoom",
      direction: 1,
    });
    expect(viewportKeyCommand(key({ key: "-", metaKey: true }))).toEqual({
      kind: "zoom",
      direction: -1,
    });
    expect(viewportKeyCommand(key({ key: "0", ctrlKey: true }))).toEqual({
      kind: "fit",
      mode: "page",
    });
  });

  it("uses ctrl/cmd+alt+1 and +2, never ctrl/cmd+1 and +2 (browser tab switching)", () => {
    // Alt changes the produced character on macOS, so the physical key decides.
    expect(
      viewportKeyCommand(key({ key: "¡", code: "Digit1", metaKey: true, altKey: true })),
    ).toEqual({
      kind: "actual",
    });
    expect(
      viewportKeyCommand(key({ key: "2", code: "Digit2", ctrlKey: true, altKey: true })),
    ).toEqual({
      kind: "fit",
      mode: "width",
    });
    expect(viewportKeyCommand(key({ key: "1", code: "Digit1", ctrlKey: true }))).toBeNull();
    expect(viewportKeyCommand(key({ key: "2", code: "Digit2", metaKey: true }))).toBeNull();
  });

  it("ignores alt with other keys", () => {
    expect(viewportKeyCommand(key({ key: "PageDown", altKey: true }))).toBeNull();
    expect(viewportKeyCommand(key({ key: "+", altKey: true }))).toBeNull();
  });
});

describe("shouldIgnoreShortcut", () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  function dispatchFrom(el: HTMLElement, init: KeyboardEventInit & { key: string }) {
    let seen: KeyboardEvent | null = null;
    const listener = (event: Event) => {
      seen = event as KeyboardEvent;
    };
    window.addEventListener("keydown", listener);
    el.dispatchEvent(key(init));
    window.removeEventListener("keydown", listener);
    if (!seen) throw new Error("no event");
    return seen;
  }

  it("ignores keys typed into inputs and contenteditable", () => {
    const input = document.createElement("input");
    const editable = document.createElement("div");
    editable.setAttribute("contenteditable", "true");
    document.body.append(input, editable);
    expect(shouldIgnoreShortcut(dispatchFrom(input, { key: "0" }))).toBe(true);
    // jsdom has no isContentEditable; the attribute check still has to hold.
    expect(shouldIgnoreShortcut(dispatchFrom(editable, { key: "0" }))).toBe(true);
  });

  it("ignores keys from inside an aria-modal element, and while one is open", () => {
    const dialog = document.createElement("div");
    dialog.setAttribute("aria-modal", "true");
    const button = document.createElement("button");
    dialog.append(button);
    document.body.append(dialog);
    expect(shouldIgnoreShortcut(dispatchFrom(button, { key: "PageDown" }))).toBe(true);
    expect(shouldIgnoreShortcut(dispatchFrom(document.body, { key: "PageDown" }))).toBe(true);
    dialog.hidden = true;
    expect(shouldIgnoreShortcut(dispatchFrom(document.body, { key: "PageDown" }))).toBe(false);
  });

  it("lets plain keys on the page through", () => {
    const div = document.createElement("div");
    document.body.append(div);
    expect(shouldIgnoreShortcut(dispatchFrom(div, { key: "PageDown" }))).toBe(false);
  });
});
