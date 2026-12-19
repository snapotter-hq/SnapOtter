import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  qpdfAvailable: vi.fn(() => true),
  qpdfPageCount: vi.fn(),
}));

vi.mock("@snapotter/doc-engine", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@snapotter/doc-engine")>();
  return {
    ...actual,
    qpdfAvailable: mocks.qpdfAvailable,
    qpdfPageCount: mocks.qpdfPageCount,
  };
});

import { logger } from "../../../apps/api/src/lib/logger.js";
import {
  assertOcrPdfPageSelection,
  ocrPdfPagesSetting,
} from "../../../apps/api/src/lib/ocr-pdf-ingress.js";

beforeEach(() => {
  mocks.qpdfAvailable.mockReset();
  mocks.qpdfAvailable.mockReturnValue(true);
  mocks.qpdfPageCount.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("ocrPdfPagesSetting", () => {
  it.each([
    [{ pages: "1-3" }, "1-3"],
    [{}, "all"],
    [{ pages: "" }, "all"],
    [{ pages: 3 }, "all"],
    [null, "all"],
  ])("reads the pages selection from %j", (settings, expected) => {
    expect(ocrPdfPagesSetting(settings)).toBe(expected);
  });
});

describe("assertOcrPdfPageSelection", () => {
  it("accepts a selection inside the cap", async () => {
    mocks.qpdfPageCount.mockResolvedValue(3);

    await expect(assertOcrPdfPageSelection("/tmp/scan.pdf", "1-3")).resolves.toBeUndefined();
  });

  it("rejects a selection over the cap with the worker's code", async () => {
    mocks.qpdfPageCount.mockResolvedValue(96);

    await expect(assertOcrPdfPageSelection("/tmp/big.pdf", "1-51")).rejects.toMatchObject({
      name: "ToolInputError",
      code: "TOO_MANY_PAGES",
      message: "Too many pages for OCR (max 50), selection has 51",
    });
  });

  it("honors a lowered cap from the caller", async () => {
    mocks.qpdfPageCount.mockResolvedValue(12);

    await expect(
      assertOcrPdfPageSelection("/tmp/big.pdf", "1-12", { maxPages: 10 }),
    ).rejects.toMatchObject({
      code: "TOO_MANY_PAGES",
      message: "Too many pages for OCR (max 10), selection has 12",
    });
  });

  it("accepts more than 50 pages when the caller passes 0", async () => {
    mocks.qpdfPageCount.mockResolvedValue(80);

    await expect(
      assertOcrPdfPageSelection("/tmp/big.pdf", "all", { maxPages: 0 }),
    ).resolves.toBeUndefined();
  });

  it("leaves the cap to the worker when qpdf is unavailable", async () => {
    mocks.qpdfAvailable.mockReturnValue(false);

    await expect(assertOcrPdfPageSelection("/tmp/big.pdf", "1-51")).resolves.toBeUndefined();
    expect(mocks.qpdfPageCount).not.toHaveBeenCalled();
  });

  it("leaves the cap to the worker when the page-count probe fails", async () => {
    const probeError = new Error("qpdf exited 2");
    mocks.qpdfPageCount.mockRejectedValue(probeError);
    const warnSpy = vi.spyOn(logger, "warn").mockImplementation(() => {});

    await expect(assertOcrPdfPageSelection("/tmp/big.pdf", "1-51")).resolves.toBeUndefined();
    expect(warnSpy).toHaveBeenCalledWith(
      { err: probeError },
      "PDF OCR page-count probe failed; leaving the selection cap to the worker",
    );
  });

  it("rethrows an abort instead of warning about a failed probe", async () => {
    const controller = new AbortController();
    controller.abort();
    mocks.qpdfPageCount.mockRejectedValue(new Error("qpdf killed"));
    const warnSpy = vi.spyOn(logger, "warn").mockImplementation(() => {});

    await expect(
      assertOcrPdfPageSelection("/tmp/big.pdf", "1-51", { signal: controller.signal }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(warnSpy).not.toHaveBeenCalled();
  });
});
