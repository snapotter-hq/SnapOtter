import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import {
  buildFixturePdf,
  expect,
  IMAGE_FIXTURE,
  MULTIPAGE_PDF,
  openPdf,
  pageLocator,
  probeDownloaded,
  probePixel,
  probeTextIn,
  saveAndDownload,
  selectTool,
  test,
  waitForPageRendered,
} from "./helpers";

// Each spec adds content through the real tools on page 1 of the six-page
// Letter fixture (its text "Page 1" sits at about x 72-148, y 66-99), saves,
// and reads the downloaded PDF back with PyMuPDF.
const LETTER_WIDTH = 612;
const IMAGE_COLOR: [number, number, number] = [255, 100, 50];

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

async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await page.mouse.up();
}

const objects = (page: Page) => pageLocator(page, 1).getByTestId("pe-object");

/** Click with the text tool at (x, y) and type `text` into the new box, then leave it. */
async function addTextBox(page: Page, x: number, y: number, text: string) {
  const map = await pageMapper(page);
  await selectTool(page, "textBox");
  const at = map.at(x, y);
  await page.mouse.click(at.x, at.y);
  const editor = page.getByTestId("pe-text-editor");
  await expect(editor).toBeFocused();
  await page.keyboard.type(text);
  await page.keyboard.press("Escape");
  await expect(editor).toHaveCount(0);
  await expect(pageLocator(page, 1).getByTestId("pe-text-box")).toContainText(text);
}

function close(actual: number, expected: number, tolerance: number) {
  expect(Math.abs(actual - expected), `${actual} vs ${expected}`).toBeLessThanOrEqual(tolerance);
}

