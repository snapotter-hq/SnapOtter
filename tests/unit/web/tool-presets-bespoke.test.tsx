// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Suspense } from "react";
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

import { ToolPresetProvider, ToolPresetsBar } from "@/components/tools/tool-presets";
import { createToolPreset, listToolPresets, type ToolPreset } from "@/lib/tool-presets";
import { getToolRegistryEntry } from "@/lib/tool-registry";
import { useCollageStore } from "@/stores/collage-store";
import { useFileStore } from "@/stores/file-store";
import { useHtmlToImageStore } from "@/stores/html-to-image-store";
import { useOrganizeStore } from "@/stores/organize-store";
import { usePdfToImageStore } from "@/stores/pdf-to-image-store";
import { useSplitStore } from "@/stores/split-store";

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
  const bar = await screen.findByTestId("tool-presets-bar", {}, { timeout: 5000 });
  fireEvent.click(within(bar).getByText("Presets"));
  fireEvent.click(await within(bar).findByText(name));
}

function renderToolPage(toolId: string, section = "audio") {
  const Settings = getToolRegistryEntry(toolId)?.Settings;
  if (!Settings) throw new Error(`No registry entry for ${toolId}`);
  return render(
    <MemoryRouter initialEntries={[`/${section}/${toolId}`]}>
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
  useOrganizeStore.getState().reset();
  usePdfToImageStore.getState().reset();
  useCollageStore.getState().reset();
  useHtmlToImageStore.getState().reset();
  useSplitStore.getState().reset();
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("saved presets on bespoke tool pages", () => {
  it.each([
    ["audio", "pitch-shift"],
    ["audio", "volume-adjust"],
    ["audio", "convert-audio"],
    ["video", "change-fps"],
    ["video", "video-to-gif"],
    ["video", "aspect-pad"],
    ["pdf", "crop-pdf"],
    ["pdf", "redact-pdf"],
    ["pdf", "fill-pdf-form"],
    ["pdf", "watermark-pdf"],
    ["image", "duotone"],
    ["image", "optimize-for-web"],
    ["image", "sharpening"],
    ["image", "vectorize"],
    ["image", "vignette"],
    ["document", "csv-to-sql"],
    ["document", "convert-document"],
  ])("registers a preset bar on %s/%s", async (section, toolId) => {
    renderToolPage(toolId, section);
    expect(await screen.findByTestId("tool-presets-bar", {}, { timeout: 5000 })).toBeTruthy();
  });

  it("restores audio-speed preset into form state", async () => {
    listMock.mockResolvedValue([preset("audio-speed", { factor: 2.25 })]);
    renderToolPage("audio-speed", "audio");

    await loadPreset();

    expect(await screen.findByDisplayValue("2.25")).toBeTruthy();
  });

  it("restores pitch-shift and volume-adjust presets into form state", async () => {
    listMock.mockResolvedValue([preset("pitch-shift", { semitones: -5 })]);
    renderToolPage("pitch-shift", "audio");
    await loadPreset();
    expect(await screen.findByDisplayValue("-5")).toBeTruthy();

    cleanup();

    listMock.mockResolvedValue([preset("volume-adjust", { gainDb: 6.5 })]);
    renderToolPage("volume-adjust", "audio");
    await loadPreset();
    expect(await screen.findByDisplayValue("6.5")).toBeTruthy();
  });

  it("restores rotate-pdf preset into form state", async () => {
    listMock.mockResolvedValue([preset("rotate-pdf", { angle: 180, range: "1-3" })]);
    renderToolPage("rotate-pdf", "pdf");

    await loadPreset();

    expect(await screen.findByDisplayValue("180")).toBeTruthy();
    expect(screen.getByDisplayValue("1-3")).toBeTruthy();
  });

  it("restores video-to-gif and change-fps presets into form state", async () => {
    listMock.mockResolvedValue([preset("change-fps", { fps: 60 })]);
    renderToolPage("change-fps", "video");
    await loadPreset();
    expect(await screen.findByDisplayValue("60")).toBeTruthy();

    cleanup();

    listMock.mockResolvedValue([
      preset("video-to-gif", { fps: 20, width: 640, startS: 2, durationS: 8 }),
    ]);
    renderToolPage("video-to-gif", "video");
    await loadPreset();
    expect(await screen.findByDisplayValue("640")).toBeTruthy();
  });

  it("restores organize-pdf order preset", async () => {
    listMock.mockResolvedValue([preset("organize-pdf", { order: "z-1" })]);
    renderToolPage("organize-pdf", "pdf");

    await loadPreset();

    expect(await screen.findByDisplayValue("z-1")).toBeTruthy();
  });

  it("restores pdf-to-image store settings from preset", async () => {
    listMock.mockResolvedValue([
      preset("pdf-to-image", { format: "webp", dpi: 300, colorMode: "grayscale", quality: 80 }),
    ]);
    renderToolPage("pdf-to-image", "pdf");

    await loadPreset();

    await waitFor(() => {
      const state = usePdfToImageStore.getState();
      expect(state.format).toBe("webp");
      expect(state.dpi).toBe(300);
      expect(state.colorMode).toBe("grayscale");
      expect(state.quality).toBe(80);
    });
  });

  it("restores html-to-image, collage, and split-image store settings from presets", async () => {
    listMock.mockResolvedValue([
      preset("html-to-image", { mode: "html", format: "webp", quality: 72, fullPage: true }),
    ]);
    renderToolPage("html-to-image", "image");
    await loadPreset();
    await waitFor(() => {
      const state = useHtmlToImageStore.getState();
      expect(state.mode).toBe("html");
      expect(state.format).toBe("webp");
      expect(state.quality).toBe(72);
      expect(state.fullPage).toBe(true);
    });

    cleanup();

    listMock.mockResolvedValue([
      preset("collage", { gap: 16, cornerRadius: 12, aspectRatio: "16:9", outputFormat: "webp" }),
    ]);
    renderToolPage("collage", "image");
    await loadPreset();
    await waitFor(() => {
      const state = useCollageStore.getState();
      expect(state.gap).toBe(16);
      expect(state.cornerRadius).toBe(12);
      expect(state.aspectRatio).toBe("16:9");
      expect(state.outputFormat).toBe("webp");
    });

    cleanup();

    listMock.mockResolvedValue([
      preset("split", { mode: "grid", columns: 4, rows: 3, outputFormat: "webp" }),
    ]);
    renderToolPage("split", "image");
    await loadPreset();
    await waitFor(() => {
      const state = useSplitStore.getState();
      expect(state.columns).toBe(4);
      expect(state.rows).toBe(3);
      expect(state.outputFormat).toBe("webp");
    });
  });

  it("saves remove-background preset without _bgImageFile", async () => {
    createMock.mockResolvedValue(preset("remove-background", {}));
    renderToolPage("remove-background", "image");

    fireEvent.click(await screen.findByText("Presets", {}, { timeout: 5000 }));
    fireEvent.click(screen.getByTestId("tool-presets-save"));

    await waitFor(() => {
      expect(createMock).toHaveBeenCalled();
    });
    const saved = createMock.mock.calls[0]?.[2] ?? {};
    expect(saved).not.toHaveProperty("_bgImageFile");
  });
});
