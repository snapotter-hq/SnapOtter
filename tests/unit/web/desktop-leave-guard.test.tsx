// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, cleanup, render, renderHook } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/image-preview", () => ({
  needsServerPreview: vi.fn(() => false),
  fetchDecodedPreview: vi.fn(() => Promise.resolve(null)),
}));

vi.mock("@/lib/analytics", async () => {
  const { analyticsModuleMock } = await import("../../helpers/mock-analytics.js");
  return analyticsModuleMock();
});

import { Dropzone } from "@/components/common/dropzone";
import { NavigationGuard } from "@/components/common/navigation-guard";
import { useAutosave } from "@/components/editor/common/export-dialog";
import { useEditorStore } from "@/stores/editor-store";
import { useFileStore } from "@/stores/file-store";
import { stubNavigationGlobals } from "../../helpers/jsdom-globals.js";

const shell = (file: string) =>
  readFileSync(resolve(__dirname, "../../../apps/desktop/src-tauri/src", file), "utf8");

// What the desktop shell runs just before it takes the page away. It leans on
// how the web app answers beforeunload and pagehide, so it runs here against
// the real leave guard and the real autosave.
const saveEditor = shell("js/save-editor.js").trimEnd().replace(/;$/, "");
const noLeavePrompt =
  /const NO_LEAVE_PROMPT: &str = r#"(.*)"#;/.exec(shell("webview.rs"))?.[1] ?? "";
const leaving = shell("js/leaving.js").trimEnd().replace(/;$/, "");
const AUTOSAVE_KEY = "snapotter-editor-autosave";

const callSave = (since: number): unknown => new Function(`return (${saveEditor}\n)(${since})`)();
const settle = () => act(() => vi.advanceTimersByTimeAsync(0));

let records: Map<string, string>;
let setItem: (key: string, value: string) => void;

function openPage(path: string): void {
  window.history.replaceState(null, "", path);
  const router = createMemoryRouter([{ path: "*", element: <NavigationGuard /> }], {
    initialEntries: [path],
  });
  render(<RouterProvider router={router} />);
  if (path === "/editor") renderHook(() => useAutosave());
}

const edit = () =>
  act(() => useEditorStore.setState({ sourceImageUrl: "https://a.test/a.png", isDirty: true }));

beforeEach(() => {
  vi.useFakeTimers();
  stubNavigationGlobals();
  records = new Map();
  setItem = (key, value) => void records.set(key, value);
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => records.get(key) ?? null,
    setItem: (key: string, value: string) => setItem(key, value),
    removeItem: (key: string) => records.delete(key),
  });
  useEditorStore.setState({ sourceImageUrl: null, isDirty: false, lastAutoSave: null });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

describe("the editor's recovery copy", () => {
  it("is written on the first call and proven on the next", async () => {
    openPage("/editor");
    edit();
    const since = Date.now();
    expect(callSave(since)).toBe("pending");
    await settle();
    expect(records.has(AUTOSAVE_KEY)).toBe(true);
    expect(callSave(since)).toBe("saved");
  });

  it("isn't proven by a copy from before", async () => {
    openPage("/editor");
    edit();
    callSave(Date.now());
    await settle();
    vi.advanceTimersByTime(1000);
    const since = Date.now();
    expect(callSave(since)).toBe("pending");
    await settle();
    expect(callSave(since)).toBe("saved");
  });

  it("is never reported when the storage is full", async () => {
    setItem = () => {
      throw new DOMException("full", "QuotaExceededError");
    };
    openPage("/editor");
    edit();
    const since = Date.now();
    for (let i = 0; i < 3; i++) {
      expect(callSave(since)).toBe("pending");
      await settle();
    }
  });

  it("isn't written when there is nothing to save", async () => {
    openPage("/editor");
    expect(callSave(Date.now())).toBe("clean");
    cleanup();
    openPage("/image/convert");
    edit();
    expect(callSave(Date.now())).toBe("clean");
    await settle();
    expect(records.size).toBe(0);
  });

  it("is unknown when the page's storage can't be read", () => {
    openPage("/editor");
    edit();
    records.set(AUTOSAVE_KEY, "{");
    expect(callSave(Date.now())).toBe("unknown");
  });
});

