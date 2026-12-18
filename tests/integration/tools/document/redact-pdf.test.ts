import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fixtures, readFixture } from "../../../fixtures/index.js";
import {
  buildPdf,
  displayedWordRect,
  imagePixel,
  inkBox,
  type ProbePage,
  pageTexts,
} from "../../../helpers/fitz-probe.js";
import { hasFitz, pythonBin } from "../../../helpers/python-gate.js";
import {
  buildTestApp,
  createMultipartPayload,
  loginAsAdmin,
  type TestApp,
} from "../../test-server.js";

const PDF = readFixture(fixtures.document.pdf3);

/** Build a one-page PDF containing the given text lines, using the same PyMuPDF
 *  that gates this suite. Only called from fitz-gated tests, so pythonBin is set. */
function makeTextPdf(lines: string[]): Buffer {
  const dir = mkdtempSync(join(tmpdir(), "pdf-redact-in-"));
  const out = join(dir, "doc.pdf");
  const script = [
    "import sys, fitz",
    "d = fitz.open(); p = d.new_page()",
    "y = 72",
    "for line in sys.argv[1:-1]:",
    "    p.insert_text((72, y), line); y += 24",
    "d.save(sys.argv[-1]); d.close()",
  ].join("\n");
  const res = spawnSync(pythonBin as string, ["-c", script, ...lines, out], { encoding: "utf8" });
  if (res.status !== 0) throw new Error(`could not build text PDF: ${res.stderr}`);
  return readFileSync(out);
}

/** Extract the concatenated text layer of a PDF buffer via PyMuPDF, so the test
 *  can prove what a redacted document does or does not still contain. */
