import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fixtures, readFixture } from "../../../fixtures/index.js";
import {
  buildPdf,
  inkBox,
  type ProbePage,
  pagePixel,
  pageTexts,
} from "../../../helpers/fitz-probe.js";
import { hasFitz } from "../../../helpers/python-gate.js";
import {
  buildTestApp,
  createMultipartPayload,
  loginAsAdmin,
  type TestApp,
} from "../../test-server.js";

let testApp: TestApp;
let adminToken: string;

beforeAll(async () => {
  testApp = await buildTestApp();
  adminToken = await loginAsAdmin(testApp.app);
});

afterAll(async () => {
  await testApp.cleanup();
});

async function runTool(settings: Record<string, unknown>, content: Buffer) {
  const { body, contentType } = createMultipartPayload([
    { name: "file", filename: "doc.pdf", contentType: "application/pdf", content },
    { name: "settings", content: JSON.stringify(settings) },
  ]);
  return testApp.app.inject({
    method: "POST",
    url: "/api/v1/tools/pdf/annotate-pdf",
    headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
    body,
  });
}

async function annotate(page: ProbePage, items: unknown[]): Promise<Buffer> {
  const res = await runTool({ items }, buildPdf([page]));
  expect(res.statusCode, res.body).toBe(200);
  const dl = await testApp.app.inject({ method: "GET", url: JSON.parse(res.body).downloadUrl });
  expect(dl.statusCode).toBe(200);
  return dl.rawPayload;
}

// The box is judged on the rendered page, so the expectation is the displayed
// position, not anything the mapping code computed.
const BOX = { x: 0.2, y: 0.3, w: 0.4, h: 0.1 };
const TOLERANCE_PX = 3;
const LAYOUTS: Array<[string, Partial<ProbePage>]> = [
  ["a plain page", {}],
  ["a page rotated 90", { rotation: 90 }],
  ["a page rotated 180", { rotation: 180 }],
  ["a page rotated 270", { rotation: 270 }],
  ["a page with an offset CropBox", { cropbox: [50, 60, 550, 760] }],
  ["a rotated page with an offset CropBox", { rotation: 90, cropbox: [50, 60, 550, 760] }],
  ["a rotated page with an offset CropBox, 270", { rotation: 270, cropbox: [50, 60, 550, 760] }],
];

function expectBox(
  actual: [number, number, number, number] | null,
  size: { width: number; height: number },
) {
  expect(actual).not.toBeNull();
  const [x0, y0, x1, y1] = actual as [number, number, number, number];
  expect(Math.abs(x0 - BOX.x * size.width)).toBeLessThanOrEqual(TOLERANCE_PX);
  expect(Math.abs(y0 - BOX.y * size.height)).toBeLessThanOrEqual(TOLERANCE_PX);
  expect(Math.abs(x1 - (BOX.x + BOX.w) * size.width)).toBeLessThanOrEqual(TOLERANCE_PX);
  expect(Math.abs(y1 - (BOX.y + BOX.h) * size.height)).toBeLessThanOrEqual(TOLERANCE_PX);
}

