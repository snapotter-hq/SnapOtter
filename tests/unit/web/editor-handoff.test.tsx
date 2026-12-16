// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";
import { en } from "@snapotter/shared/i18n/en.js";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import {
  createMemoryRouter,
  MemoryRouter,
  Route,
  RouterProvider,
  Routes,
  useLocation,
} from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const toastError = vi.hoisted(() => vi.fn());
const mobileState = vi.hoisted(() => ({ value: false }));
const stageHolder = vi.hoisted(() => ({ current: null as unknown }));
const storage = vi.hoisted(() => new Map<string, string>());

vi.mock("../../../apps/web/node_modules/sonner/dist/index.mjs", () => ({
  toast: { error: toastError, success: vi.fn() },
}));

vi.mock("@/lib/analytics", async () => {
  const { analyticsModuleMock } = await import("../../helpers/mock-analytics.js");
  return analyticsModuleMock();
});

vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => ({
    libraryEnabled: false,
    sharingEnabled: false,
  }),
}));

vi.mock("@/hooks/use-mobile", () => ({
  useMobile: () => mobileState.value,
}));

vi.mock("@/lib/image-preview", () => ({
  needsServerPreview: () => false,
  fetchDecodedPreview: () => Promise.resolve(null),
  revokePreviewUrl: () => {},
}));

vi.mock("@/components/editor/editor-canvas", () => ({
  EditorCanvas: () => <div data-testid="editor-canvas" />,
  editorStageRefHolder: stageHolder,
}));
vi.mock("@/components/editor/editor-options-bar", () => ({
  EditorOptionsBar: () => null,
}));
vi.mock("@/components/editor/editor-toolbar", () => ({
  EditorToolbar: () => null,
}));
vi.mock("@/components/editor/editor-right-panel", () => ({
  EditorRightPanel: () => null,
}));
vi.mock("@/components/editor/editor-status-bar", () => ({
  EditorStatusBar: () => null,
}));
vi.mock("@/components/editor/common/rulers", () => ({
  HorizontalRuler: () => null,
  VerticalRuler: () => null,
}));
vi.mock("@/components/feedback/tool-feedback-prompt", () => ({
  ToolFeedbackPrompt: () => null,
}));

import { NavigationGuard } from "@/components/common/navigation-guard";
import { ReviewPanel } from "@/components/common/review-panel";
import { EditorMenuBar } from "@/components/editor/editor-menu-bar";
import { EditorPage } from "@/pages/editor-page";
import { useEditorStore } from "@/stores/editor-store";
import { useFeaturesStore } from "@/stores/features-store";
import { useFileStore } from "@/stores/file-store";
import { useSettingsStore } from "@/stores/settings-store";
import { useToolChainStore } from "@/stores/tool-chain-store";
import { stubNavigationGlobals } from "../../helpers/jsdom-globals.js";

class FakeImage {
  static naturalWidth = 320;
  static naturalHeight = 240;

  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  crossOrigin: string | null = null;
  naturalWidth = FakeImage.naturalWidth;
  naturalHeight = FakeImage.naturalHeight;
  private _src = "";

  get src() {
    return this._src;
  }

  set src(value: string) {
    this._src = value;
    queueMicrotask(() => {
      this.onload?.();
    });
  }
}

const INITIAL_EDITOR_STATE = useEditorStore.getState();

function makePngFile(name = "photo.png") {
  return new File(["png-input"], name, { type: "image/png" });
}

