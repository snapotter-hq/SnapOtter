// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const processor = vi.hoisted(() => ({ processFiles: vi.fn(), processAllFiles: vi.fn() }));

vi.mock("@/hooks/use-tool-processor", () => ({
  useToolProcessor: () => ({
    processFiles: processor.processFiles,
    processAllFiles: processor.processAllFiles,
    processing: false,
    error: null,
    warning: null,
    downloadUrl: null,
    progress: { phase: "idle", percent: 0, stage: "", elapsed: 0 },
  }),
}));

import { TranscribeAudioSettings } from "@/components/tools/transcribe-audio-settings";
import { useFileStore } from "@/stores/file-store";
import { stubBlobUrls } from "../../helpers/jsdom-globals.js";

beforeEach(() => {
  stubBlobUrls();
  useFileStore.getState().setFiles([new File(["x"], "tone.wav", { type: "audio/wav" })]);
});

afterEach(() => {
  cleanup();
  processor.processFiles.mockReset();
  processor.processAllFiles.mockReset();
  useFileStore.getState().setFiles([]);
  vi.unstubAllGlobals();
});

// Issue #4618: the model size used to be fixed to small on the server. The
// setting has to reach the request, and small stays the default.
describe("transcribe-audio model setting", () => {
  it("sends the default small model", () => {
    render(<TranscribeAudioSettings />);

    fireEvent.click(screen.getByRole("button", { name: "Transcribe" }));

    expect(processor.processFiles).toHaveBeenCalledWith(expect.any(Array), {
      language: "auto",
      model: "small",
      outputFormat: "txt",
    });
  });

  it("sends a larger model when the operator picks one", () => {
    render(<TranscribeAudioSettings />);

    fireEvent.change(screen.getByTestId("transcribe-audio-model"), {
      target: { value: "medium" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Transcribe" }));

    expect(processor.processFiles).toHaveBeenCalledWith(
      expect.any(Array),
      expect.objectContaining({ model: "medium" }),
    );
  });
});
