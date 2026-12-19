// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Suspense, useState } from "react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const processor = {
  processFiles: vi.fn(),
  processAllFiles: vi.fn(),
  processing: false,
  error: null,
  downloadUrl: null,
  originalSize: null,
  processedSize: null,
  progress: { phase: "idle", stage: null, percent: 0, elapsed: 0 },
};

vi.mock("@/hooks/use-tool-processor", () => ({
  useToolProcessor: () => processor,
}));

vi.mock("@/lib/tool-presets", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/tool-presets")>();
  return {
    ...actual,
    listToolPresets: vi.fn(),
    createToolPreset: vi.fn(),
    updateToolPreset: vi.fn(),
    deleteToolPreset: vi.fn(),
  };
});

import { PipelineBuilder } from "@/components/tools/pipeline-builder";
import { ToolPresetProvider, ToolPresetsBar } from "@/components/tools/tool-presets";
import { createToolPreset, listToolPresets, type ToolPreset } from "@/lib/tool-presets";
import { getToolRegistryEntry } from "@/lib/tool-registry";
import { useFileStore } from "@/stores/file-store";
import { useQrStore } from "@/stores/qr-store";

vi.mock("@/components/tools/pipeline-step-settings", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/tools/pipeline-step-settings")>();
  return {
    ...actual,
    PipelineStepSettings: ({ settings }: { settings: Record<string, unknown> }) => (
      <output data-testid="step-settings">{JSON.stringify(settings)}</output>
    ),
  };
});

const listMock = vi.mocked(listToolPresets);
const createMock = vi.mocked(createToolPreset);

function preset(toolId: string, settings: Record<string, unknown>): ToolPreset {
  return {
    id: "p1",
    toolId,
    name: "Saved",
    settings,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

async function loadPreset(name = "Saved") {
  fireEvent.click(await screen.findByText("Presets"));
  fireEvent.click(await screen.findByText(name));
}

function renderToolPage(toolId: string) {
  const Settings = getToolRegistryEntry(toolId)?.Settings;
  if (!Settings) throw new Error(`No registry entry for ${toolId}`);
  return render(
    <MemoryRouter initialEntries={[`/image/${toolId}`]}>
      <ToolPresetProvider>
        <ToolPresetsBar />
        <Suspense fallback={null}>
          <Routes>
            <Route path="/:section/:toolId" element={<Settings />} />
          </Routes>
        </Suspense>
      </ToolPresetProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  listMock.mockResolvedValue([]);
  createMock.mockReset();
  processor.processFiles.mockClear();
  processor.processAllFiles.mockClear();
  useFileStore.getState().reset();
  useQrStore.getState().reset();
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("saved presets on the remaining tool pages", () => {
  it.each([
    "beautify",
    "adjust-colors",
    "signature-for-forms",
    "strip-metadata",
    "text-overlay",
    "annotate",
  ])("registers a preset bar on %s", async (toolId) => {
    renderToolPage(toolId);
    expect(await screen.findByTestId("tool-presets-bar")).toBeTruthy();
  });

  it("restores a rotate preset into the form", async () => {
    listMock.mockResolvedValue([preset("rotate", { angle: 90, horizontal: true })]);
    renderToolPage("rotate");

    await loadPreset();

    expect(await screen.findByDisplayValue("90")).toBeTruthy();
    expect(screen.getByTestId("rotate-flip-h")).toHaveClass("bg-primary");
  });

  it("restores a transparency-fixer preset, including advanced fields", async () => {
    listMock.mockResolvedValue([
      preset("transparency-fixer", { defringe: 70, outputFormat: "webp" }),
    ]);
    renderToolPage("transparency-fixer");

    await loadPreset();
    fireEvent.click(await screen.findByText(/advanced/i));

    expect(screen.getByRole("slider")).toHaveValue("70");
    expect(screen.getByRole("combobox")).toHaveValue("webp");
  });

  it("restores a conversion preset quality", async () => {
    listMock.mockResolvedValue([preset("jpg-to-webp", { quality: 60 })]);
    renderToolPage("jpg-to-webp");

    await loadPreset();

    expect(await screen.findByLabelText(/quality/i)).toHaveValue("60");
  });

  it("restores QR styling from the store-backed form", async () => {
    listMock.mockResolvedValue([preset("qr-generate", { dotColor: "#123456", size: 512 })]);
    renderToolPage("qr-generate");

    await loadPreset();

    await waitFor(() => {
      expect(useQrStore.getState().dotColor).toBe("#123456");
      expect(useQrStore.getState().size).toBe(512);
    });
  });

  it("saves a QR preset without the uploaded logo bytes", async () => {
    createMock.mockResolvedValue(preset("qr-generate", {}));
    useQrStore.setState({ logoDataUrl: "data:image/png;base64,AAAA", dotColor: "#abcdef" });
    renderToolPage("qr-generate");

    fireEvent.click(await screen.findByText("Presets"));
    fireEvent.click(screen.getByTestId("tool-presets-save"));

    await waitFor(() => {
      expect(createMock).toHaveBeenCalled();
    });
    const saved = createMock.mock.calls[0]?.[2] ?? {};
    expect(saved.dotColor).toBe("#abcdef");
    expect(saved).not.toHaveProperty("logoDataUrl");
    expect(saved).not.toHaveProperty("logoFile");
  });
});

describe("saved presets inside pipeline steps", () => {
  function PipelineHarness({
    toolId,
    toolPresetsEnabled,
  }: {
    toolId: string;
    toolPresetsEnabled?: boolean;
  }) {
    const [steps, setSteps] = useState([
      { id: "step-1", toolId, settings: { quality: 75 } as Record<string, unknown> },
    ]);
    return (
      <PipelineBuilder
        steps={steps}
        expandedStepId="step-1"
        toolPresetsEnabled={toolPresetsEnabled}
        onRemoveStep={() => {}}
        onReorderSteps={() => {}}
        onUpdateSettings={(id, settings) =>
          setSteps((current) =>
            current.map((step) => (step.id === id ? { ...step, settings } : step)),
          )
        }
        onToggleStep={() => {}}
      />
    );
  }

  it("shows the preset bar for the expanded step and loads into its settings", async () => {
    listMock.mockResolvedValue([preset("compress", { quality: 42 })]);
    render(<PipelineHarness toolId="compress" />);

    expect(await screen.findByTestId("tool-presets-bar")).toBeTruthy();
    await loadPreset();

    await waitFor(() => {
      expect(screen.getByTestId("step-settings").textContent).toBe(JSON.stringify({ quality: 42 }));
    });
  });

  it("saves the step's current settings under its tool id", async () => {
    createMock.mockResolvedValue(preset("compress", {}));
    render(<PipelineHarness toolId="compress" />);

    fireEvent.click(await screen.findByText("Presets"));
    fireEvent.click(screen.getByTestId("tool-presets-save"));

    await waitFor(() => {
      expect(createMock).toHaveBeenCalledWith("compress", "Preset 1", { quality: 75 });
    });
  });

  it("offers no preset bar for a step with no configurable settings", async () => {
    render(<PipelineHarness toolId="pdf-to-text" />);

    expect(await screen.findByTestId("step-settings")).toBeTruthy();
    expect(screen.queryByTestId("tool-presets-bar")).toBeNull();
  });

  it("hides the preset bar when the server withholds presets", async () => {
    render(<PipelineHarness toolId="compress" toolPresetsEnabled={false} />);

    expect(await screen.findByTestId("step-settings")).toBeTruthy();
    expect(screen.queryByTestId("tool-presets-bar")).toBeNull();
    expect(listMock).not.toHaveBeenCalled();
  });
});
