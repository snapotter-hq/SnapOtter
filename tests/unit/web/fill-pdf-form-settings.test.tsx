// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { processor, getDocument } = vi.hoisted(() => ({
  processor: {
    processFiles: vi.fn(),
    processAllFiles: vi.fn(),
    processing: false,
    error: null,
    progress: { phase: "idle", stage: null, percent: 0, elapsed: 0 },
  },
  getDocument: vi.fn(),
}));

vi.mock("pdfjs-dist", () => ({ GlobalWorkerOptions: {}, getDocument }));
vi.mock("@/hooks/use-tool-processor", () => ({ useToolProcessor: () => processor }));

import { FillPdfFormSettings } from "@/components/tools/fill-pdf-form-settings";
import { useFileStore } from "@/stores/file-store";

function pdfFile(name = "form.pdf") {
  const file = new File(["%PDF-1.4"], name, { type: "application/pdf" });
  file.arrayBuffer = async () => new ArrayBuffer(8);
  return file;
}

function mockPdf(pages: unknown[][]) {
  getDocument.mockImplementation(() => {
    const doc = {
      numPages: pages.length,
      getPage: async (pageNumber: number) => ({
        getAnnotations: async () => pages[pageNumber - 1] ?? [],
      }),
      loadingTask: { destroy: vi.fn() },
    };
    return { promise: Promise.resolve(doc), destroy: vi.fn() };
  });
}

function widget(overrides: Record<string, unknown>) {
  return { subtype: "Widget", ...overrides };
}

beforeEach(() => {
  processor.processFiles.mockClear();
  getDocument.mockReset();
  useFileStore.getState().setFiles([pdfFile()]);
});

afterEach(() => {
  cleanup();
  useFileStore.getState().setFiles([]);
});

describe("FillPdfFormSettings", () => {
  it("renders an input for each detected field and sends the values", async () => {
    mockPdf([
      [
        widget({ fieldName: "full_name", fieldType: "Tx", fieldValue: "" }),
        widget({
          fieldName: "subscribed",
          fieldType: "Btn",
          checkBox: true,
          fieldValue: "Off",
          exportValue: "Yes",
        }),
        widget({
          fieldName: "plan",
          fieldType: "Ch",
          fieldValue: ["Free"],
          options: [
            { exportValue: "Free", displayValue: "Free" },
            { exportValue: "Pro", displayValue: "Pro" },
          ],
        }),
      ],
    ]);

    render(<FillPdfFormSettings />);

    const name = (await screen.findByTestId("fill-pdf-form-0-full_name")) as HTMLInputElement;
    fireEvent.change(name, { target: { value: "Jane Doe" } });
    fireEvent.click(screen.getByTestId("fill-pdf-form-0-subscribed"));
    fireEvent.change(screen.getByTestId("fill-pdf-form-0-plan"), {
      target: { value: "Pro" },
    });
    fireEvent.click(screen.getByTestId("fill-pdf-form-submit"));

    expect(processor.processFiles).toHaveBeenCalledWith([expect.any(File)], {
      fields: { full_name: "Jane Doe", subscribed: true, plan: "Pro" },
      flatten: true,
    });
  });

  it("drops the flatten flag when the user unchecks it", async () => {
    mockPdf([[widget({ fieldName: "full_name", fieldType: "Tx", fieldValue: "" })]]);

    render(<FillPdfFormSettings />);
    await screen.findByTestId("fill-pdf-form-0-full_name");
    fireEvent.click(screen.getByTestId("fill-pdf-form-flatten"));
    fireEvent.click(screen.getByTestId("fill-pdf-form-submit"));

    expect(processor.processFiles).toHaveBeenCalledWith([expect.any(File)], {
      fields: { full_name: "" },
      flatten: false,
    });
  });

  it("shows a plain message and no submit button when the PDF has no fields", async () => {
    mockPdf([[]]);

    render(<FillPdfFormSettings />);

    await waitFor(() => expect(screen.queryByTestId("fill-pdf-form-submit")).toBeNull());
    expect(screen.getByText("No fillable form fields found in this PDF.")).toBeTruthy();
  });

  it("tells the reader a scan cannot be filled instead of showing empty inputs", async () => {
    mockPdf([[]]);

    render(<FillPdfFormSettings />);

    await waitFor(() => expect(screen.queryByTestId("fill-pdf-form-submit")).toBeNull());
    expect(screen.getByText("Scans and XFA forms cannot be filled here.")).toBeTruthy();
  });

  it("shows a read error when pdf.js cannot parse the file", async () => {
    getDocument.mockImplementation(() => ({
      promise: Promise.reject(new Error("Invalid PDF structure")),
      destroy: vi.fn(),
    }));

    render(<FillPdfFormSettings />);

    await waitFor(() => expect(screen.getByText("Could not read this PDF.")).toBeTruthy());
    expect(screen.queryByTestId("fill-pdf-form-submit")).toBeNull();
  });

  it("points signature-only PDFs at the Sign PDF tool", async () => {
    mockPdf([[widget({ fieldName: "sig", fieldType: "Sig", readOnly: true })]]);

    render(<FillPdfFormSettings />);

    await waitFor(() => expect(screen.queryByTestId("fill-pdf-form-submit")).toBeNull());
    expect(
      screen.getByText("This PDF only has signature fields. Use Sign PDF to add a signature."),
    ).toBeTruthy();
  });
});
