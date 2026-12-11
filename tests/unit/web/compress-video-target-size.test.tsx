// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const processor = {
  processFiles: vi.fn(),
  processAllFiles: vi.fn(),
  processing: false,
  error: null,
  progress: { phase: "idle", stage: null, percent: 0, elapsed: 0 },
};

vi.mock("@/hooks/use-tool-processor", () => ({
  useToolProcessor: () => processor,
}));

import { CompressVideoSettings } from "@/components/tools/compress-video-settings";
import { useFileStore } from "@/stores/file-store";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function loadVideo() {
  useFileStore.getState().reset();
  useFileStore
    .getState()
    .setFiles([new File([new ArrayBuffer(8)], "clip.mp4", { type: "video/mp4" })]);
}

describe("CompressVideoSettings quality mode (#1060)", () => {
  beforeEach(loadVideo);

  it("submits the existing quality settings unchanged", () => {
    render(<CompressVideoSettings />);

    fireEvent.click(screen.getByTestId("compress-video-submit"));

    expect(processor.processFiles).toHaveBeenCalledWith(expect.anything(), {
      mode: "quality",
      quality: "balanced",
      resolution: "original",
    });
  });

  it("still shows the compression level picker", () => {
    render(<CompressVideoSettings />);

    expect(screen.getByLabelText("Compression")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Discord (10 MB)" })).toBeNull();
  });
});

describe("CompressVideoSettings target-size mode (#1060)", () => {
  beforeEach(loadVideo);

  it("sends a platform preset as its decimal KB budget", () => {
    render(<CompressVideoSettings />);

    fireEvent.click(screen.getByRole("button", { name: "Target size" }));
    fireEvent.click(screen.getByRole("button", { name: "Discord (10 MB)" }));
    fireEvent.click(screen.getByTestId("compress-video-submit"));

    expect(processor.processFiles).toHaveBeenCalledWith(expect.anything(), {
      mode: "targetSize",
      quality: "balanced",
      resolution: "original",
      targetSizeKb: 10_000,
    });
  });

  it("offers WhatsApp and email presets at their real caps", () => {
    render(<CompressVideoSettings />);
    fireEvent.click(screen.getByRole("button", { name: "Target size" }));

    expect(screen.getByRole("button", { name: "WhatsApp (16 MB)" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Email (25 MB)" })).toBeTruthy();
  });

  it("takes a custom size in MB", () => {
    render(<CompressVideoSettings />);

    fireEvent.click(screen.getByRole("button", { name: "Target size" }));
    fireEvent.change(screen.getByLabelText("Target size"), { target: { value: "5" } });
    fireEvent.click(screen.getByTestId("compress-video-submit"));

    expect(processor.processFiles).toHaveBeenCalledWith(expect.anything(), {
      mode: "targetSize",
      quality: "balanced",
      resolution: "original",
      targetSizeKb: 5000,
    });
  });

  it("disables Compress and says why until a size is typed", () => {
    render(<CompressVideoSettings />);

    fireEvent.click(screen.getByRole("button", { name: "Target size" }));

    expect(screen.getByTestId("compress-video-submit")).toBeDisabled();
    expect(screen.getByTestId("compress-video-submit-reason").textContent).toBe(
      "Enter a target size",
    );
  });

  it("reports what a completed target run ended up at", () => {
    useFileStore.getState().updateEntry(0, {
      status: "completed",
      processedUrl: "blob:result",
      processedSize: 90_000,
      resultNotes: { targetKb: 100, targetMet: true },
    });
    useFileStore.getState().setSelectedIndex(0);

    render(<CompressVideoSettings />);

    expect(screen.getByTestId("compress-video-target-met").textContent).toBe(
      "Reached your 100 KB target (result: 90 KB).",
    );
  });
});
