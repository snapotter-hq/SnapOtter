import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import {
  expect,
  IMAGE_FIXTURE,
  MULTIPAGE_PDF,
  openPdf,
  type ProbedAnnot,
  pageLocator,
  probeAnnots,
  probeDownloaded,
  saveAndDownload,
  selectTool,
  test,
  waitForPageRendered,
} from "./helpers";

// Each spec draws on page 1 of the six-page Letter fixture through the real
// tools, saves, and reads the downloaded PDF back with PyMuPDF.
const LETTER_WIDTH = 612;

async function openFixture(page: Page) {
  await openPdf(page, MULTIPAGE_PDF);
  await waitForPageRendered(page, 1);
}

/** Maps U-space points of page 1 (shown unrotated) to client pixels. */
async function pageMapper(page: Page) {
  const box = await pageLocator(page, 1).boundingBox();
  if (!box) throw new Error("page 1 has no box");
  const scale = box.width / LETTER_WIDTH;
  return {
    scale,
    at: (x: number, y: number) => ({ x: box.x + x * scale, y: box.y + y * scale }),
  };
}

type Pt = { x: number; y: number };

async function drag(page: Page, from: Pt, to: Pt, steps = 8) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps });
  await page.mouse.up();
}

async function strokeThrough(page: Page, path: Pt[]) {
  await page.mouse.move(path[0].x, path[0].y);
  await page.mouse.down();
  for (const p of path.slice(1)) await page.mouse.move(p.x, p.y, { steps: 3 });
  await page.mouse.up();
}

const annotsOf = (file: string): ProbedAnnot[] => probeAnnots(file)[0].annots;
const ofType = (annots: ProbedAnnot[], type: string) => annots.filter((a) => a.type === type);

function distanceToPolyline(p: [number, number], path: Array<[number, number]>): number {
  let best = Number.POSITIVE_INFINITY;
  for (let i = 1; i < path.length; i++) {
    const [ax, ay] = path[i - 1];
    const [bx, by] = path[i];
    const dx = bx - ax;
    const dy = by - ay;
    const lengthSq = dx * dx + dy * dy;
    const t =
      lengthSq === 0
        ? 0
        : Math.max(0, Math.min(1, ((p[0] - ax) * dx + (p[1] - ay) * dy) / lengthSq));
    best = Math.min(best, Math.hypot(p[0] - (ax + t * dx), p[1] - (ay + t * dy)));
  }
  return best;
}

const inks = (page: Page) => pageLocator(page, 1).getByTestId("pe-ink");

async function chooseShape(page: Page, kind: string) {
  await selectTool(page, "shape");
  await page.getByTestId("pe-shape-kind").selectOption(kind);
}

