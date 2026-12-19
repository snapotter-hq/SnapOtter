// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UpscaleVideoSettings } from "@/components/tools/upscale-video-settings";
import { useFeaturesStore } from "@/stores/features-store";
import { useFileStore } from "@/stores/file-store";

const processor = vi.hoisted(() => ({
  processFiles: vi.fn(),
  processAllFiles: vi.fn(),
}));

vi.mock("@/lib/api", () => ({
  apiGet: vi.fn(() => Promise.resolve({ preferences: {} })),
  apiPut: vi.fn(() => Promise.resolve({ ok: true })),
}));

vi.mock("@/hooks/use-tool-processor", () => ({
  useToolProcessor: () => ({
    ...processor,
    processing: false,
    error: null,
    progress: { phase: "idle", percent: 0, elapsed: 0 },
  }),
}));

afterEach(cleanup);

beforeEach(() => {
  processor.processFiles.mockReset();
  processor.processAllFiles.mockReset();
  useFeaturesStore.setState({ loaded: true, upscaleCpuMaxMp: null });
  useFileStore.setState({ files: [new File(["x"], "clip.mp4", { type: "video/mp4" })] });
});

describe("UpscaleVideoSettings GPU gate (#1097)", () => {
  it("says a GPU is needed and blocks the run when the server reports no GPU", () => {
    useFeaturesStore.setState({ upscaleCpuMaxMp: 4 });
    render(<UpscaleVideoSettings />);

    expect(screen.getByTestId("upscale-video-no-gpu").textContent).toMatch(/needs a GPU/);
    const submit = screen.getByTestId("upscale-video-submit") as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    fireEvent.click(submit);
    expect(processor.processFiles).not.toHaveBeenCalled();
  });

  it("counts a CPU ceiling of 0 (no cap) as no GPU too", () => {
    useFeaturesStore.setState({ upscaleCpuMaxMp: 0 });
    render(<UpscaleVideoSettings />);
    expect(screen.getByTestId("upscale-video-no-gpu")).toBeTruthy();
  });

  it("runs with the chosen scale when a GPU may be available", () => {
    render(<UpscaleVideoSettings />);

    expect(screen.queryByTestId("upscale-video-no-gpu")).toBeNull();
    fireEvent.change(screen.getByLabelText(/upscale factor/i), { target: { value: "4" } });
    fireEvent.click(screen.getByTestId("upscale-video-submit"));
    expect(processor.processFiles).toHaveBeenCalledTimes(1);
    expect(processor.processFiles.mock.calls[0][1]).toEqual({ scale: 4 });
  });
});
