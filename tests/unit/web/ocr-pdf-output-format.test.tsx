// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";
import type { FeatureBundleState } from "@snapotter/shared";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const useAuth = vi.hoisted(() => vi.fn());
const processFiles = vi.hoisted(() => vi.fn());
const processAllFiles = vi.hoisted(() => vi.fn());

vi.mock("@/hooks/use-auth", () => ({ useAuth }));
vi.mock("@/hooks/use-tool-processor", () => ({
  useToolProcessor: () => ({
    processFiles,
    processAllFiles,
    processing: false,
    error: null,
    downloadUrl: null,
    progress: null,
  }),
}));

import { OcrPdfSettings } from "@/components/tools/ocr-pdf-settings";
import { ocrPdfResultName } from "@/components/tools/ocr-pdf-view";
import { useFeaturesStore } from "@/stores/features-store";
import { useFileStore } from "@/stores/file-store";

function ocrBundle(
  availableQualities: NonNullable<FeatureBundleState["availableQualities"]>,
): FeatureBundleState {
  return {
    id: "ocr",
    name: "OCR",
    description: "Accurate local OCR",
    status: availableQualities.length > 1 ? "installed" : "not_installed",
    installedVersion: availableQualities.length > 1 ? "2.4.0" : null,
    estimatedSize: "300 MB",
    downloadBytes: 293_502_277,
    missingDownloadBytes: 0,
    compatibility: "compatible",
    compatibilityReason: "descriptor-missing",
    selectedTarget: "linux-amd64-cpu-py312",
    healthyGeneration: null,
    availableQualities,
    enablesTools: ["ocr", "ocr-pdf"],
    progress: null,
    error: null,
  };
}

beforeEach(() => {
  useAuth.mockReturnValue({ hasPermission: () => true });
  useFeaturesStore.setState({
    bundles: [ocrBundle(["fast", "balanced", "best"])],
    loaded: true,
    loadError: false,
    installing: {},
    errors: {},
    queued: [],
    installAllActive: false,
    installBundle: vi.fn(),
  });
  useFileStore.setState({
    files: [new File(["%PDF"], "scan.pdf", { type: "application/pdf" })],
    processing: false,
    error: null,
  });
});

afterEach(() => {
  cleanup();
  useFileStore.setState({ files: [], processing: false, error: null });
  vi.clearAllMocks();
});

describe("PDF OCR output format", () => {
  it("sends the searchable-PDF format with the Fast tier", () => {
    render(<OcrPdfSettings />);

    fireEvent.change(screen.getByLabelText("Language"), { target: { value: "en" } });
    fireEvent.click(screen.getByRole("button", { name: "Fast" }));
    const output = screen.getByLabelText("Output");
    expect(screen.getByRole("option", { name: "Plain text (.txt)" })).toBeEnabled();
    expect(screen.getByRole("option", { name: "Searchable PDF" })).toBeEnabled();

    fireEvent.change(output, { target: { value: "pdf" } });
    expect(output).toHaveValue("pdf");

    fireEvent.click(screen.getByRole("button", { name: "Create Searchable PDF" }));

    expect(processFiles).toHaveBeenCalledWith(
      expect.any(Array),
      expect.objectContaining({ quality: "fast", outputFormat: "pdf" }),
    );
  });

  it("keeps the plain-text default", () => {
    render(<OcrPdfSettings />);

    fireEvent.change(screen.getByLabelText("Language"), { target: { value: "en" } });
    fireEvent.click(screen.getByRole("button", { name: "Fast" }));
    fireEvent.click(screen.getByRole("button", { name: "Extract Text" }));

    expect(processFiles).toHaveBeenCalledWith(
      expect.any(Array),
      expect.objectContaining({ outputFormat: "text" }),
    );
  });

  it("keeps the searchable-PDF option on an accurate tier", () => {
    render(<OcrPdfSettings />);

    fireEvent.change(screen.getByLabelText("Language"), { target: { value: "en" } });
    fireEvent.click(screen.getByRole("button", { name: "Balanced" }));
    const output = screen.getByLabelText("Output");
    expect(screen.getByRole("option", { name: "Searchable PDF" })).toBeEnabled();

    fireEvent.change(output, { target: { value: "pdf" } });
    expect(output).toHaveValue("pdf");

    fireEvent.click(screen.getByRole("button", { name: "Create Searchable PDF" }));

    expect(processFiles).toHaveBeenCalledWith(
      expect.any(Array),
      expect.objectContaining({ quality: "balanced", outputFormat: "pdf" }),
    );
  });
});

describe("ocrPdfResultName", () => {
  it("prefers the recorded batch filename", () => {
    expect(ocrPdfResultName("scan_ocr.pdf", "blob:abc-123")).toBe("scan_ocr.pdf");
  });

  it("reads the worker filename from a single run's download URL", () => {
    expect(ocrPdfResultName(null, "/api/v1/download/job-1/scan%20copy_ocr.pdf")).toBe(
      "scan copy_ocr.pdf",
    );
  });

  it("ignores query strings and blob URLs", () => {
    expect(ocrPdfResultName(null, "/api/v1/download/job-1/scan_ocr.txt?inline=1")).toBe(
      "scan_ocr.txt",
    );
    expect(ocrPdfResultName(null, "blob:text")).not.toMatch(/\.pdf$/iu);
  });

  it("returns an empty name when there is no result", () => {
    expect(ocrPdfResultName(null, null)).toBe("");
  });
});