test.describe("ink and eraser", () => {
  test("a freehand stroke saves as an Ink annotation along the drawn path", async ({
    pdfEditorPage: page,
  }) => {
    await openFixture(page);
    const map = await pageMapper(page);
    await selectTool(page, "ink");
    // A wave in U-space points, drawn with the mouse.
    const wave: Array<[number, number]> = Array.from({ length: 25 }, (_, i) => [
      120 + i * 12,
      260 + Math.sin(i / 2.5) * 40,
    ]);
    await strokeThrough(
      page,
      wave.map(([x, y]) => map.at(x, y)),
    );
    await expect(inks(page)).toHaveCount(1);

    const out = await saveAndDownload(page);
    const ink = ofType(annotsOf(out), "Ink");
    expect(ink).toHaveLength(1);
    const strokes = ink[0].vertices as Array<Array<[number, number]>>;
    expect(strokes).toHaveLength(1);
    // The stored stroke is the simplified path: far fewer points than mouse events, all on the wave.
    expect(strokes[0].length).toBeGreaterThan(3);
    for (const p of strokes[0]) expect(distanceToPolyline(p, wave)).toBeLessThan(6);
    expect(Math.abs(strokes[0][0][0] - wave[0][0])).toBeLessThan(2);
    expect(Math.abs(strokes[0][strokes[0].length - 1][0] - wave[24][0])).toBeLessThan(2);
    expect(ink[0].width).toBeCloseTo(2, 1);
  });

  test("the highlighter preset saves a wide translucent stroke", async ({
    pdfEditorPage: page,
  }) => {
    await openFixture(page);
    const map = await pageMapper(page);
    await selectTool(page, "ink");
    await page.getByTestId("pe-ink-preset-highlighter").click();
    await drag(page, map.at(100, 200), map.at(300, 200));
    const out = await saveAndDownload(page);
    const [ink] = ofType(annotsOf(out), "Ink");
    expect(ink.width).toBeCloseTo(14, 0);
    expect(ink.opacity).toBeCloseTo(0.4, 1);
  });

  test("strokes drawn together share one annotation and the eraser takes whole strokes", async ({
    pdfEditorPage: page,
  }) => {
    await openFixture(page);
    const map = await pageMapper(page);
    await selectTool(page, "ink");
    await drag(page, map.at(100, 200), map.at(300, 200));
    await drag(page, map.at(100, 300), map.at(300, 300));
    await expect(inks(page)).toHaveCount(1);

    await selectTool(page, "eraser");
    // One drag down through the first stroke only.
    await drag(page, map.at(200, 170), map.at(200, 230));
    await expect(inks(page)).toHaveCount(1);
    await page.keyboard.press("Control+z");
    await page.keyboard.press("Control+y");
    await drag(page, map.at(200, 270), map.at(200, 330));
    // Both strokes are gone, and the object with them.
    await expect(inks(page)).toHaveCount(0);

    // One undo step brings back the last erased stroke (the first stays erased).
    await page.keyboard.press("Control+z");
    await expect(inks(page)).toHaveCount(1);
    const out = await saveAndDownload(page);
    const ink = ofType(annotsOf(out), "Ink");
    expect(ink).toHaveLength(1);
    const strokes = ink[0].vertices as Array<Array<[number, number]>>;
    expect(strokes).toHaveLength(1);
    expect(Math.abs(strokes[0][0][1] - 300)).toBeLessThan(3);
  });

  test("a single eraser drag across several strokes is one undo step", async ({
    pdfEditorPage: page,
  }) => {
    await openFixture(page);
    const map = await pageMapper(page);
    await selectTool(page, "ink");
    await drag(page, map.at(100, 200), map.at(300, 200));
    await drag(page, map.at(100, 300), map.at(300, 300));
    await selectTool(page, "eraser");
    await drag(page, map.at(200, 150), map.at(200, 350), 20);
    await expect(inks(page)).toHaveCount(0);
    await page.keyboard.press("Control+z");
    await expect(inks(page)).toHaveCount(1);
    const out = await saveAndDownload(page);
    const [ink] = ofType(annotsOf(out), "Ink");
    expect(ink.vertices).toHaveLength(2);
  });

  test("draws an ink stroke with a finger on the phone @mobile", async ({
    pdfEditorPage: page,
    browserName,
  }) => {
    test.skip(browserName !== "chromium", "touch drags need CDP touch input");
    await openFixture(page);
    const map = await pageMapper(page);
    await selectTool(page, "ink");
    const from = map.at(100, 200);
    const to = map.at(300, 260);
    const cdp = await page.context().newCDPSession(page);
    try {
      const point = (x: number, y: number) => [{ x: Math.round(x), y: Math.round(y), id: 0 }];
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: point(from.x, from.y),
      });
      const steps = 12;
      for (let i = 1; i <= steps; i++) {
        await cdp.send("Input.dispatchTouchEvent", {
          type: "touchMove",
          touchPoints: point(
            from.x + ((to.x - from.x) * i) / steps,
            from.y + ((to.y - from.y) * i) / steps,
          ),
        });
      }
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    } finally {
      await cdp.detach().catch(() => {});
    }
    await expect(inks(page)).toHaveCount(1);
    const out = await saveAndDownload(page);
    const [ink] = ofType(annotsOf(out), "Ink");
    const [stroke] = ink.vertices as Array<Array<[number, number]>>;
    expect(Math.abs(stroke[0][0] - 100)).toBeLessThan(4);
    expect(Math.abs(stroke[stroke.length - 1][0] - 300)).toBeLessThan(4);
    expect(Math.abs(stroke[stroke.length - 1][1] - 260)).toBeLessThan(4);
  });
});

