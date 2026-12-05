// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Suspense } from "react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const processor = {
  processFiles: vi.fn(),
  processAllFiles: vi.fn(),
  processing: false,
  error: null,
  progress: { phase: "idle", stage: null, percent: 0, elapsed: 0 },
};
const processorToolIds: string[] = [];

vi.mock("@/hooks/use-tool-processor", () => ({
  useToolProcessor: (toolId: string) => {
    processorToolIds.push(toolId);
    return processor;
  },
}));

import { getToolRegistryEntry } from "@/lib/tool-registry";
import { useFileStore } from "@/stores/file-store";

const GIF_PRESETS = ["mp4-to-gif", "mov-to-gif", "mkv-to-gif", "avi-to-gif"];

function renderPreset(toolId: string) {
  const Settings = getToolRegistryEntry(toolId)?.Settings;
  if (!Settings) throw new Error(`No registry entry for ${toolId}`);
  return render(
    <MemoryRouter initialEntries={[`/video/${toolId}`]}>
      <Suspense fallback={null}>
        <Routes>
          <Route path="/:section/:toolId" element={<Settings />} />
        </Routes>
      </Suspense>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  processor.processFiles.mockClear();
  processor.processAllFiles.mockClear();
  processorToolIds.length = 0;
  useFileStore.getState().reset();
  useFileStore
    .getState()
    .setFiles([new File([new ArrayBuffer(64)], "clip.mp4", { type: "video/mp4" })]);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

// #5592: #4467 let the container-to-GIF presets accept fps, width, startS and
// durationS, but the preset pages rendered no controls, so every run kept the
// base defaults. The preset registry must expose the same controls as the
// video-to-gif base tool.
describe("GIF preset settings controls (issue #5592)", () => {
  it.each(GIF_PRESETS)("renders the video-to-gif controls for %s", async (toolId) => {
    renderPreset(toolId);

    expect(await screen.findByLabelText("Frames per second")).toBeTruthy();
    expect(screen.getByLabelText("Width (px)")).toBeTruthy();
    expect(screen.getByLabelText("Start (seconds)")).toBeTruthy();
    expect(screen.getByLabelText("Duration (seconds)")).toBeTruthy();
    expect(processorToolIds).toContain(toolId);
  });

  it("submits the edited fps, width, start and duration as the settings payload", async () => {
    renderPreset("mp4-to-gif");

    fireEvent.change(await screen.findByLabelText("Frames per second"), {
      target: { value: "8" },
    });
    fireEvent.change(screen.getByLabelText("Width (px)"), { target: { value: "320" } });
    fireEvent.change(screen.getByLabelText("Start (seconds)"), { target: { value: "2.5" } });
    fireEvent.change(screen.getByLabelText("Duration (seconds)"), { target: { value: "3" } });
    fireEvent.click(screen.getByTestId("preset-submit"));

    expect(processor.processFiles).toHaveBeenCalledWith(expect.any(Array), {
      fps: 8,
      width: 320,
      startS: 2.5,
      durationS: 3,
    });
  });
});
