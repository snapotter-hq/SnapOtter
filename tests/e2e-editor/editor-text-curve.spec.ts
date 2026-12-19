import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { createNewDocument, expect, test } from "./helpers";

// Bounds of the dark pixels Konva has painted, in canvas device pixels. The
// document is created blank white, so anything dark is text ink (the orange
// selection handles are too bright to pass the threshold, and the object is
// deselected before every measurement).
async function inkBounds(page: Page) {
  return page
    .locator("canvas")
    .first()
    .evaluate((el: HTMLCanvasElement) => {
      const ctx = el.getContext("2d");
      if (!ctx) return null;
      const { data, width, height } = ctx.getImageData(0, 0, el.width, el.height);
      let minX = width;
      let minY = height;
      let maxX = -1;
      let maxY = -1;
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          const i = (y * width + x) * 4;
          if (data[i + 3] > 0 && data[i] < 96 && data[i + 1] < 96 && data[i + 2] < 96) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
      }
      if (maxX < 0) return null;
      return { width: maxX - minX + 1, height: maxY - minY + 1 };
    });
}

async function canvasBox(page: Page) {
  const canvas = page.locator("canvas").first();
  await expect(canvas).toBeVisible();
  const box = await canvas.boundingBox();
  if (!box) throw new Error("editor stage has no box");
  return box;
}

/** Place point text at 200,300 and commit it with Enter. */
async function placeText(page: Page, box: Awaited<ReturnType<typeof canvasBox>>, text: string) {
  await page.keyboard.press("t");
  await expect(page.locator('[data-tool-active="true"]')).toHaveAttribute("data-tool", "text");
  await page.mouse.click(box.x + 200, box.y + 300);
  const editor = page.locator("textarea");
  await expect(editor).toBeVisible();
  await page.keyboard.type(text);
  await page.keyboard.press("Enter");
  await expect(editor).toHaveCount(0);
}

async function selectText(page: Page, box: Awaited<ReturnType<typeof canvasBox>>) {
  await page.keyboard.press("v");
  await expect(page.locator('[data-tool-active="true"]')).toHaveAttribute("data-tool", "move");
  await page.mouse.click(box.x + 205, box.y + 305);
  await expect(page.getByTestId("text-options")).toBeVisible();
}

async function deselect(page: Page, box: Awaited<ReturnType<typeof canvasBox>>) {
  await page.mouse.click(box.x + 20, box.y + 20);
  await expect(page.locator("[data-testid='text-options']")).toHaveCount(0);
}

test.describe("Editor curved text", () => {
  test.beforeEach(async ({ editorPage: page }) => {
    await createNewDocument(page);
  });

  test("curving selected text lays the glyphs along an arc", async ({ editorPage: page }) => {
    const box = await canvasBox(page);
    await placeText(page, box, "CURVED");
    // Leave the text tool before deselecting: its options bar shows even with
    // nothing selected, and a click on the canvas would start another text.
    await page.keyboard.press("v");
    await expect(page.locator('[data-tool-active="true"]')).toHaveAttribute("data-tool", "move");
    await deselect(page, box);

    const straight = await inkBounds(page);
    expect(straight).not.toBeNull();
    // Straight point text is wider than it is tall.
    expect(straight?.width ?? 0).toBeGreaterThan(straight?.height ?? 0);

    await selectText(page, box);
    const toggle = page.getByTestId("text-curve-toggle");
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");

    // The curve controls show the default radius and arc span.
    const radius = page.getByLabel("Curve radius");
    await expect(radius).toHaveValue("200");
    await expect(page.getByLabel("Arc angle")).toHaveValue("180");
    await expect(
      page.getByRole("button", { name: "Text on the bottom of the arc" }),
    ).toHaveAttribute("aria-pressed", "false");

    await deselect(page, box);
    const curved = await inkBounds(page);
    expect(curved).not.toBeNull();
    // Along the top arc the run starts at the left edge, where the tangent is
    // vertical: the same string now paints a tall, narrow column instead of a
    // wide, short line.
    expect(curved?.height ?? 0).toBeGreaterThan((straight?.height ?? 0) * 2);
    expect(curved?.width ?? 0).toBeLessThan(straight?.width ?? 0);
  });

  test("curve changes survive undo and redo", async ({ editorPage: page }) => {
    const box = await canvasBox(page);
    await placeText(page, box, "BADGE");
    await selectText(page, box);

    const toggle = page.getByTestId("text-curve-toggle");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");

    // Drive undo and redo from the History panel so the test does not depend on
    // the modifier key mapping.
    await page.locator("[data-testid='tab-history']").click();
    const undo = page.locator("button[aria-label='Undo']");
    const redo = page.locator("button[aria-label='Redo']");

    await undo.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "false");

    await redo.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");

    // The undo step is labelled as a text edit.
    await expect(page.getByText("Edit Text")).toBeVisible();
  });

  test("curved text is exported through the server convert path", async ({ editorPage: page }) => {
    const box = await canvasBox(page);
    await placeText(page, box, "STAMP");
    await selectText(page, box);
    await page.getByTestId("text-curve-toggle").click();
    // Deselect first: the export captures the stage, selection handles included.
    await deselect(page, box);

    await page.keyboard.press("Control+Shift+s");
    await expect(page.getByText("Export Image")).toBeVisible();

    // TIFF is not a canvas format: the editor flattens the stage and posts the
    // PNG to the convert tool, so this covers the server-side export path.
    await page.getByText("TIFF", { exact: true }).click();

    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Export", exact: true }).click();
    const file = await (await download).path();
    expect(file).toBeTruthy();

    const bytes = readFileSync(file as string);
    expect(bytes.length).toBeGreaterThan(0);
    // Either TIFF byte order marker.
    const magic = bytes.subarray(0, 4).toString("latin1");
    expect(magic === "II*\u0000" || magic === "MM\u0000*").toBe(true);
  });
});
