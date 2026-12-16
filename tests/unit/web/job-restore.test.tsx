// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { StrictMode, useState } from "react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const apiGetMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/analytics", async () => {
  const { analyticsModuleMock } = await import("../../helpers/mock-analytics.js");
  return analyticsModuleMock();
});

vi.mock("@/lib/image-preview", () => ({
  needsServerPreview: vi.fn(() => false),
  fetchDecodedPreview: vi.fn(() => Promise.resolve(null)),
  revokePreviewUrl: vi.fn(),
}));

vi.mock("@/lib/api", async (importOriginal) => {
  const actual: Record<string, unknown> = await importOriginal();
  return { ...actual, apiGet: apiGetMock };
});

vi.mock("@/lib/tool-presets", () => ({
  listToolPresets: vi.fn(async () => []),
  createToolPreset: vi.fn(),
  updateToolPreset: vi.fn(),
  deleteToolPreset: vi.fn(),
  ToolPresetRequestError: class extends Error {
    status = 400;
  },
}));

vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => ({
    authEnabled: false,
    loading: false,
    isAuthenticated: false,
    mustChangePassword: false,
    libraryEnabled: false,
    sharingEnabled: false,
    hasPermission: () => true,
  }),
}));

vi.mock("@/components/layout/app-layout", () => ({
  AppLayout: ({ children }: { children?: React.ReactNode }) => <main>{children}</main>,
}));

import { ReviewPanel } from "@/components/common/review-panel";
import { ToolPresetProvider, useToolPresetBridge } from "@/components/tools/tool-presets";
import { I18nProvider } from "@/contexts/i18n-context";
import { restoreJob } from "@/lib/restore-job";
import { AutomatePage } from "@/pages/automate-page";
import { ToolPage } from "@/pages/tool-page";
import { useFileStore } from "@/stores/file-store";
import { usePipelineStore } from "@/stores/pipeline-store";
import { useSettingsStore } from "@/stores/settings-store";

function DummyToolSettings() {
  const [settings, setSettings] = useState<Record<string, unknown>>({ width: "" });
  useToolPresetBridge("resize", settings, setSettings);
  return (
    <input
      data-testid="dummy-width"
      value={String(settings.width ?? "")}
      onChange={(e) => setSettings({ width: e.target.value })}
    />
  );
}

const storageMap = new Map<string, string>();
const localStorageMock = {
  getItem: (key: string) => storageMap.get(key) ?? null,
  setItem: (key: string, value: string) => storageMap.set(key, value),
  removeItem: (key: string) => storageMap.delete(key),
  clear: () => storageMap.clear(),
  key: () => null,
  get length() {
    return storageMap.size;
  },
};

beforeEach(() => {
  apiGetMock.mockReset();
  storageMap.clear();
  vi.stubGlobal("localStorage", localStorageMock);
  useFileStore.getState().reset();
  usePipelineStore.getState().reset();
  useSettingsStore.setState({ loaded: true, disabledTools: [], experimentalEnabled: false });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal(
    "URL",
    Object.assign(class extends URL {}, {
      createObjectURL: () => "blob:mock-url",
      revokeObjectURL: () => {},
    }),
  );
});