test.describe("add content", () => {
  test("a clicked text box saves its text inside its box", async ({ pdfEditorPage: page }) => {
    await openFixture(page);
    await addTextBox(page, 100, 400, "Hello from e2e");
    await expect(page.getByTestId("pe-properties")).toHaveAttribute("data-section", "textBox");

    const out = await saveAndDownload(page);
    // The default box is 200 x 40 pt with its top-left at the click.
    expect(probeTextIn(out, 0, [98, 398, 302, 442])).toContain("Hello from e2e");
    expect(probeTextIn(out, 0, [0, 0, 612, 390])).not.toContain("Hello");
  });

  test("an image lands where the page was clicked", async ({ pdfEditorPage: page }) => {
    await openFixture(page);
    const map = await pageMapper(page);
    await selectTool(page, "image");
    const at = map.at(306, 500);
    const chooser = page.waitForEvent("filechooser");
    await page.mouse.click(at.x, at.y);
    await (await chooser).setFiles(IMAGE_FIXTURE);
    await expect(pageLocator(page, 1).getByTestId("pe-image-picture")).toBeVisible();
    await expect(page.getByTestId("pe-properties")).toHaveAttribute("data-section", "image");

    const out = await saveAndDownload(page);
    const probed = probeDownloaded(out);
    expect(probed.pages[0].images).toBe(1);
    // A 200 x 150 px picture is 200 x 150 pt, centred on the click.
    const rgb = probePixel(out, 0, 306, 500);
    for (const [i, v] of rgb.entries()) close(v, IMAGE_COLOR[i], 12);
    const outside = probePixel(out, 0, 306, 420);
    expect(outside).toEqual([255, 255, 255]);
  });

  test("whiteout covers text without removing it", async ({ pdfEditorPage: page }) => {
    await openFixture(page);
    const map = await pageMapper(page);
    await selectTool(page, "whiteout");
    await drag(page, map.at(60, 55), map.at(160, 110));
    await expect(objects(page)).toHaveCount(1);
    await expect(page.getByTestId("pe-whiteout-explainer")).toBeVisible();

    const out = await saveAndDownload(page);
    // The "P" of "Page 1" is painted over...
    expect(probePixel(out, 0, 78, 85)).toEqual([255, 255, 255]);
    // ...but whiteout is not redaction: the text is still in the file.
    expect(probeDownloaded(out).pages[0].text).toContain("Page 1");
  });

  test("a drawn link opens a web address", async ({ pdfEditorPage: page }) => {
    await openFixture(page);
    const map = await pageMapper(page);
    await selectTool(page, "link");
    await drag(page, map.at(300, 300), map.at(420, 330));
    const dialog = page.getByTestId("pe-link-dialog");
    await expect(dialog).toBeVisible();
    await page.getByTestId("pe-link-url").fill("javascript:alert(1)");
    await page.getByTestId("pe-link-save").click();
    await expect(dialog.getByRole("alert")).toBeVisible();
    await page.getByTestId("pe-link-url").fill("example.com/docs");
    await page.getByTestId("pe-link-save").click();
    await expect(dialog).toHaveCount(0);
    await expect(pageLocator(page, 1).getByTestId("pe-link")).toBeVisible();

    const links = probeDownloaded(await saveAndDownload(page)).pages[0].links;
    expect(links).toHaveLength(1);
    expect(links[0].uri).toBe("https://example.com/docs");
    const [x0, y0, x1, y1] = links[0].rect;
    close(x0, 300, 2);
    close(y0, 300, 2);
    close(x1, 420, 2);
    close(y1, 330, 2);
  });

  test("a drawn link jumps to a chosen page", async ({ pdfEditorPage: page }) => {
    await openFixture(page);
    const map = await pageMapper(page);
    await selectTool(page, "link");
    await drag(page, map.at(300, 500), map.at(420, 530));
    await page.getByTestId("pe-link-kind-page").click();
    await page.getByTestId("pe-link-page-3").click();
    await page.getByTestId("pe-link-save").click();
    await expect(page.getByTestId("pe-link-dialog")).toHaveCount(0);

    const links = probeDownloaded(await saveAndDownload(page)).pages[0].links;
    expect(links).toHaveLength(1);
    expect(links[0].page).toBe(2);
  });

  test("a text box turned 30 degrees with the handle stays extractable", async ({
    pdfEditorPage: page,
  }) => {
    await openFixture(page);
    await addTextBox(page, 200, 400, "Turned text");
    // Escape ends typing and keeps the box selected, with its handles.
    const handle = page.getByTestId("pe-handle-rotate");
    const hb = await handle.boundingBox();
    const map = await pageMapper(page);
    if (!hb) throw new Error("no rotate handle");
    const start = { x: hb.x + hb.width / 2, y: hb.y + hb.height / 2 };
    // Sweep the handle 30 degrees clockwise about the box centre (300, 420).
    const c = map.at(300, 420);
    const rad = (30 * Math.PI) / 180;
    const dx = start.x - c.x;
    const dy = start.y - c.y;
    const end = {
      x: c.x + dx * Math.cos(rad) - dy * Math.sin(rad),
      y: c.y + dx * Math.sin(rad) + dy * Math.cos(rad),
    };
    await drag(page, start, end);
    const transform = await pageLocator(page, 1)
      .getByTestId("pe-text-box")
      .evaluate((el) => (el as HTMLElement).style.transform);
    const angle = Number(/rotate\(([-\d.]+)deg\)/.exec(transform)?.[1]);
    close(angle, 30, 2);

    const probed = probeDownloaded(await saveAndDownload(page));
    expect(probed.pages[0].text.replace(/\s+/g, " ")).toContain("Turned text");
  });

  test("undo removes a typed text box in one step", async ({ pdfEditorPage: page }) => {
    await openFixture(page);
    await addTextBox(page, 100, 250, "Undo me");
    await expect(objects(page)).toHaveCount(1);
    await page.keyboard.press("ControlOrMeta+z");
    await expect(objects(page)).toHaveCount(0);
    await page.keyboard.press("ControlOrMeta+Shift+z");
    await expect(pageLocator(page, 1).getByTestId("pe-text-box")).toHaveText("Undo me");
  });

  test("an empty text box disappears when typing ends", async ({ pdfEditorPage: page }) => {
    await openFixture(page);
    const map = await pageMapper(page);
    await selectTool(page, "textBox");
    const at = map.at(100, 250);
    await page.mouse.click(at.x, at.y);
    await expect(page.getByTestId("pe-text-editor")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(objects(page)).toHaveCount(0);
  });

  test("an image file dropped on a page lands at the drop point", async ({
    pdfEditorPage: page,
  }) => {
    await openFixture(page);
    const map = await pageMapper(page);
    const at = map.at(200, 300);
    const bytes = readFileSync(IMAGE_FIXTURE).toString("base64");
    const transfer = await page.evaluateHandle((b64) => {
      const data = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const dt = new DataTransfer();
      dt.items.add(new File([data], "drop.png", { type: "image/png" }));
      return dt;
    }, bytes);
    const target = pageLocator(page, 1).locator(".pdf-editor-page");
    await target.dispatchEvent("dragover", {
      dataTransfer: transfer,
      clientX: at.x,
      clientY: at.y,
    });
    await target.dispatchEvent("drop", { dataTransfer: transfer, clientX: at.x, clientY: at.y });
    await expect(pageLocator(page, 1).getByTestId("pe-image-picture")).toBeVisible();

    const out = await saveAndDownload(page);
    for (const [i, v] of probePixel(out, 0, 200, 300).entries()) close(v, IMAGE_COLOR[i], 12);
    // 200 x 150 centred on the drop: its left edge is at x 100.
    expect(probePixel(out, 0, 95, 300)).toEqual([255, 255, 255]);
    for (const [i, v] of probePixel(out, 0, 105, 300).entries()) close(v, IMAGE_COLOR[i], 12);
  });

  test("pasting a system picture places it even after copying an object", async ({
    pdfEditorPage: page,
  }) => {
    await openFixture(page);
    const map = await pageMapper(page);
    await selectTool(page, "whiteout");
    await drag(page, map.at(60, 200), map.at(160, 250));
    await expect(objects(page)).toHaveCount(1);
    await selectTool(page, "select");
    const wo = map.at(110, 225);
    await page.mouse.click(wo.x, wo.y);
    await page.keyboard.press("ControlOrMeta+c");

    const bytes = readFileSync(IMAGE_FIXTURE).toString("base64");
    await page.evaluate((b64) => {
      const data = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const clipboardData = new DataTransfer();
      clipboardData.items.add(new File([data], "pasted.png", { type: "image/png" }));
      document.body.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true }));
    }, bytes);
    await expect(pageLocator(page, 1).getByTestId("pe-image-picture")).toBeVisible();
    // The picture won over the copied whiteout: one whiteout, one image.
    await expect(objects(page)).toHaveCount(2);
    await expect(pageLocator(page, 1).getByTestId("pe-whiteout")).toHaveCount(1);
  });

  test("text too big for its box previews shrunk, as the server saves it", async ({
    pdfEditorPage: page,
  }) => {
    await openFixture(page);
    await addTextBox(page, 100, 400, "Hello");
    const box = pageLocator(page, 1).getByTestId("pe-text-box");
    await expect(box).toHaveAttribute("data-fit-scale", "1.000");
    await expect(page.getByTestId("pe-text-overflow")).toHaveCount(0);

    const size = page.locator("#pe-text-size-input");
    await size.fill("60");
    await size.press("Enter");
    await expect(page.getByTestId("pe-text-overflow")).toBeVisible();
    await expect(page.getByTestId("pe-text-overflow-note")).toBeVisible();
    const scale = Number(await box.getAttribute("data-fit-scale"));
    expect(scale).toBeLessThan(0.8);
    expect(scale).toBeGreaterThan(0.3);

    // An annotation does not shrink, and draws with a standard font.
    await page.getByTestId("pe-text-mode-annotation").click();
    await expect(page.getByTestId("pe-text-overflow")).toHaveCount(0);
    const family = await box.evaluate(
      (el) => getComputedStyle(el.firstElementChild as Element).fontFamily,
    );
    expect(family.startsWith("Helvetica")).toBe(true);
  });

  test("cropping an image hides the part dragged away", async ({ pdfEditorPage: page }) => {
    await openFixture(page);
    const map = await pageMapper(page);
    await selectTool(page, "image");
    const at = map.at(306, 300);
    const chooser = page.waitForEvent("filechooser");
    await page.mouse.click(at.x, at.y);
    await (await chooser).setFiles(IMAGE_FIXTURE);
    await expect(pageLocator(page, 1).getByTestId("pe-image-picture")).toBeVisible();
    await page.getByTestId("pe-image-crop").click();
    // The picture spans x 206-406; pull its left edge in by 100 pt.
    const handle = page.getByTestId("pe-crop-w");
    const hb = await handle.boundingBox();
    if (!hb) throw new Error("no crop handle");
    const from = { x: hb.x + hb.width / 2, y: hb.y + hb.height / 2 };
    await drag(page, from, { x: from.x + 100 * map.scale, y: from.y });
    await page.getByTestId("pe-image-crop").click();

    const out = await saveAndDownload(page);
    expect(probePixel(out, 0, 250, 300)).toEqual([255, 255, 255]);
    for (const [i, v] of probePixel(out, 0, 350, 300).entries()) close(v, IMAGE_COLOR[i], 12);
  });

  test("an existing link can be retargeted or removed", async ({ pdfEditorPage: page }) => {
    const pdf = buildFixturePdf(test.info().outputPath("links.pdf"), [
      {
        width: 612,
        height: 792,
        words: [{ text: "Links", x: 72, y: 80 }],
        links: [
          { rect: [100, 200, 300, 230], uri: "https://old.example/a" },
          { rect: [100, 400, 300, 430], uri: "https://old.example/b" },
        ],
      },
    ]);
    await openPdf(page, pdf);
    await waitForPageRendered(page, 1);
    await expect(pageLocator(page, 1).locator('[data-inspected="true"]')).toBeAttached();
    const map = await pageMapper(page);
    await selectTool(page, "link");
    await expect(pageLocator(page, 1).getByTestId("pe-existing-link")).toHaveCount(2);

    // Retarget the first link.
    const first = map.at(200, 215);
    await page.mouse.click(first.x, first.y);
    await expect(page.getByTestId("pe-link-url")).toHaveValue("https://old.example/a");
    await page.getByTestId("pe-link-url").fill("https://new.example/a");
    await page.getByTestId("pe-link-save").click();
    // Remove the second.
    const second = map.at(200, 415);
    await page.mouse.click(second.x, second.y);
    await page.getByTestId("pe-link-delete").click();
    await expect(pageLocator(page, 1).getByTestId("pe-existing-link")).toHaveCount(0);

    const links = probeDownloaded(await saveAndDownload(page)).pages[0].links;
    expect(links.map((l) => l.uri)).toEqual(["https://new.example/a"]);
    close(links[0].rect[1], 200, 2);
  });

  test("adds a text box from the phone's tool sheet @mobile", async ({ pdfEditorPage: page }) => {
    await openFixture(page);
    await selectTool(page, "textBox");
    const map = await pageMapper(page);
    const at = map.at(100, 400);
    await page.touchscreen.tap(at.x, at.y);
    const editor = page.getByTestId("pe-text-editor");
    await expect(editor).toBeFocused();
    await page.keyboard.type("Hello phone");
    await expect(editor).toHaveText("Hello phone");

    const out = await saveAndDownload(page);
    expect(probeTextIn(out, 0, [98, 398, 302, 442])).toContain("Hello phone");
  });
});
