// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const processor = {
  processFiles: vi.fn(),
  processAllFiles: vi.fn(),
  processing: false,
  error: null,
  progress: { phase: "idle", stage: null, percent: 0, elapsed: 0 },
  downloadUrl: null as string | null,
  resultPayload: null as Record<string, unknown> | null,
};

vi.mock("@/hooks/use-tool-processor", () => ({
  useToolProcessor: () => processor,
}));

import { ExtractPdfImagesSettings } from "@/components/tools/extract-pdf-images-settings";
import { useFileStore } from "@/stores/file-store";

const pdf = (name: string) => new File([new Uint8Array(10)], name, { type: "application/pdf" });

beforeEach(() => {
  processor.processFiles.mockClear();
  processor.processAllFiles.mockClear();
  processor.downloadUrl = null;
  processor.resultPayload = null;
  useFileStore.setState({ files: [pdf("a.pdf")] } as never);
});

afterEach(() => {
  cleanup();
});

describe("extract-pdf-images settings", () => {
  it("sends the defaults for a single PDF", () => {
    render(<ExtractPdfImagesSettings />);
    fireEvent.click(screen.getByTestId("extract-pdf-images-submit"));
    expect(processor.processFiles).toHaveBeenCalledWith(expect.any(Array), {
      pages: "all",
      minSize: 0,
      format: "original",
    });
  });

  it("sends the page range, minimum size and format the panel shows", () => {
    render(<ExtractPdfImagesSettings />);
    fireEvent.change(screen.getByLabelText(/Pages/), { target: { value: "2-3" } });
    fireEvent.change(screen.getByLabelText(/Minimum size/), { target: { value: "64" } });
    fireEvent.change(screen.getByLabelText(/Output format/), { target: { value: "png" } });
    fireEvent.click(screen.getByTestId("extract-pdf-images-submit"));
    expect(processor.processFiles).toHaveBeenCalledWith(expect.any(Array), {
      pages: "2-3",
      minSize: 64,
      format: "png",
    });
  });

  it("falls back to all pages when the range is cleared", () => {
    render(<ExtractPdfImagesSettings />);
    fireEvent.change(screen.getByLabelText(/Pages/), { target: { value: "  " } });
    fireEvent.click(screen.getByTestId("extract-pdf-images-submit"));
    expect(processor.processFiles).toHaveBeenCalledWith(expect.any(Array), {
      pages: "all",
      minSize: 0,
      format: "original",
    });
  });

  it("batches several PDFs through one request", () => {
    useFileStore.setState({ files: [pdf("a.pdf"), pdf("b.pdf")] } as never);
    render(<ExtractPdfImagesSettings />);
    fireEvent.click(screen.getByTestId("extract-pdf-images-submit"));
    expect(processor.processAllFiles).toHaveBeenCalledWith(
      expect.any(Array),
      expect.objectContaining({ pages: "all" }),
    );
    expect(processor.processFiles).not.toHaveBeenCalled();
  });

  it("reports what the run extracted and skipped", () => {
    processor.downloadUrl = "/api/v1/download/job/out.zip";
    processor.resultPayload = { count: 3, skippedSmall: 2, skippedLarge: 0 };
    render(<ExtractPdfImagesSettings />);
    expect(screen.getByText("3 images extracted")).toBeTruthy();
    expect(screen.getByText("2 smaller images skipped")).toBeTruthy();
  });
});