afterEach(() => {
  cleanup();
  useFileStore.getState().reset();
  usePipelineStore.getState().reset();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("job restore state & helpers", () => {
  it("loads a completed tool job with its original input, result, notes, and settings", async () => {
    apiGetMock.mockResolvedValue({
      jobId: "job-1",
      toolId: "resize",
      type: "tool",
      status: "completed",
      swept: false,
      settings: { width: 80, fit: "contain" },
      inputs: [
        {
          index: 0,
          filename: "photo.png",
          url: "/api/v1/jobs/job-1/inputs/0",
          size: 12,
        },
      ],
      result: {
        downloadUrl: "/api/v1/download/job-1/photo_80.png",
        originalSize: 12,
        processedSize: 8,
        savedFileId: "lib-9",
        warnings: ["Scaled proportionally"],
      },
    });

    const fetchMock = vi.fn(
      async () =>
        new Response("png-bytes", {
          status: 200,
          headers: { "content-type": "image/png" },
        }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const outcome = await restoreJob("job-1", new Set(["resize"]));
    expect(outcome.status).toBe("restored");
    if (outcome.status !== "restored") throw new Error("Expected restored outcome");
    expect(outcome.settings).toEqual({ width: 80, fit: "contain" });

    const state = useFileStore.getState();
    expect(state.entries).toHaveLength(1);
    expect(state.entries[0].file.name).toBe("photo.png");
    expect(state.entries[0].processedUrl).toBe("/api/v1/download/job-1/photo_80.png");
    expect(state.entries[0].processedFilename).toBe("photo_80.png");
    expect(state.entries[0].processedSize).toBe(8);
    expect(state.entries[0].claimed).toBe(true);
    expect(state.entries[0].restoredFromJob).toBe(true);
    expect(state.entries[0].restoredWithoutInput).toBe(false);
    expect(state.entries[0].resultNotes?.warnings).toEqual(["Scaled proportionally"]);
    expect(state.lastSavedLibraryFileId).toBe("lib-9");
  });

  it("loads a result-only job when inputs are unavailable (such as a batch ZIP)", async () => {
    apiGetMock.mockResolvedValue({
      jobId: "batch-1",
      toolId: "resize",
      type: "batch",
      status: "completed",
      swept: false,
      settings: { width: 120 },
      inputs: [],
      result: {
        downloadUrl: "/api/v1/download/batch-1/resized.zip",
        zipFilename: "resized.zip",
        processedSize: 4096,
      },
    });

    const outcome = await restoreJob("batch-1", new Set(["resize"]));
    expect(outcome.status).toBe("restored");
    if (outcome.status !== "restored") throw new Error("Expected restored outcome");
    expect(outcome.settings).toEqual({ width: 120 });

    const state = useFileStore.getState();
    expect(state.entries).toHaveLength(1);
    expect(state.entries[0].processedUrl).toBe("/api/v1/download/batch-1/resized.zip");
    expect(state.entries[0].processedFilename).toBe("resized.zip");
    expect(state.entries[0].restoredFromJob).toBe(true);
    expect(state.entries[0].restoredWithoutInput).toBe(true);
    expect(state.entries[0].claimed).toBe(true);
  });

  it("restores pipeline steps and result into Automate stores", async () => {
    apiGetMock.mockResolvedValue({
      jobId: "pipe-1",
      toolId: "pipeline",
      type: "pipeline",
      status: "completed",
      swept: false,
      settings: {},
      pipelineSteps: [
        { toolId: "resize", settings: { width: 50 } },
        { toolId: "compress", settings: { mode: "quality", quality: 75 } },
      ],
      inputs: [
        {
          index: 0,
          filename: "photo.png",
          url: "/api/v1/jobs/pipe-1/inputs/0",
          size: 20,
        },
      ],
      result: {
        downloadUrl: "/api/v1/download/pipe-1/out.jpg",
        originalSize: 20,
        processedSize: 10,
      },
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response("bytes", {
            status: 200,
            headers: { "content-type": "image/png" },
          }),
      ),
    );

    const outcome = await restoreJob("pipe-1", new Set(["pipeline", "pipeline-batch"]));
    expect(outcome.status).toBe("restored");
    if (outcome.status !== "restored") throw new Error("Expected restored outcome");
    expect(outcome.pipelineSteps).toEqual([
      { toolId: "resize", settings: { width: 50 } },
      { toolId: "compress", settings: { mode: "quality", quality: 75 } },
    ]);
    const pipeState = useFileStore.getState();
    expect(pipeState.entries[0].file.name).toBe("photo.png");
    expect(pipeState.entries[0].restoredWithoutInput).toBe(false);
    expect(pipeState.entries[0].processedUrl).toBe("/api/v1/download/pipe-1/out.jpg");
  });

  it("rejects restoring when the job belongs to a different tool", async () => {
    apiGetMock.mockResolvedValue({
      jobId: "job-crop",
      toolId: "crop",
      type: "tool",
      status: "completed",
      swept: false,
      settings: {},
      inputs: [],
      result: { downloadUrl: "/api/v1/download/job-crop/out.png" },
    });

    const outcome = await restoreJob("job-crop", new Set(["resize"]));
    expect(outcome.status).toBe("mismatch");
    expect(useFileStore.getState().entries).toHaveLength(0);
  });

  it("applies restored settings once through ToolPresetProvider without overwriting subsequent edits", async () => {
    render(
      <ToolPresetProvider
        restoredSettings={{ key: "job-1", toolId: "resize", settings: { width: 64 } }}
      >
        <DummyToolSettings />
      </ToolPresetProvider>,
    );

    const input = await screen.findByTestId("dummy-width");
    await waitFor(() => expect(input).toHaveValue("64"));

    fireEvent.change(input, { target: { value: "99" } });
    expect(input).toHaveValue("99");
  });

  it("shows the download button on ReviewPanel for restored remove-background jobs", () => {
    render(
      <MemoryRouter>
        <ReviewPanel
          filename="mask.png"
          fileSize={512}
          fileType="PNG"
          originalSize={1024}
          downloadUrl="/api/v1/download/job-rmbg/mask.png"
          onUndo={() => {}}
          onStartOver={() => {}}
          currentToolId="remove-background"
          restoredFromJob
        />
      </MemoryRouter>,
    );

    expect(screen.getByRole("button", { name: /Download PNG/ })).toBeInTheDocument();
  });

  it("restores a job when ToolPage mounts with ?jobId= even under StrictMode", async () => {
    apiGetMock.mockResolvedValue({
      jobId: "job-resize-1",
      toolId: "resize",
      type: "tool",
      status: "completed",
      swept: false,
      settings: { width: 64, height: 64, fit: "contain" },
      inputs: [
        {
          index: 0,
          filename: "pic.png",
          url: "/api/v1/jobs/job-resize-1/inputs/0",
          size: 100,
        },
      ],
      result: {
        downloadUrl: "/api/v1/download/job-resize-1/pic_resized.png",
        originalSize: 100,
        processedSize: 55,
      },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response("png", {
            status: 200,
            headers: { "content-type": "image/png" },
          }),
      ),
    );

    render(
      <StrictMode>
        <I18nProvider>
          <MemoryRouter initialEntries={["/image/resize?jobId=job-resize-1"]}>
            <Routes>
              <Route path="/:section/:toolId" element={<ToolPage />} />
            </Routes>
          </MemoryRouter>
        </I18nProvider>
      </StrictMode>,
    );

    await waitFor(() =>
      expect(screen.getByRole("button", { name: /Download PNG/ })).toBeInTheDocument(),
    );
    await waitFor(() => expect(screen.getAllByDisplayValue("64")).toHaveLength(2));

    // Clicking Adjust settings returns to the original input ready to tweak and rerun.
    fireEvent.click(screen.getByRole("button", { name: "Adjust settings" }));
    await waitFor(() => expect(useFileStore.getState().entries[0]?.processedUrl).toBeNull());
    expect(useFileStore.getState().entries[0]?.file.name).toBe("pic.png");
    expect(screen.getAllByDisplayValue("64")).toHaveLength(2);
  });

  it("returns to a clean dropzone when Adjusting settings on a result-only restored job", async () => {
    apiGetMock.mockResolvedValue({
      jobId: "job-batch-1",
      toolId: "resize",
      type: "batch",
      status: "completed",
      swept: false,
      settings: { width: 90 },
      inputs: [],
      result: {
        downloadUrl: "/api/v1/download/job-batch-1/batch.zip",
        zipFilename: "batch.zip",
        processedSize: 2048,
      },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 404 })),
    );

    render(
      <I18nProvider>
        <MemoryRouter initialEntries={["/image/resize?jobId=job-batch-1"]}>
          <Routes>
            <Route path="/:section/:toolId" element={<ToolPage />} />
          </Routes>
        </MemoryRouter>
      </I18nProvider>,
    );

    await waitFor(() =>
      expect(screen.getByRole("button", { name: /Download ZIP/ })).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Adjust settings" }));
    await waitFor(() => expect(useFileStore.getState().entries).toHaveLength(0));
  });

  it("restores pipeline steps and result when AutomatePage mounts with ?jobId=", async () => {
    apiGetMock.mockResolvedValue({
      jobId: "job-pipe-1",
      toolId: "pipeline",
      type: "pipeline",
      status: "completed",
      swept: false,
      settings: {},
      pipelineSteps: [
        { toolId: "resize", settings: { width: 75 } },
        { toolId: "compress", settings: { mode: "quality", quality: 80 } },
      ],
      inputs: [
        {
          index: 0,
          filename: "pic.png",
          url: "/api/v1/jobs/job-pipe-1/inputs/0",
          size: 120,
        },
      ],
      result: {
        downloadUrl: "/api/v1/download/job-pipe-1/pic_out.jpg",
        originalSize: 120,
        processedSize: 60,
      },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/pipeline/list")) {
          return new Response(JSON.stringify({ pipelines: [] }), { status: 200 });
        }
        return new Response("png", {
          status: 200,
          headers: { "content-type": "image/png" },
        });
      }),
    );

    render(
      <StrictMode>
        <I18nProvider>
          <MemoryRouter initialEntries={["/automate?jobId=job-pipe-1"]}>
            <AutomatePage />
          </MemoryRouter>
        </I18nProvider>
      </StrictMode>,
    );

    await waitFor(() =>
      expect(usePipelineStore.getState().steps.map((step) => step.toolId)).toEqual([
        "resize",
        "compress",
      ]),
    );
    await waitFor(() => {
      const entry = useFileStore.getState().entries[0];
      expect(entry?.processedUrl).toBe("/api/v1/download/job-pipe-1/pic_out.jpg");
      expect(entry?.file.name).toBe("pic.png");
      expect(entry?.restoredWithoutInput).toBe(false);
    });
  });
});
