// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";

import { en } from "@snapotter/shared";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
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

import { PdfToExcelControls, PdfToExcelSettings } from "@/components/tools/pdf-to-excel-settings";
import { I18nProvider } from "@/contexts/i18n-context";
import { useFileStore } from "@/stores/file-store";

const s = en.toolSettings["pdf-to-excel"];

function renderPanel() {
  return render(
    <MemoryRouter initialEntries={["/pdf/pdf-to-excel"]}>
      <I18nProvider>
        <PdfToExcelSettings />
      </I18nProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  processor.processFiles.mockClear();
  processor.processAllFiles.mockClear();
  useFileStore.setState({
    files: [new File([new Uint8Array(10)], "statement.pdf", { type: "application/pdf" })],
    currentEntry: undefined,
  } as never);
});

afterEach(() => {
  cleanup();
});

describe("pdf-to-excel settings", () => {
  it("sends tables mode, xlsx and every page by default", () => {
    renderPanel();
    fireEvent.click(screen.getByTestId("pdf-to-excel-submit"));
    expect(processor.processFiles).toHaveBeenCalledWith(expect.any(Array), {
      mode: "tables",
      output: "xlsx",
      pages: "",
    });
  });

  it("switches to text mode and spells out what each mode does", () => {
    renderPanel();
    expect(screen.getByText(s.modeTablesHint)).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("pte-mode-text"));
    expect(screen.getByText(s.modeTextHint)).toBeInTheDocument();
    expect(screen.getByTestId("pte-mode-text")).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(screen.getByTestId("pdf-to-excel-submit"));
    expect(processor.processFiles).toHaveBeenCalledWith(expect.any(Array), {
      mode: "text",
      output: "xlsx",
      pages: "",
    });
  });

  it("sends csv output and a page range", () => {
    renderPanel();
    fireEvent.change(screen.getByTestId("pte-output"), { target: { value: "csv" } });
    fireEvent.change(screen.getByTestId("pte-pages"), { target: { value: "1-3, 5" } });
    fireEvent.click(screen.getByTestId("pdf-to-excel-submit"));

    expect(processor.processFiles).toHaveBeenCalledWith(expect.any(Array), {
      mode: "tables",
      output: "csv",
      pages: "1-3, 5",
    });
  });

  it("batches when several files are selected", () => {
    useFileStore.setState({
      files: [
        new File([new Uint8Array(10)], "a.pdf", { type: "application/pdf" }),
        new File([new Uint8Array(10)], "b.pdf", { type: "application/pdf" }),
      ],
    } as never);
    renderPanel();
    fireEvent.click(screen.getByTestId("pdf-to-excel-submit"));
    expect(processor.processAllFiles).toHaveBeenCalledTimes(1);
  });

  it("reports the pages that had no text from the result notes", () => {
    useFileStore.setState({
      currentEntry: {
        status: "completed",
        resultNotes: { scannedPages: { count: 2, total: 5 } },
      },
    } as never);
    renderPanel();
    expect(screen.getByTestId("pdf-to-excel-scanned-pages")).toHaveTextContent(
      "2 of 5 pages had no text",
    );
  });

  it("restores a saved pipeline step in its controls", () => {
    const onChange = vi.fn();
    render(
      <MemoryRouter initialEntries={["/pdf/pdf-to-excel"]}>
        <I18nProvider>
          <PdfToExcelControls
            settings={{ mode: "text", output: "csv", pages: "2" }}
            onChange={onChange}
          />
        </I18nProvider>
      </MemoryRouter>,
    );
    expect(screen.getByTestId("ptec-mode-text")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("ptec-output")).toHaveValue("csv");
    expect(screen.getByTestId("ptec-pages")).toHaveValue("2");
    expect(onChange).toHaveBeenLastCalledWith({ mode: "text", output: "csv", pages: "2" });
  });
});