function makeFakeStage({
  blob = new Blob(["flattened-png"], { type: "image/png" }),
  deadContext = false,
  throwOnCapture = null as Error | null,
  throwOnToBlob = null as Error | null,
}: {
  blob?: Blob | null;
  deadContext?: boolean;
  throwOnCapture?: Error | null;
  throwOnToBlob?: Error | null;
} = {}) {
  const state = { width: 400, height: 300, scaleX: 1.5, scaleY: 1.5, x: 20, y: 10 };
  const canvas = {
    width: 400,
    height: 300,
    getContext: () =>
      deadContext
        ? null
        : {
            createImageData: () => ({ data: new Uint8ClampedArray(4) }),
            getImageData: () => ({ data: new Uint8ClampedArray([255, 0, 255, 255]) }),
            putImageData: () => {},
          },
    toBlob: vi.fn((cb: (out: Blob | null) => void) => {
      if (throwOnToBlob) throw throwOnToBlob;
      cb(blob);
    }),
  };
  const stage = {
    width: () => state.width,
    height: () => state.height,
    scaleX: () => state.scaleX,
    scaleY: () => state.scaleY,
    x: () => state.x,
    y: () => state.y,
    size: vi.fn(({ width, height }: { width: number; height: number }) => {
      state.width = width;
      state.height = height;
    }),
    scale: vi.fn(({ x, y }: { x: number; y: number }) => {
      state.scaleX = x;
      state.scaleY = y;
    }),
    position: vi.fn(({ x, y }: { x: number; y: number }) => {
      state.x = x;
      state.y = y;
    }),
    draw: vi.fn(),
    find: vi.fn(() => []),
    toCanvas: vi.fn(() => {
      if (throwOnCapture) throw throwOnCapture;
      return canvas;
    }),
  };
  stageHolder.current = stage;
  return { stage, canvas };
}

function seedCompletedResult(url = "/api/v1/download/job-1/result.png", filename = "result.png") {
  useFileStore.getState().setFiles([makePngFile("input.png")]);
  useFileStore.getState().updateEntry(0, {
    processedUrl: url,
    processedFilename: filename,
    processedSize: 120,
    status: "completed",
  });
}

function renderPanel(props: Partial<Parameters<typeof ReviewPanel>[0]> = {}) {
  return render(
    <MemoryRouter>
      <ReviewPanel
        filename="result.png"
        fileSize={120}
        fileType="PNG"
        originalSize={240}
        downloadUrl="/api/v1/download/job-1/result.png"
        onUndo={() => {}}
        onStartOver={() => {}}
        currentToolId="resize"
        {...props}
      />
    </MemoryRouter>,
  );
}

function renderToolToEditorFlow(
  panelProps: Partial<Parameters<typeof ReviewPanel>[0]> = {},
  { strict = false } = {},
) {
  function LocationSpy() {
    const location = useLocation();
    return <div data-testid="current-path">{location.pathname}</div>;
  }

  const tree = (
    <MemoryRouter initialEntries={["/image/resize"]}>
      <LocationSpy />
      <Routes>
        <Route
          path="/image/resize"
          element={
            <ReviewPanel
              filename="result.png"
              fileSize={120}
              fileType="PNG"
              originalSize={240}
              downloadUrl="/api/v1/download/job-1/result.png"
              onUndo={() => {}}
              onStartOver={() => {}}
              currentToolId="resize"
              {...panelProps}
            />
          }
        />
        <Route path="/editor" element={<EditorPage />} />
      </Routes>
    </MemoryRouter>
  );

  return render(strict ? <StrictMode>{tree}</StrictMode> : tree);
}

function renderMenuBarWithLocationSpy() {
  const noop = () => {};
  let latestLocation: { pathname: string; state: unknown } = { pathname: "/editor", state: null };

  function LocationObserver() {
    const location = useLocation();
    latestLocation = { pathname: location.pathname, state: location.state };
    return <div data-testid="menu-nav-path">{location.pathname}</div>;
  }

  const view = render(
    <MemoryRouter initialEntries={["/editor"]}>
      <EditorMenuBar
        onNewDocument={noop}
        onOpenImage={noop}
        onExport={noop}
        onSave={noop}
        onCanvasResize={noop}
        onImageResize={noop}
      />
      <LocationObserver />
    </MemoryRouter>,
  );

  return {
    ...view,
    getLocation: () => latestLocation,
  };
}

let blobCounter = 0;

