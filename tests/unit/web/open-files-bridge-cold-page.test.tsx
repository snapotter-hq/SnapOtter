// @vitest-environment jsdom

// Opening a file while the app is closed runs the open-files bridge while the
// tool page is still mounting. The page empties its file list in an effect that
// runs after its dropzone is already on screen, so a drop in between is taken
// and then wiped. These hit that moment every time, on the real tool page.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ui = vi.hoisted(() => ({ marksDrops: true }));

vi.mock("@/lib/drop-result", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/drop-result")>();
  return {
    ...actual,
    signalDropResult: (...args: Parameters<typeof actual.signalDropResult>) => {
      if (ui.marksDrops) actual.signalDropResult(...args);
    },
  };
});
vi.mock("@/lib/analytics", async () => {
  const { analyticsModuleMock } = await import("../../helpers/mock-analytics.js");
  return analyticsModuleMock();
});
vi.mock("@/lib/image-preview", () => ({
  needsServerPreview: vi.fn(() => false),
  fetchDecodedPreview: vi.fn(() => Promise.resolve(null)),
  revokePreviewUrl: vi.fn(),
}));

import { I18nProvider } from "@/contexts/i18n-context";
import { ToolPage } from "@/pages/tool-page";
import { useFeaturesStore } from "@/stores/features-store";
import { useFileStore } from "@/stores/file-store";
import { useSettingsStore } from "@/stores/settings-store";
import { stubBlobUrls } from "../../helpers/jsdom-globals.js";

const bridgeJs = readFileSync(
  join(__dirname, "../../../apps/desktop/src-tauri/src/js/open-files-bridge.js"),
  "utf8",
);

class FakeDataTransfer {
  files: File[] = [];
  items = { add: (file: File) => this.files.push(file) };
  get types() {
    return this.files.length ? ["Files"] : [];
  }
}

const actEnv = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let root: Root;
let previousActEnv: boolean | undefined;
let zoneWatcher: MutationObserver;
let overdueRetries: (() => void)[];
let firstDropSeenBy: string[][];

beforeEach(() => {
  // act() would run the effects together with the commit and hide the gap.
  previousActEnv = actEnv.IS_REACT_ACT_ENVIRONMENT;
  actEnv.IS_REACT_ACT_ENVIRONMENT = false;
  window.history.replaceState(null, "", "/");
  Element.prototype.scrollIntoView = vi.fn();
  stubBlobUrls({ createObjectURL: () => "blob:opened" });
  vi.stubGlobal("DataTransfer", FakeDataTransfer);
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {} });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) =>
      String(input).startsWith("/api/v1/download/")
        ? new Response("bytes", { status: 200 })
        : new Response(JSON.stringify({ authEnabled: false }), { status: 200 }),
    ),
  );
  useFileStore.getState().reset();
  useSettingsStore.setState({ disabledTools: [], loaded: true, loadError: false });
  useFeaturesStore.setState({ bundles: [], loaded: false, loadError: false });

  // On a slow start the bridge's retry timer is already due when React puts the
  // dropzone on screen. Hold its retries and run them right at that commit.
  overdueRetries = [];
  firstDropSeenBy = [];
  let zoneAppeared = false;
  const realSetTimeout = globalThis.setTimeout;
  vi.stubGlobal("setTimeout", (fn: () => void, ms = 0, ...rest: unknown[]) => {
    if (ms === 100 && !zoneAppeared) return overdueRetries.push(fn);
    return realSetTimeout(fn, ms === 100 ? 0 : ms, ...rest);
  });
  zoneWatcher = new MutationObserver(() => {
    if (zoneAppeared || !document.querySelector("section.border-dashed")) return;
    zoneAppeared = true;
    for (const retry of overdueRetries) retry();
    firstDropSeenBy.push(
      useFileStore
        .getState()
        .files.map((file) => file.name)
        .sort(),
    );
  });
  zoneWatcher.observe(document, { childList: true, subtree: true });

  const container = document.createElement("div");
  document.body.replaceChildren(container);
  root = createRoot(container);
});

afterEach(() => {
  zoneWatcher.disconnect();
  root.unmount();
  document.body.replaceChildren();
  document.head.innerHTML = "";
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  useFileStore.getState().reset();
  useSettingsStore.setState({ disabledTools: [], loaded: false, loadError: false });
  actEnv.IS_REACT_ACT_ENVIRONMENT = previousActEnv;
});

describe.each(["current", "r1"] as const)("a file opened with the app closed, %s web UI", (gen) => {
  it.each([
    ["/image/convert", ["photo.png"]],
    ["/pdf/compress-pdf", ["one.pdf", "two.pdf"]],
  ])("stays on %s exactly once", async (path, names) => {
    ui.marksDrops = gen === "current";
    if (gen === "current") {
      document.head.innerHTML = '<meta name="snapotter-drop-result" content="1" />';
    }
    const run = new Function(`return (${bridgeJs.trim().replace(/;$/, "")});`)();
    run(
      names.map((name) => ({ jobId: "job-1", name })),
      "Couldn't open the file",
      "open-test",
    );
    await vi.waitFor(() => expect(overdueRetries).toHaveLength(1));

    root.render(
      <I18nProvider>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/:section/:toolId" element={<ToolPage />} />
          </Routes>
        </MemoryRouter>
      </I18nProvider>,
    );
    await vi.waitFor(() => expect(window.location.hash).toBe("#open-test-ok"));

    // The early drop did reach the page, so this ran the case it's meant to.
    expect(firstDropSeenBy).toEqual([names]);
    expect(useFileStore.getState().files.map((file) => file.name)).toEqual(names);
    expect(document.querySelector("section.border-dashed")).toBeNull();
    expect(document.getElementById("snapotter-open-error")).toBeNull();
  });
});