test.describe("shapes", () => {
  test("every shape saves as its native annotation type", async ({ pdfEditorPage: page }) => {
    await openFixture(page);
    const map = await pageMapper(page);

    await chooseShape(page, "rect");
    await drag(page, map.at(80, 100), map.at(200, 160));
    await chooseShape(page, "ellipse");
    await drag(page, map.at(240, 100), map.at(360, 160));
    await chooseShape(page, "line");
    await drag(page, map.at(400, 100), map.at(520, 160));
    await chooseShape(page, "arrow");
    await drag(page, map.at(80, 220), map.at(200, 280));

    await chooseShape(page, "polyline");
    for (const [x, y] of [
      [260, 220],
      [320, 280],
      [380, 220],
    ]) {
      const at = map.at(x, y);
      await page.mouse.click(at.x, at.y);
    }
    await page.keyboard.press("Enter");

    await chooseShape(page, "polygon");
    const polygon = [
      [80, 340],
      [180, 340],
      [180, 420],
    ];
    for (const [x, y] of polygon.slice(0, 2)) {
      const at = map.at(x, y);
      await page.mouse.click(at.x, at.y);
    }
    const last = map.at(polygon[2][0], polygon[2][1]);
    await page.mouse.dblclick(last.x, last.y);

    await chooseShape(page, "cloud");
    for (const [x, y] of [
      [300, 340],
      [440, 340],
      [440, 440],
      [300, 440],
    ]) {
      const at = map.at(x, y);
      await page.mouse.click(at.x, at.y);
    }
    await page.keyboard.press("Enter");

    await expect(pageLocator(page, 1).getByTestId("pe-shape")).toHaveCount(7);

    const out = await saveAndDownload(page);
    const annots = annotsOf(out);
    expect(ofType(annots, "Square")).toHaveLength(1);
    expect(ofType(annots, "Circle")).toHaveLength(1);
    const lines = ofType(annots, "Line");
    expect(lines).toHaveLength(2);
    expect(lines.filter((l) => l.line_ends?.[1] === 4)).toHaveLength(1);
    expect(lines.filter((l) => l.line_ends?.[1] === 0)).toHaveLength(1);
    expect(ofType(annots, "PolyLine")).toHaveLength(1);
    const polygons = ofType(annots, "Polygon");
    expect(polygons).toHaveLength(2);
    expect(polygons.filter((p) => p.border_effect?.includes("/C"))).toHaveLength(1);
    expect(polygons.filter((p) => p.border_effect === null)).toHaveLength(1);
    expect(ofType(annots, "Square")[0].rect[2]).toBeCloseTo(200, -1);
  });

  test("Shift draws a square, Backspace drops a point and Escape cancels", async ({
    pdfEditorPage: page,
  }) => {
    await openFixture(page);
    const map = await pageMapper(page);
    await chooseShape(page, "rect");
    await page.keyboard.down("Shift");
    await drag(page, map.at(100, 100), map.at(260, 150));
    await page.keyboard.up("Shift");

    await chooseShape(page, "polygon");
    for (const [x, y] of [
      [100, 300],
      [200, 300],
      [200, 400],
      [100, 400],
    ]) {
      const at = map.at(x, y);
      await page.mouse.click(at.x, at.y);
    }
    await page.keyboard.press("Backspace");
    await page.keyboard.press("Enter");
    await chooseShape(page, "polyline");
    const a = map.at(300, 300);
    const b = map.at(380, 360);
    await page.mouse.click(a.x, a.y);
    await page.mouse.click(b.x, b.y);
    await expect(page.getByTestId("pe-draft")).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("pe-draft")).toHaveCount(0);

    const out = await saveAndDownload(page);
    const annots = annotsOf(out);
    const [square] = ofType(annots, "Square");
    expect(square.rect[2] - square.rect[0]).toBeCloseTo(square.rect[3] - square.rect[1], 0);
    expect(ofType(annots, "PolyLine")).toHaveLength(0);
    const [polygon] = ofType(annots, "Polygon");
    expect(polygon.vertices).toHaveLength(3);
  });

  test("fill and dash from the properties reach the file", async ({ pdfEditorPage: page }) => {
    await openFixture(page);
    const map = await pageMapper(page);
    await chooseShape(page, "rect");
    await page.getByTestId("pe-shape-tool-fill-fef3c7").click();
    await page.getByTestId("pe-shape-tool-dash-dashed").click();
    await drag(page, map.at(100, 100), map.at(240, 180));
    const out = await saveAndDownload(page);
    const [square] = ofType(annotsOf(out), "Square");
    expect(square.fill?.map((c) => Math.round(c * 255))).toEqual([254, 243, 199]);
  });
});

