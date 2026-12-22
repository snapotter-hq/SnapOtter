import { spawnSync } from "node:child_process";
import path from "node:path";
import type { Page } from "@playwright/test";
import {
  buildFixturePdf,
  expect,
  type FixturePage,
  IMAGE_FIXTURE,
  openPdf,
  pageLocator,
  probeDownloaded,
  probePython,
  saveAndDownload,
  selectTool,
  test,
  waitForPageRendered,
} from "./helpers";

// Header/footer, Bates numbers and watermarks are written by the server onto
// the output pages. Each check reads the saved file with PyMuPDF; the live
// preview is checked in the DOM against the same placement.

const PROBE_SCRIPT = path.join(process.cwd(), "tests", "helpers", "fitz_probe.py");

function body(label: string): FixturePage {
  return { words: [{ text: label, x: 100, y: 400, size: 24 }] };
}

async function openFixture(page: Page, pages: FixturePage[]) {
  const file = buildFixturePdf(test.info().outputPath("marks.pdf"), pages);
  await openPdf(page, file);
  await waitForPageRendered(page, 1);
}

async function openMark(page: Page, kind: "headerFooter" | "bates" | "watermark") {
  await page.getByTestId("pe-document-menu-toggle").click();
  await page.getByTestId(`pe-document-menu-${kind}`).click();
}

interface DictLine {
  text: string;
  dir: [number, number];
  bbox: [number, number, number, number];
}

/** Lines of one page: text, writing direction and box turned into the displayed frame (MuPDF extracts in the unrotated one). */
function pageLines(pdf: string, pageIndex: number): DictLine[] {
  const code = `
import fitz, json, sys
doc = fitz.open(sys.argv[1])
page = doc[int(sys.argv[2])]
out = []
m = page.rotation_matrix
for block in page.get_text("dict")["blocks"]:
    for line in block.get("lines", []):
        dx, dy = line["dir"]
        shown = fitz.Rect(line["bbox"]) * m
        out.append({"text": "".join(s["text"] for s in line["spans"]), "dir": [m.a * dx + m.c * dy, m.b * dx + m.d * dy], "bbox": [shown.x0, shown.y0, shown.x1, shown.y1]})
print(json.dumps(out))
`;
  const res = spawnSync(probePython(), ["-c", code, pdf, String(pageIndex)], { encoding: "utf8" });
  if (res.status !== 0) throw new Error(`line probe failed: ${res.stderr}`);
  return JSON.parse(res.stdout) as DictLine[];
}

function inkBox(pdf: string, pageIndex: number, color: "dark" | "red" | "blue") {
  const res = spawnSync(
    probePython(),
    [PROBE_SCRIPT, JSON.stringify({ op: "ink", pdf, page: pageIndex, color })],
    { encoding: "utf8" },
  );
  if (res.status !== 0) throw new Error(`ink probe failed: ${res.stderr}`);
  return JSON.parse(res.stdout) as { bbox: [number, number, number, number] | null };
}

