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

import { DocumentScannerSettings } from "@/components/tools/document-scanner-settings";
import { I18nProvider } from "@/contexts/i18n-context";
import { useFileStore } from "@/stores/file-store";

const file = () => new File(["input"], "page.jpg", { type: "image/jpeg" });

function renderPanel() {
  return render(
    <I18nProvider>
      <DocumentScannerSettings />
    </I18nProvider>,
  );
}

function submit() {
  fireEvent.click(screen.getByTestId("document-scanner-submit"));
}

beforeEach(() => {
  useFileStore.setState({ files: [file()], processing: false, error: null });
});

afterEach(() => {
  cleanup();
  useFileStore.setState({ files: [], processing: false, error: null });
  vi.clearAllMocks();
});

describe("document scanner settings", () => {
  it("runs auto edge detection with only the output mode", () => {
    renderPanel();
    submit();
    expect(processFiles).toHaveBeenCalledWith([expect.any(File)], { mode: "color" });
  });

  it("sends the chosen output mode", () => {
    renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "Grayscale" }));
    submit();
    expect(processFiles).toHaveBeenCalledWith([expect.any(File)], { mode: "grayscale" });

    fireEvent.click(screen.getByRole("button", { name: "Black & white" }));
    submit();
    expect(processFiles).toHaveBeenLastCalledWith([expect.any(File)], { mode: "black-white" });
  });

  it("shows the four corners only when auto detection is off, and sends them", () => {
    renderPanel();
    expect(screen.queryByLabelText(/Top left/)).toBeNull();
    fireEvent.click(screen.getByRole("checkbox", { name: /Detect page edges automatically/ }));
    expect(screen.getByText("Top left")).toBeInTheDocument();
    expect(screen.getByText("Bottom right")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("X", { selector: "#scan-corner-0-x" }), {
      target: { value: "4" },
    });
    submit();
    const [, settings] = processFiles.mock.calls[0];
    expect(settings.mode).toBe("color");
    expect(settings.corners).toEqual([
      { x: 4, y: 2 },
      { x: 98, y: 2 },
      { x: 98, y: 98 },
      { x: 2, y: 98 },
    ]);
  });

  it("scans a batch with the same settings", () => {
    useFileStore.setState({ files: [file(), file()] });
    renderPanel();
    expect(screen.getByText("Scan 2 documents")).toBeInTheDocument();
    submit();
    expect(processAllFiles).toHaveBeenCalledWith([expect.any(File), expect.any(File)], {
      mode: "color",
    });
  });
});
