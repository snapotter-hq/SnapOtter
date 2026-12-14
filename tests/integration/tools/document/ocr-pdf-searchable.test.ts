/**
 * Searchable-PDF output for ocr-pdf (#1044).
 *
 * Fast OCR renders every selected page as a PDF whose recognized text is an
 * invisible layer over the page image, and the worker stitches those pages into
 * one artifact. The oracle here is Ghostscript's txtwrite device: it reports
 * only the text the PDF itself carries, so a placeholder or an image-only page
 * cannot pass.
 *
 * The whole path shells out to Ghostscript, Tesseract and qpdf, so it skips
 * where a host lacks any of them.
 */

import { spawnSync } from "node:child_process";
import { getOcrRuntimeCapability } from "@snapotter/ai";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fixtures, readFixture } from "../../../fixtures/index.js";
import { waitForDownloadedJobArtifact } from "../../settle-job.js";
import {
  buildTestApp,
  createMultipartPayload,
  loginAsAdmin,
  type TestApp,
} from "../../test-server.js";

const PDF = readFixture(fixtures.document.pdfScanned);

function hasBinary(name: string): boolean {
  const res = spawnSync("which", [name], { encoding: "utf8" });
  return res.status === 0 && res.stdout.trim().length > 0;
}

function hasEnglishTraineddata(): boolean {
  const res = spawnSync("tesseract", ["--list-langs"], { encoding: "utf8" });
  return res.status === 0 && /^eng$/mu.test(res.stdout);
}

const HAS_TESSERACT = hasBinary("tesseract") && hasEnglishTraineddata();
const HAS_GHOSTSCRIPT = hasBinary("gs");
const HAS_QPDF = hasBinary("qpdf");
// The accurate tiers draw their text layer inside the OCR runtime, which needs
// PyMuPDF and the writer from #5891. A pack built before that change reports no
// text-layer capability, so this suite skips until the rebuilt pack is
// installed instead of failing on every host without it.
const OCR_CAPABILITY = getOcrRuntimeCapability();
const HAS_ACCURATE_TEXT_LAYER = OCR_CAPABILITY.available && OCR_CAPABILITY.searchablePdf === true;

function pdfTextLayer(buffer: Buffer): string {
  const res = spawnSync(
    "gs",
    ["-q", "-dBATCH", "-dNOPAUSE", "-sDEVICE=txtwrite", "-sOutputFile=-", "-"],
    { input: buffer, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
  );
  if (res.status !== 0) {
    throw new Error(`Ghostscript txtwrite failed: ${res.stderr || res.status}`);
  }
  return res.stdout;
}

let testApp: TestApp;
let adminToken: string;

beforeAll(async () => {
  testApp = await buildTestApp();
  adminToken = await loginAsAdmin(testApp.app);
});

afterAll(async () => {
  await testApp.cleanup();
});

async function runOcr(settings: Record<string, unknown>) {
  const { body, contentType } = createMultipartPayload([
    {
      name: "file",
      filename: "ocr-scanned.pdf",
      contentType: "application/pdf",
      content: PDF,
    },
    { name: "settings", content: JSON.stringify(settings) },
  ]);
  return testApp.app.inject({
    method: "POST",
    url: "/api/v1/tools/pdf/ocr-pdf",
    headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
    body,
  });
}

describe.skipIf(!HAS_TESSERACT || !HAS_GHOSTSCRIPT || !HAS_QPDF)(
  "ocr-pdf searchable PDF (requires tesseract, ghostscript and qpdf)",
  () => {
    it("returns a PDF whose recognized text is a selectable layer", async () => {
      const res = await runOcr({ quality: "fast", language: "en", outputFormat: "pdf" });
      expect(res.statusCode).toBe(202);
      const { jobId } = JSON.parse(res.body) as { jobId: string };

      const artifact = await waitForDownloadedJobArtifact(
        testApp.app,
        adminToken,
        "ocr-pdf",
        jobId,
        180_000,
      );

      expect(artifact.contentType).toBe("application/pdf");
      expect(artifact.filename).toBe("ocr-scanned_ocr.pdf");
      expect(artifact.buffer.subarray(0, 5).toString()).toBe("%PDF-");

      const text = pdfTextLayer(artifact.buffer);
      expect(text).toMatch(/redis/iu);
      expect(text.trim().length).toBeGreaterThan(40);
      expect(artifact.result.contentType).toBe("application/pdf");
    }, 240_000);

    it("keeps the plain-text transcript when no format is requested", async () => {
      const res = await runOcr({ quality: "fast", language: "en" });
      expect(res.statusCode).toBe(202);
      const { jobId } = JSON.parse(res.body) as { jobId: string };

      const artifact = await waitForDownloadedJobArtifact(
        testApp.app,
        adminToken,
        "ocr-pdf",
        jobId,
        180_000,
      );

      expect(artifact.contentType).toBe("text/plain");
      expect(artifact.filename).toBe("ocr-scanned_ocr.txt");
      expect(artifact.buffer.toString("utf8")).toMatch(/redis/iu);
    }, 240_000);
  },
);

// #5891: the accurate tiers carry line geometry out of the runtime and draw
// their own invisible text layer with PyMuPDF. Runs only where an OCR pack built
// with the text-layer writer is installed.
describe.skipIf(!HAS_TESSERACT || !HAS_GHOSTSCRIPT || !HAS_QPDF || !HAS_ACCURATE_TEXT_LAYER)(
  "ocr-pdf searchable PDF on an accurate tier (requires a text-layer OCR pack)",
  () => {
    it("returns a PDF whose recognized text is a selectable layer", async () => {
      const res = await runOcr({ quality: "balanced", language: "en", outputFormat: "pdf" });
      expect(res.statusCode).toBe(202);
      const { jobId } = JSON.parse(res.body) as { jobId: string };

      const artifact = await waitForDownloadedJobArtifact(
        testApp.app,
        adminToken,
        "ocr-pdf",
        jobId,
        300_000,
      );

      expect(artifact.contentType).toBe("application/pdf");
      expect(artifact.filename).toBe("ocr-scanned_ocr.pdf");
      expect(artifact.buffer.subarray(0, 5).toString()).toBe("%PDF-");
      const text = pdfTextLayer(artifact.buffer);
      expect(text).toMatch(/redis/iu);
      expect(text.trim().length).toBeGreaterThan(40);
    }, 360_000);
  },
);
