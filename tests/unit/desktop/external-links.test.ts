// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The desktop shell injects this script into its window. A target=_blank
// click never reaches the shell's new-window handler on macOS or Linux, so
// the script turns the link into a same-window navigation, which the shell's
// navigation policy then opens in the system browser (or refuses).
const source = readFileSync(
  resolve(import.meta.dirname, "../../../apps/desktop/src-tauri/src/external_links.js"),
  "utf8",
);

type FakeWindow = {
  location: { assign: ReturnType<typeof vi.fn>; origin: string };
  open: ReturnType<typeof vi.fn>;
};

function install(): FakeWindow {
  const win: FakeWindow = {
    location: { assign: vi.fn(), origin: "http://127.0.0.1:1349" },
    open: vi.fn(() => "opened"),
  };
  new Function("window", "document", source)(win, document);
  return win;
}

function link(href: string, attrs: Record<string, string> = { target: "_blank" }) {
  const a = document.createElement("a");
  a.href = href;
  for (const [k, v] of Object.entries(attrs)) a.setAttribute(k, v);
  a.textContent = "link";
  document.body.append(a);
  return a;
}

function click(el: Element, init: MouseEventInit = {}, type = "click") {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, ...init });
  el.dispatchEvent(event);
  return event;
}

describe("desktop external link routing", () => {
  // Installed once, as in the window: each install adds a document listener.
  const win = install();

  beforeEach(() => {
    document.body.replaceChildren();
    win.location.assign.mockClear();
  });

  it("turns a target=_blank web link into a same-window navigation", () => {
    const a = link("https://github.com/sponsors/snapotter-hq", {
      target: "_blank",
      rel: "noopener noreferrer",
    });
    const event = click(a);
    expect(event.defaultPrevented).toBe(true);
    expect(win.location.assign).toHaveBeenCalledWith("https://github.com/sponsors/snapotter-hq");
  });

  it("follows a click on an element inside the link", () => {
    const a = link("http://docs.snapotter.com/");
    const icon = document.createElement("span");
    a.append(icon);
    click(icon);
    expect(win.location.assign).toHaveBeenCalledWith("http://docs.snapotter.com/");
  });

  it("leaves same-window, download and non-web links to the webview", () => {
    for (const a of [
      link("https://example.com/", {}),
      link("https://example.com/", { target: "_self" }),
      link("https://example.com/f.zip", { target: "_blank", download: "" }),
      link("mailto:contact@snapotter.com"),
      link("javascript:alert(1)"),
      link("file:///etc/passwd"),
    ]) {
      expect(click(a).defaultPrevented).toBe(false);
    }
    expect(win.location.assign).not.toHaveBeenCalled();
  });

  it("respects a page handler that already cancelled the click", () => {
    const a = link("https://example.com/");
    a.addEventListener("click", (e) => e.preventDefault());
    click(a);
    expect(win.location.assign).not.toHaveBeenCalled();
  });

  it("routes window.open for web URLs and passes anything else through", () => {
    const open = win.open as unknown as (...a: unknown[]) => unknown;
    expect(open("https://docs.snapotter.com/", "_blank", "noopener")).toBeNull();
    expect(win.location.assign).toHaveBeenCalledWith("https://docs.snapotter.com/");
    win.location.assign.mockClear();
    expect(open("blob:http://127.0.0.1:1349/2f1c")).toBe("opened");
    expect(open("https://example.com/", "_self")).toBe("opened");
    expect(open()).toBe("opened");
    expect(win.location.assign).not.toHaveBeenCalled();
  });

  it("sends Cmd-, Ctrl- and middle-clicks on other sites' web links to the policy", () => {
    const plain = { target: "" };
    const cases: [MouseEventInit, string][] = [
      [{ metaKey: true }, "click"],
      [{ ctrlKey: true }, "click"],
      [{ button: 1 }, "auxclick"],
    ];
    for (const [init, type] of cases) {
      win.location.assign.mockClear();
      const a = link("https://docs.snapotter.com/guide", plain);
      expect(click(a, init, type).defaultPrevented).toBe(true);
      expect(win.location.assign).toHaveBeenCalledWith("https://docs.snapotter.com/guide");
    }
  });

  it("loads Cmd-, Ctrl- and middle-clicked links to the app's own pages in the window", () => {
    const plain = { target: "" };
    const cases: [MouseEventInit, string][] = [
      [{ metaKey: true }, "click"],
      [{ ctrlKey: true }, "click"],
      [{ button: 1 }, "auxclick"],
    ];
    for (const [init, type] of cases) {
      win.location.assign.mockClear();
      const a = link("http://127.0.0.1:1349/image/compress", plain);
      expect(click(a, init, type).defaultPrevented).toBe(true);
      expect(win.location.assign).toHaveBeenCalledWith("http://127.0.0.1:1349/image/compress");
    }
  });

  it("leaves modified and middle-clicks on non-web and download links alone", () => {
    const plain = { target: "" };
    for (const [init, type] of [
      [{ metaKey: true }, "click"],
      [{ ctrlKey: true }, "click"],
      [{ button: 1 }, "auxclick"],
    ] as [MouseEventInit, string][]) {
      for (const a of [
        link("mailto:contact@snapotter.com", plain),
        link("file:///etc/passwd", plain),
        link("http://127.0.0.1:1349/api/v1/files/a.png", { download: "" }),
      ]) {
        expect(click(a, init, type).defaultPrevented).toBe(false);
      }
    }
    // A right-click (auxclick button 2) is never a navigation.
    expect(
      click(link("https://example.com/", plain), { button: 2 }, "auxclick").defaultPrevented,
    ).toBe(false);
    expect(win.location.assign).not.toHaveBeenCalled();
  });
});
