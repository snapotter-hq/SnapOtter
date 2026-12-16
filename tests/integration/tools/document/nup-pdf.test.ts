import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pdfcpuAvailable, qpdfAvailable, qpdfPageCount } from "@snapotter/doc-engine";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fixtures, readFixture } from "../../../fixtures/index.js";
import {
  buildTestApp,
  createMultipartPayload,
  loginAsAdmin,
  type TestApp,
} from "../../test-server.js";

const PDF = readFixture(fixtures.document.pdf3);

let testApp: TestApp;
let adminToken: string;

beforeAll(async () => {
  testApp = await buildTestApp();
  adminToken = await loginAsAdmin(testApp.app);
});

afterAll(async () => {
  await testApp.cleanup();
});

async function runTool(settings: Record<string, unknown>) {
  const { body, contentType } = createMultipartPayload([
    { name: "file", filename: "test-3page.pdf", contentType: "application/pdf", content: PDF },
    { name: "settings", content: JSON.stringify(settings) },
  ]);
  return testApp.app.inject({
    method: "POST",
    url: "/api/v1/tools/pdf/nup-pdf",
    headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
    body,
  });
}

describe.skipIf(!pdfcpuAvailable())("nup-pdf (requires pdfcpu)", () => {
  it("arranges pages 2-up, collapsing a 3-page PDF to 2 sheets", async () => {
    const res = await runTool({ perSheet: 2 });
    expect(res.statusCode).toBe(200);
    const envelope = JSON.parse(res.body);
    expect(envelope.downloadUrl).toBeDefined();

    const dl = await testApp.app.inject({
      method: "GET",
      url: envelope.downloadUrl,
    });
    expect(dl.statusCode).toBe(200);
    expect(dl.rawPayload.subarray(0, 5).toString()).toBe("%PDF-");

    // Semantic oracle: 2-up imposition must collapse the 3-page fixture to
    // ceil(3/2) = 2 sheets. A no-op passthrough would leave 3 pages and still
    // pass the %PDF- magic check, so assert the actual output page count.
    const dir = mkdtempSync(join(tmpdir(), "nup-pdf-test-"));
    try {
      const outPath = join(dir, "nup.pdf");
      writeFileSync(outPath, dl.rawPayload);
      const pages = await qpdfPageCount(outPath);
      expect(pages).toBe(2);
      expect(pages).toBeLessThan(3); // fewer sheets than the 3 input pages
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);

  it.skipIf(!qpdfAvailable())(
    "draws the page border by default and drops it when border is false",
    async () => {
      const download = async (settings: Record<string, unknown>) => {
        const res = await runTool(settings);
        expect(res.statusCode).toBe(200);
        const envelope = JSON.parse(res.body);
        const dl = await testApp.app.inject({ method: "GET", url: envelope.downloadUrl });
        expect(dl.statusCode).toBe(200);
        return dl.rawPayload;
      };

      // Count the 0.1pt rectangles pdfcpu strokes around each placed page.
      // Comparing byte lengths flaked (#6272): two runs with the same settings
      // can differ by a few bytes of per-file metadata, so read the uncompressed
      // content streams instead.
      const borderStrokes = (pdf: Buffer) => {
        const dir = mkdtempSync(join(tmpdir(), "nup-pdf-border-"));
        try {
          const file = join(dir, "nup.pdf");
          const qdf = join(dir, "nup-qdf.pdf");
          writeFileSync(file, pdf);
          execFileSync("qpdf", ["--qdf", "--object-streams=disable", file, qdf]);
          return (readFileSync(qdf, "latin1").match(/0\.1 w/g) ?? []).length;
        } finally {
          rmSync(dir, { recursive: true, force: true });
        }
      };

      const defaultStrokes = borderStrokes(await download({ perSheet: 2 }));
      const onStrokes = borderStrokes(await download({ perSheet: 2, border: true }));
      const offStrokes = borderStrokes(await download({ perSheet: 2, border: false }));

      // border:true matches the old default, and border:false drops the border.
      expect(defaultStrokes).toBeGreaterThan(0);
      expect(onStrokes).toBe(defaultStrokes);
      expect(offStrokes).toBe(0);
    },
    60_000,
  );

  it("applies the chosen page margin without changing the sheet count", async () => {
    const download = async (settings: Record<string, unknown>) => {
      const res = await runTool(settings);
      expect(res.statusCode).toBe(200);
      const envelope = JSON.parse(res.body);
      const dl = await testApp.app.inject({ method: "GET", url: envelope.downloadUrl });
      expect(dl.statusCode).toBe(200);
      return dl.rawPayload;
    };

    const withDefault = await download({ perSheet: 2 });
    const withMargin = await download({ perSheet: 2, margin: 24 });

    // A different scale per cell changes the content stream, so identical
    // bytes would mean the route dropped the setting.
    expect(withMargin.equals(withDefault)).toBe(false);

    const dir = mkdtempSync(join(tmpdir(), "nup-pdf-margin-"));
    try {
      const outPath = join(dir, "nup-margin.pdf");
      writeFileSync(outPath, withMargin);
      expect(await qpdfPageCount(outPath)).toBe(2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});

describe("nup-pdf validation (ungated)", () => {
  it("rejects perSheet 5 with 400", async () => {
    const res = await runTool({ perSheet: 5 });
    expect(res.statusCode).toBe(400);
  }, 30_000);
});
