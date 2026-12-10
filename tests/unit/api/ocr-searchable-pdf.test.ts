import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  qpdfAssemblePages: vi.fn(),
}));

vi.mock("@snapotter/doc-engine", () => ({
  qpdfAssemblePages: mocks.qpdfAssemblePages,
}));

import { assembleSearchablePdf } from "../../../apps/api/src/lib/ocr-searchable-pdf.js";

beforeEach(() => {
  mocks.qpdfAssemblePages.mockReset();
  mocks.qpdfAssemblePages.mockResolvedValue(undefined);
});

describe("assembleSearchablePdf", () => {
  it("copies one single-page document per OCR page, in page order", async () => {
    await assembleSearchablePdf(
      [
        { page: 3, path: "/tmp/ocr-page-3.pdf" },
        { page: 1, path: "/tmp/ocr-page-1.pdf" },
      ],
      "/tmp/out.pdf",
    );

    expect(mocks.qpdfAssemblePages).toHaveBeenCalledWith(
      ["/tmp/ocr-page-1.pdf", "/tmp/ocr-page-3.pdf"],
      [
        { doc: 0, page: 1 },
        { doc: 1, page: 1 },
      ],
      "/tmp/out.pdf",
      { signal: undefined },
    );
  });

  it("handles a selection of one page", async () => {
    await assembleSearchablePdf([{ page: 2, path: "/tmp/ocr-page-2.pdf" }], "/tmp/out.pdf");

    expect(mocks.qpdfAssemblePages).toHaveBeenCalledWith(
      ["/tmp/ocr-page-2.pdf"],
      [{ doc: 0, page: 1 }],
      "/tmp/out.pdf",
      { signal: undefined },
    );
  });

  it("forwards the job's abort signal", async () => {
    const controller = new AbortController();

    await assembleSearchablePdf([{ page: 1, path: "/tmp/ocr-page-1.pdf" }], "/tmp/out.pdf", {
      signal: controller.signal,
    });

    expect(mocks.qpdfAssemblePages).toHaveBeenCalledWith(
      expect.any(Array),
      expect.any(Array),
      "/tmp/out.pdf",
      { signal: controller.signal },
    );
  });

  it("refuses an empty page list", async () => {
    await expect(assembleSearchablePdf([], "/tmp/out.pdf")).rejects.toThrow(
      "Searchable PDF has no OCR pages to assemble",
    );
    expect(mocks.qpdfAssemblePages).not.toHaveBeenCalled();
  });
});
