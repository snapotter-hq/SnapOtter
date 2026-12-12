// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const processFiles = vi.hoisted(() => vi.fn());
const processAllFiles = vi.hoisted(() => vi.fn());

vi.mock("@/hooks/use-tool-processor", () => ({
  useToolProcessor: () => ({
    processFiles,
    processAllFiles,
    processing: false,
    error: null,
    downloadUrl: null,
    progress: { phase: "idle", percent: 0, elapsed: 0 },
  }),
}));

import { MultiPhotoExtractSettings } from "@/components/tools/multi-photo-extract-settings";
import { I18nProvider } from "@/contexts/i18n-context";
import { useFileStore } from "@/stores/file-store";

const file = () => new File(["input"], "page.jpg", { type: "image/jpeg" });

function renderPanel() {
  return render(
    <I18nProvider>
      <MultiPhotoExtractSettings />
    </I18nProvider>,
  );
}

function submit() {
  fireEvent.click(screen.getByTestId("multi-photo-extract-submit"));
}

beforeEach(() => {
  useFileStore.setState({ files: [file()], processing: false, error: null });
});

afterEach(() => {
  cleanup();
  useFileStore.setState({ files: [], processing: false, error: null });
  vi.clearAllMocks();
});

describe("multi-photo extract settings", () => {
  it("sends sensible detection defaults with PNG output", () => {
    renderPanel();
    submit();
    expect(processFiles).toHaveBeenCalledWith([expect.any(File)], {
      backgroundTolerance: 28,
      minArea: 1,
      maxPhotos: 20,
      padding: 0,
      outputFormat: "png",
    });
  });

  it("sends the chosen quality only for lossy formats", () => {
    renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "JPG" }));
    fireEvent.change(screen.getByRole("slider", { name: /Quality/ }), {
      target: { value: "70" },
    });
    submit();
    expect(processFiles).toHaveBeenCalledWith([expect.any(File)], {
      backgroundTolerance: 28,
      minArea: 1,
      maxPhotos: 20,
      padding: 0,
      outputFormat: "jpg",
      quality: 70,
    });
  });

  it("sends tuned detection thresholds", () => {
    renderPanel();
    fireEvent.change(screen.getByLabelText("Background threshold"), {
      target: { value: "45" },
    });
    fireEvent.change(screen.getByLabelText("Minimum photo size (% of page)"), {
      target: { value: "3.5" },
    });
    fireEvent.change(screen.getByLabelText("Maximum photos"), { target: { value: "6" } });
    fireEvent.change(screen.getByLabelText("Padding (px)"), { target: { value: "12" } });
    submit();
    expect(processFiles).toHaveBeenCalledWith([expect.any(File)], {
      backgroundTolerance: 45,
      minArea: 3.5,
      maxPhotos: 6,
      padding: 12,
      outputFormat: "png",
    });
  });

  it("runs a batch of pages with the same settings", () => {
    useFileStore.setState({ files: [file(), file()] });
    renderPanel();
    expect(screen.getByText("Extract from 2 pages")).toBeInTheDocument();
    submit();
    expect(processAllFiles).toHaveBeenCalledWith([expect.any(File), expect.any(File)], {
      backgroundTolerance: 28,
      minArea: 1,
      maxPhotos: 20,
      padding: 0,
      outputFormat: "png",
    });
  });
});
