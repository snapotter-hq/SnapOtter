import type { Page } from "@playwright/test";
import { createNewDocument, expect, test } from "./helpers";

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

async function placeText(page: Page, box: Awaited<ReturnType<typeof canvasBox>>, text: string) {
  await page.keyboard.press("t");
  await expect(page.locator('[data-tool-active="true"]')).toHaveAttribute("data-tool", "text");
  await page.mouse.click(box.x + 200, box.y + 300);
  const editor = page.locator("textarea");
  await expect(editor).toBeVisible();
  await expect(editor).toBeFocused();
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

test.describe("Editor text content editing", () => {
  test.beforeEach(async ({ editorPage: page }) => {
    await createNewDocument(page);
  });

  test("edits straight text content in place and supports undo/redo", async ({
    editorPage: page,
  }) => {
    const box = await canvasBox(page);
    await placeText(page, box, "Hi");
    await page.keyboard.press("v");
    await expect(page.locator('[data-tool-active="true"]')).toHaveAttribute("data-tool", "move");
    await deselect(page, box);

    const beforeBounds = await inkBounds(page);
    expect(beforeBounds).not.toBeNull();

    await selectText(page, box);
    const input = page.getByTestId("text-content-input");
    await expect(input).toHaveValue("Hi");

    await input.fill("Hello World!");
    await input.press("Enter");
    await expect(input).toHaveValue("Hello World!");

    await deselect(page, box);
    const afterBounds = await inkBounds(page);
    expect(afterBounds).not.toBeNull();
    expect(afterBounds?.width ?? 0).toBeGreaterThan((beforeBounds?.width ?? 0) * 2);

    await selectText(page, box);
    await page.locator("[data-testid='tab-history']").click();
    await expect(page.getByText("Edit Text")).toBeVisible();

    await page.locator("button[aria-label='Undo']").click();
    await expect(input).toHaveValue("Hi");

    await page.locator("button[aria-label='Redo']").click();
    await expect(input).toHaveValue("Hello World!");
  });

  test("edits curved text content in place and supports undo/redo", async ({
    editorPage: page,
  }) => {
    const box = await canvasBox(page);
    await placeText(page, box, "ARC");
    await selectText(page, box);

    const toggle = page.getByTestId("text-curve-toggle");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");

    const input = page.getByTestId("text-content-input");
    await expect(input).toHaveValue("ARC");
    await input.fill("CURVED TEXT");
    await input.blur();
    await expect(input).toHaveValue("CURVED TEXT");

    await page.locator("[data-testid='tab-history']").click();
    await page.locator("button[aria-label='Undo']").click();
    await expect(input).toHaveValue("ARC");

    await page.locator("button[aria-label='Redo']").click();
    await expect(input).toHaveValue("CURVED TEXT");
  });
});
