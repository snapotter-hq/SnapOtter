// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, render } from "@testing-library/react";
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

import { NavigationGuard } from "@/components/common/navigation-guard";
import { useEditorStore } from "@/stores/editor-store";
import { useFileStore } from "@/stores/file-store";
import { stubNavigationGlobals } from "../../helpers/jsdom-globals.js";

// The script the desktop shell runs in the page before an idle stop. It leans
// on how NavigationGuard answers beforeunload, so it is tested against the
// real guard: a change on either side that breaks the pair fails here.
const webviewRs = readFileSync(
  resolve(__dirname, "../../../apps/desktop/src-tauri/src/webview.rs"),
  "utf8",
);
const script = /pub const UNSAVED_WORK: &str = r#"(.*)"#;/.exec(webviewRs)?.[1] ?? "";

function askPage(path: string): unknown {
  window.history.replaceState(null, "", path);
  const router = createMemoryRouter([{ path: "*", element: <NavigationGuard /> }], {
    initialEntries: [path],
  });
  render(<RouterProvider router={router} />);
  return new Function(`return ${script}`)();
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
  window.history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
});

describe("the desktop shell's unsaved work check", () => {
  it("is found in webview.rs", () => {
    expect(script).not.toBe("");
  });

  it("reports a finished result nobody has downloaded", () => {
    finishAJob();
    expect(askPage("/image/compress-image")).toBe("unsaved");
  });

  it("reports nothing once the result was downloaded", () => {
    finishAJob();
    useFileStore.getState().markClaimed(0);
    expect(askPage("/image/compress-image")).toBe("none");
  });

  it("reports nothing on an idle page", () => {
    expect(askPage("/")).toBe("none");
  });

  it("lets an unsaved editor document go, because the editor keeps a recovery copy", () => {
    useEditorStore.setState({ isDirty: true });
    expect(askPage("/editor")).toBe("none");
  });
});