beforeEach(() => {
  mobileState.value = false;
  toastError.mockReset();
  stageHolder.current = null;
  storage.clear();
  blobCounter = 0;

  vi.stubGlobal("localStorage", {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => void storage.set(k, v),
    removeItem: (k: string) => void storage.delete(k),
    clear: () => void storage.clear(),
  });
  vi.stubGlobal("Image", FakeImage);
  stubNavigationGlobals({ createObjectURL: () => `blob:handoff-${++blobCounter}` });

  useEditorStore.setState(INITIAL_EDITOR_STATE, true);
  useFileStore.getState().reset();
  useToolChainStore.getState().reset();
  useSettingsStore.setState({ loaded: true, disabledTools: [], experimentalEnabled: false });
  useFeaturesStore.setState({
    bundles: [
      { id: "background-removal", status: "installed" } as never,
      { id: "upscaling", status: "installed" } as never,
    ],
    loaded: true,
  });

  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  useEditorStore.setState(INITIAL_EDITOR_STATE, true);
  useFileStore.getState().reset();
  useToolChainStore.getState().reset();
  useSettingsStore.setState({ loaded: false, disabledTools: [], experimentalEnabled: false });
  useFeaturesStore.setState({ bundles: [], loaded: false });
});

describe("ReviewPanel Open in Editor handoff (#5444)", () => {
  it("renders Open in Editor on desktop for single image results including remove-background", () => {
    seedCompletedResult();
    renderPanel();
    expect(screen.getByTestId("open-in-editor")).toHaveTextContent(en.reviewPanel.openInEditor);

    cleanup();
    renderPanel({
      currentToolId: "remove-background",
      filename: "cutout.png",
      downloadUrl: "/api/v1/download/job-bg/cutout.png",
    });
    expect(screen.getByTestId("open-in-editor")).toBeInTheDocument();
  });

  it("hides Open in Editor on mobile, non-image outputs, multi-file ZIPs, data tools, batches, and processing", () => {
    seedCompletedResult();

    mobileState.value = true;
    renderPanel();
    expect(screen.queryByTestId("open-in-editor")).toBeNull();
    cleanup();
    mobileState.value = false;

    renderPanel({
      filename: "out.pdf",
      fileType: "PDF",
      downloadUrl: "/api/v1/download/job-pdf/out.pdf",
    });
    expect(screen.queryByTestId("open-in-editor")).toBeNull();
    cleanup();

    renderPanel({
      filename: "clip.mp3",
      fileType: "MP3",
      downloadUrl: "/api/v1/download/job-mp3/clip.mp3",
    });
    expect(screen.queryByTestId("open-in-editor")).toBeNull();
    cleanup();

    renderPanel({
      currentToolId: "pdf-to-image",
      filename: "pages.zip",
      fileType: "ZIP",
      downloadUrl: "/api/v1/download/job-zip/pages.zip",
    });
    expect(screen.queryByTestId("open-in-editor")).toBeNull();
    cleanup();

    renderPanel({ currentToolId: "info", filename: "info.json", fileType: "JSON" });
    expect(screen.queryByTestId("open-in-editor")).toBeNull();
    cleanup();

    renderPanel({ totalCount: 2, successCount: 2, failedCount: 0 });
    expect(screen.queryByTestId("open-in-editor")).toBeNull();
    cleanup();

    useFileStore.getState().setProcessing(true);
    renderPanel();
    expect(screen.queryByTestId("open-in-editor")).toBeNull();
  });

  it("fetches the result, claims the entry, opens /editor in StrictMode, and suppresses stale autosave recovery", async () => {
    seedCompletedResult();
    storage.set(
      "snapotter-editor-autosave",
      JSON.stringify({
        version: 1,
        timestamp: Date.now() - 10_000,
        state: {
          canvasSize: { width: 640, height: 480 },
          objects: [],
        },
      }),
    );

    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      blob: async () => new Blob(["png-result-bytes"], { type: "image/png" }),
    }));
    vi.stubGlobal("fetch", fetchMock);

    renderToolToEditorFlow({}, { strict: true });

    fireEvent.click(screen.getByTestId("open-in-editor"));

    await waitFor(() => expect(screen.getByTestId("current-path")).toHaveTextContent("/editor"));
    await waitFor(() => expect(useEditorStore.getState().sourceImageUrl).toBeTruthy());

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(useFileStore.getState().entries[0]?.claimed).toBe(true);
    expect(useEditorStore.getState().sourceImageSize).toEqual({ width: 320, height: 240 });
    expect(useEditorStore.getState().isDirty).toBe(false);
    expect(
      screen.queryByRole("button", { name: en.editor.ui.autosaveRecovery.restore }),
    ).toBeNull();
  });

  it("surfaces an error toast and keeps the entry unclaimed when fetching the result fails", async () => {
    seedCompletedResult();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: false,
        status: 410,
      })),
    );

    renderToolToEditorFlow();
    fireEvent.click(screen.getByTestId("open-in-editor"));

    await waitFor(() => expect(toastError).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId("current-path")).toHaveTextContent("/image/resize");
    expect(useFileStore.getState().entries[0]?.claimed).toBe(false);
  });

  it("asks confirmation before replacing an open dirty editor document", async () => {
    seedCompletedResult();
    useEditorStore.setState({
      sourceImageUrl: "blob:existing-doc",
      sourceImageSize: { width: 800, height: 600 },
      isDirty: true,
    });

    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      blob: async () => new Blob(["new-png"], { type: "image/png" }),
    }));
    vi.stubGlobal("fetch", fetchMock);

    renderToolToEditorFlow();
    fireEvent.click(screen.getByTestId("open-in-editor"));

    const dialog = await screen.findByTestId("confirm-dialog");
    expect(dialog).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();

    // Cancel keeps the existing dirty editor state intact.
    fireEvent.click(screen.getByRole("button", { name: en.common.cancel }));
    expect(screen.queryByTestId("confirm-dialog")).toBeNull();
    expect(screen.getByTestId("current-path")).toHaveTextContent("/image/resize");
    expect(useEditorStore.getState().isDirty).toBe(true);
    expect(useEditorStore.getState().sourceImageUrl).toBe("blob:existing-doc");

    // Confirm proceeds, loads the new image, and clears dirty state.
    fireEvent.click(screen.getByTestId("open-in-editor"));
    await screen.findByTestId("confirm-dialog");
    fireEvent.click(screen.getByRole("button", { name: en.editor.ui.replaceUnsaved.confirm }));

    await waitFor(() => expect(screen.getByTestId("current-path")).toHaveTextContent("/editor"));
    await waitFor(() =>
      expect(useEditorStore.getState().sourceImageUrl).not.toBe("blob:existing-doc"),
    );
    expect(useEditorStore.getState().isDirty).toBe(false);
  });
});

