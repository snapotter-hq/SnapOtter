// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, cleanup, render } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/image-preview", () => ({
  needsServerPreview: vi.fn(() => false),
  fetchDecodedPreview: vi.fn(() => Promise.resolve(null)),
}));

vi.mock("@/lib/report-render-error", () => ({ reportRenderError: vi.fn() }));

vi.mock("@/lib/analytics", async () => {
  const { analyticsModuleMock } = await import("../../helpers/mock-analytics.js");
  return analyticsModuleMock();
});

import { ErrorBoundary } from "@/components/common/error-boundary";
import { NavigationGuard } from "@/components/common/navigation-guard";
import { useEditorStore } from "@/stores/editor-store";
import { useFileStore } from "@/stores/file-store";
import { stubNavigationGlobals } from "../../helpers/jsdom-globals.js";

const shell = (file: string) =>
  readFileSync(resolve(__dirname, "../../../apps/desktop/src-tauri/src", file), "utf8");

// The scripts the desktop shell runs: one from the moment the page loads, and
// the question it asks before an idle stop. The question leans on how
// NavigationGuard answers beforeunload, so it is tested against the real
// guard: a change on either side that breaks the pair fails here.
const workMark = shell("js/work-mark.js");
const question = /pub const UNSAVED_WORK: &str = r#"(.*)"#;/.exec(shell("webview.rs"))?.[1] ?? "";

const TOOL = "/image/compress-image";
const { pushState, replaceState } = window.history;
const added: Parameters<typeof window.removeEventListener>[] = [];

/** A fresh document at `path`, with `body` as the app's content. */
function loadPage(path: string, body = "<main><button>Go</button></main>"): void {
  window.history.replaceState(null, "", path);
  document.body.innerHTML = `<div id="root"><nav><a href="/">Home</a></nav>${body}</div>`;
  const listen = window.addEventListener.bind(window);
  const spy = vi.spyOn(window, "addEventListener").mockImplementation(((
    ...args: Parameters<typeof window.addEventListener>
  ) => {
    added.push(args as Parameters<typeof window.removeEventListener>);
    listen(...args);
  }) as typeof window.addEventListener);
  new Function(workMark)();
  spy.mockRestore();
}

const ask = (): unknown => new Function(`return ${question}`)();

function renderGuard(path: string): void {
  const router = createMemoryRouter([{ path: "*", element: <NavigationGuard /> }], {
    initialEntries: [path],
  });
  render(<RouterProvider router={router} />);
}

const go = (path: string) => window.history.pushState(null, "", path);

function use(selector: string, type = "pointerdown", props: object = {}): void {
  const target = document.querySelector(selector);
  if (!target) throw new Error(`nothing matches ${selector}`);
  // Page handlers often stop these events; the shell has to see them anyway.
  target.addEventListener(type, (e) => e.stopPropagation(), { once: true });
  target.dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }), props));
}

function finishAJob(): void {
  useFileStore.getState().setFiles([new File(["x"], "a.png", { type: "image/png" })]);
  useFileStore
    .getState()
    .updateEntry(0, { processedUrl: "blob:result", processedFilename: "a-small.png" });
}

beforeEach(() => {
  stubNavigationGlobals();
  useFileStore.getState().reset();
  useEditorStore.setState({ isDirty: false });
});

afterEach(() => {
  cleanup();
  for (const args of added.splice(0)) window.removeEventListener(...args);
  Object.assign(window.history, { pushState, replaceState });
  Reflect.deleteProperty(window, "__snapotterHoldsWork");
  document.body.innerHTML = "";
  window.history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
});

describe("what the web app's leave guard knows", () => {
  it("reports a finished result nobody has downloaded", () => {
    loadPage(TOOL);
    renderGuard(TOOL);
    act(finishAJob);
    expect(ask()).toBe("unsaved");
  });

  it("reports nothing once the result was downloaded", () => {
    loadPage(TOOL);
    renderGuard(TOOL);
    act(finishAJob);
    act(() => useFileStore.getState().markClaimed(0));
    expect(ask()).toBe("none");
  });

  it("reports an unsaved editor document", () => {
    loadPage("/editor");
    renderGuard("/editor");
    act(() => useEditorStore.setState({ isDirty: true }));
    expect(ask()).toBe("unsaved");
  });
});