// The answers leave_guard.rs acts on: only "editor" asks before a quit, and
// "files" asks before an opened file as well.
describe("what leaving would lose", () => {
  const TOOL = "/image/compress-image";
  const wouldLose = (): unknown => new Function(`return (${leaving}\n)`)();
  const show = (html: string) => {
    document.body.insertAdjacentHTML("beforeend", html);
  };
  const addFile = () =>
    act(() => useFileStore.getState().setFiles([new File(["x"], "a.png", { type: "image/png" })]));
  const finish = () =>
    act(() =>
      useFileStore
        .getState()
        .updateEntry(0, { processedUrl: "blob:result", processedFilename: "a-small.png" }),
    );

  beforeEach(() => {
    useFileStore.getState().reset();
    // work-mark.js's own rules are covered in desktop-idle-unsaved-work.
    Object.assign(window, { __snapotterHoldsWork: () => true });
  });

  afterEach(() => {
    Reflect.deleteProperty(window, "__snapotterHoldsWork");
    document.body.innerHTML = "";
  });

  it("is the drawing in an edited editor", () => {
    openPage("/editor");
    expect(wouldLose(), "opened and clicked, nothing drawn").toBe("none");
    edit();
    expect(wouldLose()).toBe("editor");
  });

  it("is nothing for a running job", () => {
    openPage(TOOL);
    addFile();
    act(() => useFileStore.getState().setProcessing(true));
    expect(wouldLose()).toBe("none");
  });

  it("is nothing for a finished job, downloaded or not", () => {
    openPage(TOOL);
    addFile();
    finish();
    expect(wouldLose()).toBe("none");
    act(() => useFileStore.getState().markClaimed(0));
    show('<a data-download-button="">Download</a>');
    expect(wouldLose()).toBe("none");
  });

  it("is the files somebody added and hasn't run", () => {
    openPage(TOOL);
    addFile();
    expect(wouldLose()).toBe("files");
  });

  it("is nothing on a tool page that still waits for a file", () => {
    openPage(TOOL);
    render(<Dropzone onFiles={() => {}} />);
    expect(wouldLose()).toBe("none");
  });

  it("is nothing on a page nobody touched", () => {
    Object.assign(window, { __snapotterHoldsWork: () => false });
    openPage(TOOL);
    expect(wouldLose()).toBe("none");
  });

  it("is unknown without the shell's own mark", () => {
    Reflect.deleteProperty(window, "__snapotterHoldsWork");
    openPage(TOOL);
    expect(wouldLose()).toBe("unknown");
  });

  it("finds the result by markers the web app still has", () => {
    const panel = readFileSync(
      resolve(__dirname, "../../../apps/web/src/components/common/review-panel.tsx"),
      "utf8",
    );
    expect(panel).toContain("data-download-button");
    expect(panel).toContain('data-testid="use-result-as-input"');
  });
});

describe("leaving after the shell asked", () => {
  it("silences the page's own leave prompt", () => {
    openPage("/editor");
    edit();
    const prompts = () => {
      const leave = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(leave);
      return leave.defaultPrevented;
    };
    expect(prompts()).toBe(true);
    // The script's listener goes on last, in the capture phase, and the real
    // guard is registered already, so only a fresh document undoes it.
    const add = vi.spyOn(window, "addEventListener");
    new Function(noLeavePrompt)();
    const silenced = prompts();
    for (const [type, listener, options] of add.mock.calls) {
      window.removeEventListener(type, listener as EventListener, options);
    }
    expect(silenced).toBe(false);
  });
});