function extractText(pdf: Buffer): string {
  const dir = mkdtempSync(join(tmpdir(), "pdf-redact-out-"));
  const inp = join(dir, "in.pdf");
  writeFileSync(inp, pdf);
  const script = [
    "import sys, fitz",
    "d = fitz.open(sys.argv[-1])",
    "sys.stdout.write(''.join(page.get_text() for page in d))",
    "d.close()",
  ].join("\n");
  const res = spawnSync(pythonBin as string, ["-c", script, inp], { encoding: "utf8" });
  if (res.status !== 0) throw new Error(`could not extract text: ${res.stderr}`);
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

async function runTool(
  settings: Record<string, unknown>,
  content: Buffer = PDF,
  filename = "test-3page.pdf",
) {
  const { body, contentType } = createMultipartPayload([
    { name: "file", filename, contentType: "application/pdf", content },
    { name: "settings", content: JSON.stringify(settings) },
  ]);
  return testApp.app.inject({
    method: "POST",
    url: "/api/v1/tools/pdf/redact-pdf",
    headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
    body,
  });
}

describe.skipIf(!hasFitz)("redact-pdf (requires PyMuPDF)", () => {
  it("redacts terms and reports found count", async () => {
    const res = await runTool({ terms: ["Page"], caseSensitive: false });
    expect(res.statusCode).toBe(200);
    const envelope = JSON.parse(res.body);
    expect(envelope.downloadUrl).toBeDefined();
    // resultPayload is spread flat into the sync envelope (tool-factory.ts), so
    // the count lands at envelope.found, not envelope.resultPayload.found.
    expect(typeof envelope.found).toBe("number");
    expect(envelope.found).toBeGreaterThanOrEqual(0);

    const dl = await testApp.app.inject({
      method: "GET",
      url: envelope.downloadUrl,
    });
    expect(dl.statusCode).toBe(200);
    expect(dl.rawPayload.subarray(0, 5).toString()).toBe("%PDF-");
  }, 60_000);

  it("removes redacted text from the content layer instead of only masking it", async () => {
    // Two distinct tokens with no shared substring: one to redact, one to keep.
    const SECRET = "CLASSIFIED7F3XSECRET";
    const KEEPER = "PUBLICHEADERLINE";
    const input = makeTextPdf([KEEPER, SECRET]);

    // Precondition: the input genuinely carries both tokens in its text layer.
    const before = extractText(input);
    expect(before).toContain(SECRET);
    expect(before).toContain(KEEPER);

    const res = await runTool({ terms: [SECRET], caseSensitive: false }, input, "secret.pdf");
    expect(res.statusCode).toBe(200);
    const envelope = JSON.parse(res.body);
    // The term was actually located, not merely a no-op that reports success.
    // resultPayload spreads flat into the envelope, so the count is envelope.found.
    expect(envelope.found).toBeGreaterThanOrEqual(1);

    const dl = await testApp.app.inject({ method: "GET", url: envelope.downloadUrl });
    expect(dl.statusCode).toBe(200);
    expect(dl.rawPayload.subarray(0, 5).toString()).toBe("%PDF-");

    // The redacted token is gone from the extractable text (true content removal,
    // not a black box drawn over still-selectable text); untargeted text survives,
    // proving the redaction is scoped rather than wiping the whole page.
    const after = extractText(dl.rawPayload);
    expect(after).not.toContain(SECRET);
    expect(after).toContain(KEEPER);
  }, 60_000);
});

// Area redaction (#4835). Each case builds a page with a secret and a keeper,
// finds where the secret is DISPLAYED by rendering a page that holds only it
// (so the expected rect never goes through the code under test), draws the area
// from those fractions, and checks the extracted text of the result.
const SECRET = "ZQXSECRET";
const KEEPER = "KEEPWORDQ";
const LAYOUTS: Array<[string, Partial<ProbePage>]> = [
  ["a plain page", {}],
  ["a page rotated 90", { rotation: 90 }],
  ["a page rotated 180", { rotation: 180 }],
  ["a page rotated 270", { rotation: 270 }],
  ["a page with an offset CropBox", { cropbox: [50, 60, 550, 760] }],
  ["a rotated page with an offset CropBox", { rotation: 90, cropbox: [50, 60, 550, 760] }],
];

describe.skipIf(!hasFitz)("redact-pdf areas (requires PyMuPDF)", () => {
  it.each(LAYOUTS)(
    "removes the text under a drawn area on %s",
    async (_name, layout) => {
      const page: ProbePage = {
        ...layout,
        words: [
          { text: SECRET, x: 100, y: 200 },
          { text: KEEPER, x: 100, y: 600 },
        ],
      };
      const input = buildPdf([page]);
      expect(pageTexts(input)[0]).toContain(SECRET);

      const r = displayedWordRect(page, SECRET);
      // Pad the box a little so it covers the whole word, like a hand-drawn one.
      const area = { page: 0, x: r.x - 0.01, y: r.y - 0.01, w: r.w + 0.02, h: r.h + 0.02 };
      const res = await runTool({ areas: [area] }, input, "areas.pdf");
      expect(res.statusCode).toBe(200);
      const envelope = JSON.parse(res.body);
      expect(envelope.areas).toBe(1);
      expect(envelope.found).toBe(0);

      const dl = await testApp.app.inject({ method: "GET", url: envelope.downloadUrl });
      const after = pageTexts(dl.rawPayload)[0];
      expect(after).not.toContain(SECRET);
      expect(after).toContain(KEEPER);
    },
    60_000,
  );

  it("blanks the image pixels under an area instead of drawing over them", async () => {
    // A solid red 200x200 image; the area covers its left half.
    const input = buildPdf([
      { image: { rect: [100, 100, 300, 300], rgb: [255, 0, 0] }, words: [] },
    ]);
    expect(imagePixel(input, 0, 0, 10, 50).rgb).toEqual([255, 0, 0]);

    const res = await runTool(
      { areas: [{ page: 0, x: 100 / 595, y: 100 / 842, w: 100 / 595, h: 200 / 842 }] },
      input,
      "image.pdf",
    );
    expect(res.statusCode).toBe(200);
    const dl = await testApp.app.inject({
      method: "GET",
      url: JSON.parse(res.body).downloadUrl,
    });
    // The pixels inside the area are gone from the image itself (PyMuPDF blanks
    // them to white whatever the fill colour), while the half outside keeps its
    // colour. The fill box is drawn over the blanked pixels.
    expect(imagePixel(dl.rawPayload, 0, 0, 10, 50).rgb).toEqual([255, 255, 255]);
    expect(imagePixel(dl.rawPayload, 0, 0, 90, 50).rgb).toEqual([255, 0, 0]);
    const { box, width, height } = inkBox(dl.rawPayload, 0, "dark");
    expect(box).not.toBeNull();
    const [x0, y0, x1, y1] = box as [number, number, number, number];
    expect(Math.abs(x0 - (100 / 595) * width)).toBeLessThanOrEqual(2);
    expect(Math.abs(x1 - (200 / 595) * width)).toBeLessThanOrEqual(2);
    expect(Math.abs(y0 - (100 / 842) * height)).toBeLessThanOrEqual(2);
    expect(Math.abs(y1 - (300 / 842) * height)).toBeLessThanOrEqual(2);
  }, 60_000);

  it("fills with white when asked", async () => {
    const input = buildPdf([
      { image: { rect: [100, 100, 300, 300], rgb: [255, 0, 0] }, words: [] },
    ]);
    const res = await runTool(
      {
        fill: "white",
        areas: [{ page: 0, x: 100 / 595, y: 100 / 842, w: 100 / 595, h: 200 / 842 }],
      },
      input,
      "white.pdf",
    );
    expect(res.statusCode).toBe(200);
    const dl = await testApp.app.inject({
      method: "GET",
      url: JSON.parse(res.body).downloadUrl,
    });
    // A white box leaves nothing dark on the page; the black one above left a box.
    expect(inkBox(dl.rawPayload, 0, "dark").box).toBeNull();
    expect(imagePixel(dl.rawPayload, 0, 0, 90, 50).rgb).toEqual([255, 0, 0]);
  }, 60_000);

  it("takes terms and areas together", async () => {
    const input = buildPdf([
      {
        words: [
          { text: "TERMHITQ", x: 100, y: 150 },
          { text: SECRET, x: 100, y: 400 },
          { text: KEEPER, x: 100, y: 700 },
        ],
      },
    ]);
    const r = displayedWordRect(
      {
        words: [
          { text: "TERMHITQ", x: 100, y: 150 },
          { text: SECRET, x: 100, y: 400 },
        ],
      },
      SECRET,
    );
    const res = await runTool(
      {
        terms: ["TERMHITQ"],
        areas: [{ page: 0, x: r.x - 0.01, y: r.y - 0.01, w: r.w + 0.02, h: r.h + 0.02 }],
      },
      input,
      "both.pdf",
    );
    expect(res.statusCode).toBe(200);
    const envelope = JSON.parse(res.body);
    expect(envelope.found).toBe(1);
    expect(envelope.areas).toBe(1);
    const dl = await testApp.app.inject({ method: "GET", url: envelope.downloadUrl });
    const after = pageTexts(dl.rawPayload)[0];
    expect(after).not.toContain("TERMHITQ");
    expect(after).not.toContain(SECRET);
    expect(after).toContain(KEEPER);
  }, 60_000);

  it("fails with a clear message when an area names a page the PDF does not have", async () => {
    const res = await runTool(
      { areas: [{ page: 7, x: 0.1, y: 0.1, w: 0.2, h: 0.1 }] },
      buildPdf([{ words: [{ text: KEEPER, x: 100, y: 100 }] }]),
      "range.pdf",
    );
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body)).toMatchObject({ code: "PAGE_OUT_OF_RANGE" });
    expect(res.body).toMatch(/page index 7 out of range/);
  }, 60_000);
});

describe("redact-pdf validation (ungated)", () => {
  it("rejects a request with neither terms nor areas with 400", async () => {
    const res = await runTool({ terms: [], areas: [] });
    expect(res.statusCode).toBe(400);
  }, 30_000);

  it("rejects an area with an out-of-range fill or a negative page with 400", async () => {
    expect((await runTool({ fill: "red", terms: ["a"] })).statusCode).toBe(400);
    expect((await runTool({ areas: [{ page: -1, x: 0, y: 0, w: 0.1, h: 0.1 }] })).statusCode).toBe(
      400,
    );
  }, 30_000);

  it("rejects empty terms array with 400", async () => {
    const res = await runTool({ terms: [] });
    expect(res.statusCode).toBe(400);
  }, 30_000);

  it("rejects terms with empty string with 400", async () => {
    const res = await runTool({ terms: [""] });
    expect(res.statusCode).toBe(400);
  }, 30_000);
});