describe("EditorMenuBar Run a tool on this handoff (#5444)", () => {
  it("disables Run a tool on this and its tool items when no document is loaded or while rebaking", () => {
    const { getLocation } = renderMenuBarWithLocationSpy();

    fireEvent.click(screen.getByTestId("menu-file"));
    const item = screen.getByTestId("menu-item-run-tool");
    expect(item).toHaveAttribute("aria-disabled", "true");

    fireEvent.mouseEnter(item);
    expect(screen.getByTestId("menu-item-run-tool-compress")).toBeDisabled();
    fireEvent.click(screen.getByTestId("menu-item-run-tool-compress"));
    expect(getLocation().pathname).toBe("/editor");

    act(() => {
      useEditorStore.setState({ sourceImageUrl: "blob:doc" });
      useEditorStore.setState({ rebaking: true });
    });
    fireEvent.mouseEnter(screen.getByTestId("menu-item-run-tool"));
    expect(screen.getByTestId("menu-item-run-tool-compress")).toBeDisabled();
  });

  it("filters curated submenu items by disabledTools and installed AI feature bundles", () => {
    useEditorStore.setState({ sourceImageUrl: "blob:doc" });
    useSettingsStore.setState({
      loaded: true,
      disabledTools: ["convert"],
      experimentalEnabled: false,
    });
    useFeaturesStore.setState({
      loaded: true,
      bundles: [{ id: "background-removal", status: "installed" } as never],
    });

    renderMenuBarWithLocationSpy();
    fireEvent.click(screen.getByTestId("menu-file"));
    fireEvent.mouseEnter(screen.getByTestId("menu-item-run-tool"));

    expect(screen.getByTestId("menu-item-run-tool-compress")).toBeInTheDocument();
    expect(screen.queryByTestId("menu-item-run-tool-convert")).toBeNull();
    expect(screen.getByTestId("menu-item-run-tool-remove-background")).toBeInTheDocument();
    expect(screen.queryByTestId("menu-item-run-tool-upscale")).toBeNull();
  });

  it("flattens the canvas into a PNG File, seeds useFileStore, and navigates to the chosen tool with fromEditor state", async () => {
    useEditorStore.setState({
      sourceImageUrl: "blob:doc",
      canvasSize: { width: 400, height: 300 },
      isDirty: true,
    });
    makeFakeStage();

    const { getLocation } = renderMenuBarWithLocationSpy();
    fireEvent.click(screen.getByTestId("menu-file"));
    fireEvent.mouseEnter(screen.getByTestId("menu-item-run-tool"));
    fireEvent.click(screen.getByTestId("menu-item-run-tool-compress"));

    await waitFor(() => expect(getLocation().pathname).toBe("/image/compress"));
    expect(getLocation().state).toEqual({ fromLibrary: true, fromEditor: true });

    const files = useFileStore.getState().files;
    expect(files).toHaveLength(1);
    expect(files[0].name).toBe("editor-canvas.png");
    expect(files[0].type).toBe("image/png");
    expect(await files[0].text()).toBe("flattened-png");
  });

  it("surfaces capture failure toasts cleanly without overwriting files or navigating", async () => {
    useEditorStore.setState({
      sourceImageUrl: "blob:doc",
      canvasSize: { width: 400, height: 300 },
    });
    makeFakeStage({ deadContext: true });

    const { getLocation } = renderMenuBarWithLocationSpy();
    fireEvent.click(screen.getByTestId("menu-file"));
    fireEvent.mouseEnter(screen.getByTestId("menu-item-run-tool"));
    fireEvent.click(screen.getByTestId("menu-item-run-tool-compress"));

    await waitFor(() => expect(toastError).toHaveBeenCalledTimes(1));
    expect(toastError).toHaveBeenCalledWith(en.editor.ui.exportDialog.tooLarge, {
      id: "editor-capture-no-context",
    });
    expect(getLocation().pathname).toBe("/editor");
    expect(useFileStore.getState().files).toHaveLength(0);
  });

  it("reports cross-origin tainted canvases without overwriting files or navigating", async () => {
    useEditorStore.setState({
      sourceImageUrl: "blob:doc",
      canvasSize: { width: 400, height: 300 },
    });
    makeFakeStage({
      throwOnToBlob: new DOMException("Tainted canvas", "SecurityError"),
    });

    const { getLocation } = renderMenuBarWithLocationSpy();
    fireEvent.click(screen.getByTestId("menu-file"));
    fireEvent.mouseEnter(screen.getByTestId("menu-item-run-tool"));
    fireEvent.click(screen.getByTestId("menu-item-run-tool-compress"));

    await waitFor(() => expect(toastError).toHaveBeenCalledTimes(1));
    expect(toastError).toHaveBeenCalledWith(en.editor.ui.captureFailure.crossOriginBlocked, {
      id: "editor-capture-tainted",
    });
    expect(getLocation().pathname).toBe("/editor");
    expect(useFileStore.getState().files).toHaveLength(0);
  });
});

describe("NavigationGuard editor-to-tool handoff exemption (#5444)", () => {
  it("allows intentional fromEditor tool transitions without blocking, while blocking ordinary navigation off a dirty editor", async () => {
    useEditorStore.setState({ isDirty: true });

    const router = createMemoryRouter([{ path: "*", element: <NavigationGuard /> }], {
      initialEntries: ["/editor"],
    });
    render(<RouterProvider router={router} />);

    // Ordinary navigation from dirty /editor must still warn.
    await act(async () => {
      await router.navigate("/image/compress");
    });
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: en.navigationGuard.stay }));
    expect(router.state.location.pathname).toBe("/editor");

    // Intentional editor-to-tool handoff navigates immediately without blocking.
    await act(async () => {
      await router.navigate("/image/compress", {
        state: { fromLibrary: true, fromEditor: true },
      });
    });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(router.state.location.pathname).toBe("/image/compress");
    expect(useEditorStore.getState().isDirty).toBe(true);
  });
});
