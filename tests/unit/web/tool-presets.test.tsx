// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ToolPresetProvider,
  ToolPresetsBar,
  useToolPresetBridge,
} from "@/components/tools/tool-presets";
import {
  createToolPreset,
  deleteToolPreset,
  listToolPresets,
  type ToolPreset,
  ToolPresetRequestError,
  updateToolPreset,
} from "@/lib/tool-presets";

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

const listMock = vi.mocked(listToolPresets);
const createMock = vi.mocked(createToolPreset);
const updateMock = vi.mocked(updateToolPreset);
const deleteMock = vi.mocked(deleteToolPreset);

function preset(overrides: Partial<ToolPreset> = {}): ToolPreset {
  return {
    id: "p1",
    toolId: "compress",
    name: "Blog",
    settings: { quality: 42 },
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

function Harness() {
  const [settings, setSettings] = useState<Record<string, unknown>>({ quality: 75 });
  const { applyKey } = useToolPresetBridge("compress", settings, setSettings);
  return (
    <output data-testid="current" key={applyKey}>
      {JSON.stringify(settings)}
    </output>
  );
}

function renderBar() {
  return render(
    <ToolPresetProvider>
      <ToolPresetsBar />
      <Harness />
    </ToolPresetProvider>,
  );
}

async function openBar() {
  fireEvent.click(await screen.findByText("Presets"));
}

beforeEach(() => {
  listMock.mockResolvedValue([]);
  createMock.mockReset();
  updateMock.mockReset();
  deleteMock.mockReset();
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("ToolPresetsBar", () => {
  it("renders nothing when the tool has not registered a settings bridge", () => {
    render(
      <ToolPresetProvider>
        <ToolPresetsBar />
      </ToolPresetProvider>,
    );
    expect(screen.queryByTestId("tool-presets-bar")).toBeNull();
  });

  it("saves the current settings under a default name", async () => {
    createMock.mockResolvedValue(preset({ name: "Preset 1" }));
    renderBar();

    fireEvent.click(await screen.findByText("Presets"));
    fireEvent.click(screen.getByTestId("tool-presets-save"));

    await waitFor(() => {
      expect(createMock).toHaveBeenCalledWith("compress", "Preset 1", { quality: 75 });
    });
    expect(await screen.findByTestId("tool-presets-load")).toBeDefined();
    expect(screen.getByTestId("tool-presets-load").textContent).toBe("Preset 1");
    expect(listMock).toHaveBeenCalledWith("compress");
  });

  it("loads a preset through the tool's own settings state", async () => {
    listMock.mockResolvedValue([preset()]);
    renderBar();
    await openBar();

    fireEvent.click(await screen.findByText("Blog"));
    expect(screen.getByTestId("current").textContent).toBe(JSON.stringify({ quality: 42 }));
  });

  it("renames a preset inline", async () => {
    listMock.mockResolvedValue([preset()]);
    updateMock.mockResolvedValue(preset({ name: "Blog hero" }));
    renderBar();
    await openBar();

    fireEvent.click(await screen.findByTestId("tool-presets-rename"));
    const input = screen.getByTestId("tool-presets-rename-input");
    fireEvent.change(input, { target: { value: "Blog hero" } });
    fireEvent.click(screen.getByTestId("tool-presets-rename-confirm"));

    await waitFor(() => {
      expect(updateMock).toHaveBeenCalledWith("p1", { name: "Blog hero" });
    });
    expect((await screen.findByTestId("tool-presets-load")).textContent).toBe("Blog hero");
  });

  it("deletes a preset only after the confirmation", async () => {
    listMock.mockResolvedValue([preset()]);
    deleteMock.mockResolvedValue();
    renderBar();
    await openBar();

    fireEvent.click(await screen.findByTestId("tool-presets-delete"));
    expect(deleteMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("tool-presets-delete-confirm"));

    await waitFor(() => {
      expect(deleteMock).toHaveBeenCalledWith("p1");
    });
    await waitFor(() => {
      expect(screen.queryByTestId("tool-presets-load")).toBeNull();
    });
  });

  it("explains a duplicate name instead of the generic save failure", async () => {
    createMock.mockRejectedValue(new ToolPresetRequestError("taken", 409, "PRESET_NAME_TAKEN"));
    renderBar();

    fireEvent.click(await screen.findByText("Presets"));
    fireEvent.click(screen.getByTestId("tool-presets-save"));

    expect((await screen.findByRole("alert")).textContent).toBe(
      "A preset with that name already exists.",
    );
  });

  it("shows an empty state when the tool has no presets", async () => {
    renderBar();
    fireEvent.click(await screen.findByText("Presets"));
    expect(await screen.findByText("No presets saved for this tool yet.")).toBeDefined();
  });
});