describe.skipIf(!hasFitz)("annotate-pdf (requires PyMuPDF)", () => {
  it.each(LAYOUTS)(
    "draws a filled rectangle where it was placed on %s",
    async (_n, layout) => {
      const out = await annotate({ ...layout, words: [] }, [
        { kind: "rect", page: 0, ...BOX, color: "#ff0000", fill: "#ff0000", strokeWidth: 1 },
      ]);
      const { box, width, height } = inkBox(out, 0, "red");
      expectBox(box, { width, height });
    },
    60_000,
  );

  it.each(LAYOUTS)(
    "writes upright text inside its box on %s",
    async (_n, layout) => {
      const out = await annotate({ ...layout, words: [] }, [
        {
          kind: "text",
          page: 0,
          ...BOX,
          text: "HELLO WORLD",
          fontSize: 16,
          font: "helv",
          bold: false,
          color: "#0000ff",
        },
      ]);
      expect(pageTexts(out)[0]).toContain("HELLO WORLD");
      const { box, width, height } = inkBox(out, 0, "blue");
      expect(box).not.toBeNull();
      const [x0, y0, x1, y1] = box as [number, number, number, number];
      // Inside the box the user drew...
      expect(x0).toBeGreaterThanOrEqual(BOX.x * width - TOLERANCE_PX);
      expect(y0).toBeGreaterThanOrEqual(BOX.y * height - TOLERANCE_PX);
      expect(x1).toBeLessThanOrEqual((BOX.x + BOX.w) * width + TOLERANCE_PX);
      expect(y1).toBeLessThanOrEqual((BOX.y + BOX.h) * height + TOLERANCE_PX);
      // ...and reading left to right: a line of text is much wider than tall.
      expect(x1 - x0).toBeGreaterThan(3 * (y1 - y0));
    },
    60_000,
  );

  it.each(LAYOUTS)(
    "draws a line along the right diagonal on %s",
    async (_n, layout) => {
      const rect = { x: 0.2, y: 0.3, w: 0.4, h: 0.2 };
      for (const flip of [false, true]) {
        const out = await annotate({ ...layout, words: [] }, [
          { kind: "line", page: 0, ...rect, color: "#ff0000", strokeWidth: 6, flip },
        ]);
        const { box, width, height } = inkBox(out, 0, "red");
        expect(box).not.toBeNull();
        const [x0, y0, x1, y1] = box as [number, number, number, number];
        expect(Math.abs(x0 - rect.x * width)).toBeLessThanOrEqual(TOLERANCE_PX + 2);
        expect(Math.abs(y0 - rect.y * height)).toBeLessThanOrEqual(TOLERANCE_PX + 2);
        expect(Math.abs(x1 - (rect.x + rect.w) * width)).toBeLessThanOrEqual(TOLERANCE_PX + 2);
        expect(Math.abs(y1 - (rect.y + rect.h) * height)).toBeLessThanOrEqual(TOLERANCE_PX + 2);
        // A point 30% along each diagonal: only the drawn one is red. Unflipped
        // runs top-left to bottom-right, flipped bottom-left to top-right.
        const left = x0 + 0.3 * (x1 - x0);
        const right = x0 + 0.7 * (x1 - x0);
        const top = y0 + 0.3 * (y1 - y0);
        const bottom = y0 + 0.7 * (y1 - y0);
        const isRed = (x: number, y: number) => {
          const [r, g, b] = pagePixel(out, 0, Math.round(x), Math.round(y));
          return r > 200 && g < 80 && b < 80;
        };
        expect(isRed(left, flip ? bottom : top)).toBe(true);
        expect(isRed(right, flip ? top : bottom)).toBe(true);
        expect(isRed(left, flip ? top : bottom)).toBe(false);
        expect(isRed(right, flip ? bottom : top)).toBe(false);
      }
    },
    60_000,
  );

  it("shrinks text that would not fit instead of dropping it", async () => {
    const out = await annotate({ words: [] }, [
      {
        kind: "text",
        page: 0,
        x: 0.1,
        y: 0.1,
        w: 0.3,
        h: 0.03,
        text: "A fairly long note that needs a smaller size to fit its box",
        fontSize: 40,
        font: "tiro",
        bold: true,
        color: "#000000",
      },
    ]);
    expect(pageTexts(out)[0]).toContain("fairly long note");
  }, 60_000);

  it("annotates only the page it names", async () => {
    const res = await runTool(
      { items: [{ kind: "rect", page: 1, ...BOX, color: "#ff0000", fill: "#ff0000" }] },
      buildPdf([{}, {}]),
    );
    expect(res.statusCode, res.body).toBe(200);
    const dl = await testApp.app.inject({ method: "GET", url: JSON.parse(res.body).downloadUrl });
    expect(inkBox(dl.rawPayload, 0, "red").box).toBeNull();
    expect(inkBox(dl.rawPayload, 1, "red").box).not.toBeNull();
  }, 60_000);

  it("fails with a clear message when an item names a page the PDF does not have", async () => {
    const res = await runTool(
      { items: [{ kind: "rect", page: 4, x: 0.1, y: 0.1, w: 0.2, h: 0.1 }] },
      buildPdf([{}]),
    );
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body)).toMatchObject({ code: "PAGE_OUT_OF_RANGE" });
    expect(res.body).toMatch(/page index 4 out of range/);
  }, 60_000);

  it("rejects text that cannot fit even at the minimum font size as a 400", async () => {
    const res = await runTool(
      {
        items: [
          {
            kind: "text",
            page: 0,
            x: 0.1,
            y: 0.1,
            w: 0.01,
            h: 0.002,
            text: "This sentence cannot possibly fit in such a tiny box",
          },
        ],
      },
      buildPdf([{}]),
    );
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body)).toMatchObject({ code: "INVALID_SETTINGS" });
  }, 60_000);
});

describe("annotate-pdf validation (ungated)", () => {
  const PDF = Buffer.from("%PDF-1.4\n%%EOF\n");

  it("rejects an empty item list with 400", async () => {
    expect((await runTool({ items: [] }, PDF)).statusCode).toBe(400);
  }, 30_000);

  it("rejects a text item with a zero-size box with 400", async () => {
    const res = await runTool(
      {
        items: [
          { kind: "text", page: 0, x: 0.1, y: 0.1, w: 0, h: 0.1, text: "Hello" },
          { kind: "text", page: 0, x: 0.1, y: 0.1, w: 0.1, h: 0, text: "Hello" },
        ],
      },
      readFixture(fixtures.document.pdf3),
    );
    expect(res.statusCode).toBe(400);
    const body = JSON.parse(res.body) as { error?: string; details?: string };
    expect(body.error).toBe("Invalid settings");
    expect(body.details).toMatch(/items\.0\.w: Number must be greater than 0/);
    expect(body.details).toMatch(/items\.1\.h: Number must be greater than 0/);
  }, 30_000);

  it("rejects text outside the Latin range with 400", async () => {
    const res = await runTool(
      { items: [{ kind: "text", page: 0, x: 0.1, y: 0.1, w: 0.3, h: 0.05, text: "你好" }] },
      PDF,
    );
    expect(res.statusCode).toBe(400);
  }, 30_000);

  it("rejects an unknown kind, a bad colour and a negative page with 400", async () => {
    const box = { page: 0, x: 0.1, y: 0.1, w: 0.2, h: 0.1 };
    expect((await runTool({ items: [{ kind: "star", ...box }] }, PDF)).statusCode).toBe(400);
    expect(
      (await runTool({ items: [{ kind: "rect", ...box, color: "red" }] }, PDF)).statusCode,
    ).toBe(400);
    expect((await runTool({ items: [{ kind: "rect", ...box, page: -1 }] }, PDF)).statusCode).toBe(
      400,
    );
  }, 30_000);
});