test.describe("header, footer, Bates and watermark", () => {
  test("a header with page tokens skips the first page, and undo and remove clear it", async ({
    pdfEditorPage: page,
  }) => {
    await openFixture(page, [body("One"), body("Two"), body("Three")]);
    await openMark(page, "headerFooter");
    await page.getByTestId("pe-hf-header-center").fill("Hdr ");
    await page.getByTestId("pe-hf-token-page").click();
    await page.getByTestId("pe-hf-header-center").press("End");
    await page.getByTestId("pe-hf-header-center").pressSequentially("/");
    await page.getByTestId("pe-hf-token-pages").click();
    await expect(page.getByTestId("pe-hf-header-center")).toHaveValue("Hdr {page}/{pages}");
    await page.getByTestId("pe-hf-footer-right").fill("");
    await page.getByTestId("pe-hf-skip-first").check();

    // Live preview on the pages, tokens resolved per output page, none on page 1.
    const preview = (n: number) => pageLocator(page, n).getByTestId("pe-header-footer-preview");
    await expect(preview(1)).toHaveCount(0);
    await expect(preview(2)).toHaveText("Hdr 2/3");

    await page.getByTestId("pe-hf-dialog-apply").click();
    await expect(page.getByTestId("pe-hf-dialog")).toHaveCount(0);
    await pageLocator(page, 3).scrollIntoViewIfNeeded();
    await expect(preview(3)).toHaveText("Hdr 3/3");

    const out = await saveAndDownload(page);
    const probed = probeDownloaded(out);
    expect(probed.pages[0].text).not.toContain("Hdr");
    expect(probed.pages[1].text).toContain("Hdr 2/3");
    expect(probed.pages[2].text).toContain("Hdr 3/3");
    // Header sits in the top margin (24 pt), upright.
    const line = pageLines(out, 1).find((l) => l.text.includes("Hdr 2/3"));
    expect(line?.dir[0]).toBeCloseTo(1, 1);
    expect(line?.bbox[1]).toBeLessThan(40);

    // One undo step takes the whole header away.
    await page.getByTestId("pe-topbar-undo").click();
    await expect(preview(2)).toHaveCount(0);
    await page.getByTestId("pe-topbar-redo").click();
    await expect(preview(2)).toHaveText("Hdr 2/3");

    // Remove from the dialog.
    await openMark(page, "headerFooter");
    await page.getByTestId("pe-hf-dialog-remove").click();
    await expect(preview(2)).toHaveCount(0);
    const cleared = probeDownloaded(await saveAndDownload(page));
    expect(cleared.pages[1].text).not.toContain("Hdr");
  });

  test("{date} and {title} resolve as the server resolves them", async ({
    pdfEditorPage: page,
  }) => {
    const file = buildFixturePdf(test.info().outputPath("titled.pdf"), [body("One")], {
      metadata: { title: "Contract X" },
    });
    await openPdf(page, file);
    await waitForPageRendered(page, 1);
    await openMark(page, "headerFooter");
    await page.getByTestId("pe-hf-header-left").fill("{title} {date}");
    const today = new Date().toISOString().slice(0, 10);
    await expect(pageLocator(page, 1).getByTestId("pe-header-footer-preview").first()).toHaveText(
      `Contract X ${today}`,
    );
    await page.getByTestId("pe-hf-dialog-apply").click();
    const probed = probeDownloaded(await saveAndDownload(page));
    expect(probed.pages[0].text).toContain(`Contract X ${today}`);
  });

  test("Bates numbers count from the first stamped page, zero padded", async ({
    pdfEditorPage: page,
  }) => {
    await openFixture(page, [body("One"), body("Two"), body("Three")]);
    await openMark(page, "bates");
    await page.getByTestId("pe-bates-prefix").fill("ABC");
    await page.getByTestId("pe-bates-range-scope-range").check();
    await page.getByTestId("pe-bates-range-from").fill("2");
    await page.getByTestId("pe-bates-range-to").fill("3");
    await expect(page.getByTestId("pe-bates-sample")).toHaveText("ABC000001");
    await expect(pageLocator(page, 1).getByTestId("pe-bates-preview")).toHaveCount(0);
    await expect(pageLocator(page, 2).getByTestId("pe-bates-preview")).toHaveText("ABC000001");
    await pageLocator(page, 3).scrollIntoViewIfNeeded();
    await expect(pageLocator(page, 3).getByTestId("pe-bates-preview")).toHaveText("ABC000002");
    await page.getByTestId("pe-bates-dialog-apply").click();

    const probed = probeDownloaded(await saveAndDownload(page));
    expect(probed.pages[0].text).not.toContain("ABC0");
    expect(probed.pages[1].text).toContain("ABC000001");
    expect(probed.pages[2].text).toContain("ABC000002");
  });

  test("a text watermark under the content keeps the page text visible", async ({
    pdfEditorPage: page,
  }) => {
    await openFixture(page, [body("Body text")]);
    await openMark(page, "watermark");
    await expect(page.getByTestId("pe-wm-dialog-apply")).toBeDisabled();
    await page.getByTestId("pe-wm-text").fill("DRAFT");
    await expect(pageLocator(page, 1).getByTestId("pe-watermark-preview")).toHaveCount(1);
    await page.getByTestId("pe-wm-layer-under").click();
    await expect(pageLocator(page, 1).locator('[data-layer="under"]')).toHaveCount(1);
    await page.locator("#pe-wm-opacity-input").fill("30");
    await page.getByTestId("pe-wm-dialog-apply").click();
    await expect(pageLocator(page, 1).getByTestId("pe-watermark-preview")).toHaveCount(1);

    const out = await saveAndDownload(page);
    const probed = probeDownloaded(out);
    expect(probed.pages[0].text).toContain("DRAFT");
    expect(probed.pages[0].text).toContain("Body text");
    // The body word is still drawn dark on top of the pale watermark.
    const dark = inkBox(out, 0, "dark").bbox;
    expect(dark).not.toBeNull();
    const lines = pageLines(out, 0);
    const bodyLine = lines.find((l) => l.text.includes("Body text"));
    expect(bodyLine).toBeDefined();
    if (dark && bodyLine) {
      expect(dark[0]).toBeLessThanOrEqual(bodyLine.bbox[0] + 2);
      expect(dark[2]).toBeGreaterThanOrEqual(bodyLine.bbox[2] - 2);
    }
  });

  test("a tiled image watermark places the same grid as the preview", async ({
    pdfEditorPage: page,
  }) => {
    await openFixture(page, [body("One"), body("Two")]);
    await openMark(page, "watermark");
    await page.getByTestId("pe-wm-kind-image").click();
    await expect(page.getByTestId("pe-wm-dialog-apply")).toBeDisabled();
    await page.getByTestId("pe-wm-image-input").setInputFiles(IMAGE_FIXTURE);
    await expect(page.getByTestId("pe-wm-dialog-apply")).toBeEnabled();
    await page.locator("#pe-wm-rotation-input").fill("0");
    await page.getByTestId("pe-wm-layout-tile").click();
    // 595 x 842 page, image 200 x 150 fitted to a quarter of the short side, 24 pt gaps: 5 x 8.
    await expect(pageLocator(page, 1).getByTestId("pe-watermark-preview")).toHaveCount(40);
    await page.getByTestId("pe-wm-dialog-apply").click();

    const probed = probeDownloaded(await saveAndDownload(page));
    for (const pdfPage of probed.pages) {
      expect(pdfPage.imageRects.length).toBeGreaterThanOrEqual(12);
    }
  });

  test("a header on a rotated page reads upright in the preview and the file", async ({
    pdfEditorPage: page,
  }) => {
    await openFixture(page, [{ ...body("Turned"), rotation: 90 }, body("Plain")]);
    await openMark(page, "headerFooter");
    await page.getByTestId("pe-hf-header-left").fill("UPRIGHT");
    await page.getByTestId("pe-hf-footer-right").fill("");

    // Preview: inside the displayed (landscape) page, near its top edge.
    const pageBox = await pageLocator(page, 1).boundingBox();
    const markBox = await pageLocator(page, 1)
      .getByTestId("pe-header-footer-preview")
      .boundingBox();
    if (!pageBox || !markBox) throw new Error("no boxes");
    expect(pageBox.width).toBeGreaterThan(pageBox.height);
    expect(markBox.width).toBeGreaterThan(markBox.height);
    expect(markBox.y - pageBox.y).toBeLessThan(pageBox.height * 0.1);
    expect(markBox.x).toBeGreaterThanOrEqual(pageBox.x);

    await page.getByTestId("pe-hf-dialog-apply").click();
    const out = await saveAndDownload(page);
    const probed = probeDownloaded(out);
    expect(probed.pages[0].rotation).toBe(90);
    const line = pageLines(out, 0).find((l) => l.text.includes("UPRIGHT"));
    expect(line).toBeDefined();
    // Displayed frame: horizontal text line, close to the top of the displayed page.
    expect(line?.dir[0]).toBeCloseTo(1, 1);
    expect(Math.abs(line?.dir[1] ?? 1)).toBeLessThan(0.1);
    expect(line?.bbox[1]).toBeLessThan(40);
  });

  test("the preview follows the view rotation", async ({ pdfEditorPage: page }) => {
    await openFixture(page, [body("One")]);
    await openMark(page, "headerFooter");
    await page.getByTestId("pe-hf-header-left").fill("TURNED");
    await page.getByTestId("pe-hf-dialog-apply").click();
    await page.getByTestId("pe-view-rotate").click();
    const pageBox = await pageLocator(page, 1).boundingBox();
    const markBox = await pageLocator(page, 1)
      .getByTestId("pe-header-footer-preview")
      .first()
      .boundingBox();
    if (!pageBox || !markBox) throw new Error("no boxes");
    // Quarter turn clockwise: the header runs down the right edge.
    expect(markBox.height).toBeGreaterThan(markBox.width);
    expect(markBox.x + markBox.width).toBeGreaterThan(pageBox.x + pageBox.width * 0.85);
    expect(markBox.x).toBeGreaterThanOrEqual(pageBox.x - 1);
    expect(markBox.y).toBeGreaterThanOrEqual(pageBox.y - 1);
  });

  test("a header on a cropped page sits where the preview shows it", async ({
    pdfEditorPage: page,
  }) => {
    await openFixture(page, [body("Cropped")]);
    await selectTool(page, "crop");
    await page.getByTestId("pe-crop-unit-pt").click();
    // Crop (100, 150, 500, 650) of the 595 x 842 page.
    for (const [edge, value] of [
      ["left", 100],
      ["top", 150],
      ["right", 95],
      ["bottom", 192],
    ] as const) {
      await page.getByTestId(`pe-crop-margin-${edge}`).fill(String(value));
    }
    await page.getByTestId("pe-crop-apply").click();
    await expect(page.getByTestId("pe-crop-rect").first()).toHaveAttribute("data-draft", "false");
    await selectTool(page, "select");

    await openMark(page, "headerFooter");
    await page.getByTestId("pe-hf-header-left").fill("CROPHDR");
    await page.getByTestId("pe-hf-footer-right").fill("");
    await page.getByTestId("pe-hf-dialog-apply").click();

    const pageBox = await pageLocator(page, 1).boundingBox();
    const markBox = await pageLocator(page, 1)
      .getByTestId("pe-header-footer-preview")
      .boundingBox();
    if (!pageBox || !markBox) throw new Error("no boxes");
    const scale = pageBox.width / 400;
    expect(pageBox.height / scale).toBeCloseTo(500, 0);
    const preview = {
      x: (markBox.x - pageBox.x) / scale,
      y: (markBox.y - pageBox.y) / scale,
      width: markBox.width / scale,
    };
    // The margin is measured from the visible (cropped) page.
    expect(preview.x).toBeCloseTo(24, 0);
    expect(preview.y).toBeCloseTo(24, 0);
    expect(preview.width).toBeCloseTo(400 - 48, 0);

    const out = await saveAndDownload(page);
    const line = pageLines(out, 0).find((l) => l.text.includes("CROPHDR"));
    if (!line) throw new Error("header line not in the file");
    // MuPDF reports text from the top-left of the saved crop box.
    expect(Math.abs(line.bbox[0] - preview.x)).toBeLessThan(3);
    expect(Math.abs(line.bbox[1] - preview.y)).toBeLessThan(6);
  });

  test("the phone adds a footer from the top bar @mobile", async ({ pdfEditorPage: page }) => {
    await openFixture(page, [body("One"), body("Two")]);
    await openMark(page, "headerFooter");
    await page.getByTestId("pe-hf-footer-center").fill("Footer {page}");
    await page.getByTestId("pe-hf-footer-right").fill("");
    await page.getByTestId("pe-hf-dialog-apply").scrollIntoViewIfNeeded();
    await page.getByTestId("pe-hf-dialog-apply").click();
    const probed = probeDownloaded(await saveAndDownload(page));
    expect(probed.pages[0].text).toContain("Footer 1");
    expect(probed.pages[1].text).toContain("Footer 2");
  });
});