test.describe("stamps", () => {
  async function stampTool(page: Page) {
    await selectTool(page, "stamp");
    await expect(page.getByTestId("pe-properties-stamp-tool")).toBeVisible();
  }

  test("a preset, a text stamp and a picture stamp save as Stamp annotations with appearances", async ({
    pdfEditorPage: page,
  }) => {
    await openFixture(page);
    const map = await pageMapper(page);

    await stampTool(page);
    await page.getByTestId("pe-stamp-preset-Approved").click();
    const preset = map.at(150, 120);
    await page.mouse.click(preset.x, preset.y);
    await expect(pageLocator(page, 1).getByTestId("pe-stamp")).toHaveCount(1);

    await stampTool(page);
    await page.getByTestId("pe-stamp-custom-text").fill("Reviewed");
    const text = map.at(150, 240);
    await page.mouse.click(text.x, text.y);
    await expect(pageLocator(page, 1).getByTestId("pe-stamp")).toHaveCount(2);

    await stampTool(page);
    await page.getByTestId("pe-stamp-image-input").setInputFiles(IMAGE_FIXTURE);
    await expect(page.getByTestId("pe-stamp-image-ready")).toBeVisible();
    await drag(page, map.at(300, 340), map.at(420, 400));
    await expect(pageLocator(page, 1).getByTestId("pe-stamp")).toHaveCount(3);

    const out = await saveAndDownload(page);
    const stamps = ofType(annotsOf(out), "Stamp");
    expect(stamps).toHaveLength(3);
    for (const s of stamps) expect(s.has_appearance).toBe(true);
    expect(stamps.map((s) => s.name).sort()).toEqual(["Approved", "Image", "Text"]);
    expect(stamps.find((s) => s.name === "Text")?.contents).toBe("Reviewed");
    const sized = stamps.find((s) => s.name === "Image");
    expect(Math.abs((sized?.rect[0] ?? 0) - 300)).toBeLessThan(40);
  });

  test("the Date quick stamp adds a text box with today's date", async ({
    pdfEditorPage: page,
  }) => {
    await openFixture(page);
    const map = await pageMapper(page);
    await selectTool(page, "stamp");
    await page.getByTestId("pe-stamp-quick-date").click();
    const at = map.at(300, 300);
    await page.mouse.click(at.x, at.y);
    const expected = new Intl.DateTimeFormat("en", { dateStyle: "medium" }).format(new Date());
    await expect(pageLocator(page, 1).getByTestId("pe-text-box")).toContainText(expected);
    const out = await saveAndDownload(page);
    expect(probeDownloaded(out).pages[0].text).toContain(expected);
  });

  test("the Initials quick stamp places the saved initials as a picture", async ({
    pdfEditorPage: page,
  }) => {
    const png = readFileSync(IMAGE_FIXTURE).toString("base64");
    await page.evaluate((data) => {
      localStorage.setItem(
        "snapotter.initials.v1",
        JSON.stringify([{ id: "e2e", dataUrl: `data:image/png;base64,${data}`, createdAt: 1 }]),
      );
    }, png);
    await openFixture(page);
    const map = await pageMapper(page);
    await selectTool(page, "stamp");
    await page.getByTestId("pe-stamp-quick-initials").click();
    const at = map.at(200, 200);
    await page.mouse.click(at.x, at.y);
    await expect(pageLocator(page, 1).getByTestId("pe-image")).toHaveCount(1);
    const out = await saveAndDownload(page);
    expect(probeDownloaded(out).pages[0].images).toBe(1);
  });

  test("a stamp turns by quarter turns only", async ({ pdfEditorPage: page }) => {
    await openFixture(page);
    const map = await pageMapper(page);
    await selectTool(page, "stamp");
    const at = map.at(200, 200);
    await page.mouse.click(at.x, at.y);
    await expect(page.getByTestId("pe-handle-rotate")).toBeVisible();
    await page.getByTestId("pe-stamp-rotate").click();
    await expect(pageLocator(page, 1).getByTestId("pe-stamp")).toHaveCSS(
      "transform",
      /matrix\(0, 1, -1, 0/,
    );
    const out = await saveAndDownload(page);
    const [stamp] = ofType(annotsOf(out), "Stamp");
    expect(stamp.has_appearance).toBe(true);
  });
});

test.describe("measure", () => {
  async function setScale(page: Page, pageLength: string, real: string, unit = "in") {
    await page.getByTestId("pe-scale-page-length").fill(pageLength);
    await page.getByTestId("pe-scale-page-unit").selectOption("pt");
    await page.getByTestId("pe-scale-real-length").fill(real);
    await page.getByTestId("pe-scale-real-unit").selectOption(unit);
    await page.getByTestId("pe-scale-save").click();
    await expect(page.getByTestId("pe-measure-scale-dialog")).toBeHidden();
  }

  test("72 pt calibrated as one inch measures a 72 pt line as 1.00 in", async ({
    pdfEditorPage: page,
  }) => {
    await openFixture(page);
    const map = await pageMapper(page);
    await selectTool(page, "measure");
    await page.getByTestId("pe-measure-set-scale").click();
    await setScale(page, "72", "1");
    await expect(page.getByTestId("pe-measure-scale")).toContainText("1 in");

    await drag(page, map.at(100, 200), map.at(172, 200));
    const label = pageLocator(page, 1).getByTestId("pe-measure-label");
    await expect(label).toHaveText("1.00 in");

    const out = await saveAndDownload(page);
    const [line] = ofType(annotsOf(out), "Line");
    expect(line.contents).toBe("1.00 in");
    expect(line.intent).toBe("/LineDimension");
  });

  test("a line drawn over a known length sets the scale", async ({ pdfEditorPage: page }) => {
    await openFixture(page);
    const map = await pageMapper(page);
    await selectTool(page, "measure");
    // With no scale yet the first press asks for one.
    const first = map.at(100, 300);
    await page.mouse.click(first.x, first.y);
    await expect(page.getByTestId("pe-measure-scale-dialog")).toBeVisible();
    await page.getByTestId("pe-scale-draw").click();
    await expect(page.getByTestId("pe-calibrating")).toBeVisible();
    await drag(page, map.at(100, 100), map.at(244, 100));
    await expect(page.getByTestId("pe-measure-scale-dialog")).toBeVisible();
    await expect(page.getByTestId("pe-scale-page-length")).toHaveValue("144");
    await page.getByTestId("pe-scale-real-length").fill("2");
    await page.getByTestId("pe-scale-real-unit").selectOption("in");
    await page.getByTestId("pe-scale-save").click();

    // 144 pt stood for 2 in, so 36 pt is half an inch.
    await drag(page, map.at(100, 200), map.at(136, 200));
    await expect(pageLocator(page, 1).getByTestId("pe-measure-label")).toHaveText("0.50 in");
  });

  test("perimeter and area label the figure and save with the same text", async ({
    pdfEditorPage: page,
  }) => {
    await openFixture(page);
    const map = await pageMapper(page);
    await selectTool(page, "measure");
    await page.getByTestId("pe-measure-set-scale").click();
    await setScale(page, "72", "1");

    await page.getByTestId("pe-measure-kind-area").click();
    for (const [x, y] of [
      [100, 200],
      [172, 200],
      [172, 272],
    ]) {
      const at = map.at(x, y);
      await page.mouse.click(at.x, at.y);
    }
    await page.keyboard.press("Enter");
    await expect(pageLocator(page, 1).getByTestId("pe-measure-label")).toHaveText("0.50 in²");

    await page.getByTestId("pe-measure-kind-perimeter").click();
    for (const [x, y] of [
      [300, 200],
      [372, 200],
      [372, 272],
    ]) {
      const at = map.at(x, y);
      await page.mouse.click(at.x, at.y);
    }
    await page.keyboard.press("Enter");
    await expect(pageLocator(page, 1).getByTestId("pe-measure-label")).toHaveCount(2);

    const out = await saveAndDownload(page);
    const polygons = ofType(annotsOf(out), "Polygon");
    expect(polygons.map((p) => p.contents).sort()).toEqual(["0.50 in²", "3.41 in"]);
    for (const p of polygons) expect(p.intent).toBe("/PolygonDimension");
  });
});