describe("work put into the page", () => {
  it.each(["/", "/files", "/jobs", "/privacy", "/s/abc", TOOL, "/editor", "/automate"])(
    "is none on %s until somebody touches it",
    (path) => {
      loadPage(path);
      renderGuard(path);
      expect(ask()).toBe("none");
    },
  );

  it.each([
    ["a click", TOOL, "main button", "pointerdown", {}],
    ["a click from the keyboard", TOOL, "main button", "click", {}],
    ["a key press", TOOL, "main button", "keydown", { key: "a" }],
    ["a dropped file", TOOL, "main", "drop", {}],
    ["a pasted file", TOOL, "main", "paste", {}],
    ["a changed setting", TOOL, "main button", "change", {}],
    ["a stroke on a canvas", "/image/annotate", "main canvas", "pointerdown", {}],
    ["an edit", "/editor", "main canvas", "pointerdown", {}],
    ["a step", "/automate", "main button", "pointerdown", {}],
    ["an upper-case URL", "/EDITOR/", "main button", "pointerdown", {}],
  ])("counts %s", (_name, path, selector, type, props) => {
    loadPage(path, "<main><button>Go</button><canvas></canvas></main>");
    use(selector, type, props);
    expect(ask()).toBe("unsaved");
  });

  it("does not count moving through a page or the app's own bar", () => {
    loadPage(TOOL);
    use("nav a");
    for (const key of ["Tab", "Shift", "Escape"]) use("main button", "keydown", { key });
    expect(ask()).toBe("none");
  });

  it("does not count clicks on pages that hold nothing", () => {
    loadPage("/");
    use("main button");
    use("main button", "keydown", { key: "a" });
    expect(ask()).toBe("none");
  });

  it.each([
    ["drop", "dataTransfer"],
    ["paste", "clipboardData"],
    ["change", "files"],
  ])("counts files given to the home page by %s", (type, where) => {
    loadPage("/");
    const files = [new File(["x"], "a.png")];
    if (where === "files") {
      Object.defineProperty(document.querySelector("main button"), "files", { value: files });
    }
    use("main button", type, where === "files" ? {} : { [where]: { files } });
    expect(ask()).toBe("unsaved");
    go(TOOL);
    expect(ask(), "the files went along").toBe("unsaved");
  });

  it("does not count a drop of something else on the home page", () => {
    loadPage("/");
    use("main button", "drop", { dataTransfer: { files: [] } });
    expect(ask()).toBe("none");
  });

  it("ends when the page is left for one that holds none", () => {
    loadPage(TOOL);
    use("main button");
    go("/video/trim-video");
    expect(ask(), "files can travel between tools").toBe("unsaved");
    go("/");
    expect(ask()).toBe("none");
    go(TOOL);
    expect(ask()).toBe("none");
  });

  it("survives a Back that the leave guard undid", () => {
    loadPage(TOOL);
    use("main button");
    // The browser has moved and the router moves it back, with no push.
    replaceState.call(window.history, null, "", "/");
    window.dispatchEvent(new PopStateEvent("popstate"));
    replaceState.call(window.history, null, "", TOOL);
    expect(ask()).toBe("unsaved");
  });

  it("stays after leaving when a result was kept as the next input", () => {
    loadPage(TOOL, '<main><button data-testid="use-result-as-input">Use</button></main>');
    use("main button");
    go("/");
    expect(ask()).toBe("unsaved");
  });

  it("counts text in an open dialog for as long as it is there", () => {
    loadPage("/", '<main></main><div role="dialog"><textarea></textarea></div>');
    const field = document.querySelector("textarea") as HTMLTextAreaElement;
    field.value = "a note";
    use("textarea", "input");
    expect(ask()).toBe("unsaved");
    document.querySelector('[role="dialog"]')?.remove();
    expect(ask()).toBe("none");
  });
});

describe("a page that can hold nothing", () => {
  it("is let go when it is blank", () => {
    loadPage(TOOL);
    use("main button");
    document.getElementById("root")?.replaceChildren();
    expect(ask()).toBe("none");
  });

  it("is let go when it crashed into the web app's error screen", () => {
    const report = vi.spyOn(console, "error").mockImplementation(() => {});
    loadPage(TOOL);
    use("main button");
    const Broken = () => {
      throw new Error("boom");
    };
    const root = document.getElementById("root") as HTMLElement;
    root.replaceChildren();
    render(
      <ErrorBoundary>
        <Broken />
      </ErrorBoundary>,
      { container: root },
    );
    expect(root.textContent).toContain("boom");
    expect(ask()).toBe("none");
    report.mockRestore();
  });

  it("gives no clear answer without the shell's own script", () => {
    expect(ask()).toBe("unknown");
  });
});
