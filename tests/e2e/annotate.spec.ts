import path from "node:path";
import type { Page } from "@playwright/test";
import { expect, test, uploadViaDropzone, waitForProcessing } from "./helpers";

const FIXTURE_IMAGE = path.join(process.cwd(), "tests/fixtures/image/valid/test-200x150.png");

async function waitForAnnotateStage(page: Page) {
  const workspace = page.getByTestId("annotate-workspace");
  await expect(workspace).toBeVisible({ timeout: 15_000 });
  const stageContent = workspace.locator(".konvajs-content").first();
  await expect(stageContent).toBeVisible({ timeout: 10_000 });
  await expect(async () => {
    const box = await stageContent.boundingBox();
    expect(box).not.toBeNull();
    expect(box?.width ?? 0).toBeGreaterThan(40);
    expect(box?.height ?? 0).toBeGreaterThan(40);
  }).toPass({ timeout: 10_000 });
  return stageContent;
}

async function drawDiagonal(
  page: Page,
  targetBox: { x: number; y: number; width: number; height: number },
  dx = 0.25,
  dy = 0.25,
) {
  const startX = targetBox.x + targetBox.width * dx;
  const startY = targetBox.y + targetBox.height * dy;
  const endX = targetBox.x + targetBox.width * (dx + 0.35);
  const endY = targetBox.y + targetBox.height * (dy + 0.3);
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(endX, endY, { steps: 8 });
  await page.mouse.up();
}

test.describe("Annotate Image tool (#173)", () => {
  test("opens with Arrow + Red default, applies annotations via server, restores on Adjust settings, and keeps /editor clean", async ({
    loggedInPage: page,
  }) => {
    await page.goto("/image/annotate");
    await expect(page.getByRole("heading", { name: "404" })).toHaveCount(0);

    await uploadViaDropzone(page, FIXTURE_IMAGE);
    const stageContent = await waitForAnnotateStage(page);

    // Screenshot-friendly defaults: Arrow tool active, red swatch selected, submit disabled before markup.
    await expect(page.getByTestId("annotate-tool-arrow")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("button", { name: "#EF4444" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(page.getByTestId("annotate-submit")).toBeDisabled();
    await expect(page.getByTestId("annotate-undo")).toBeDisabled();
    await expect(page.getByTestId("annotate-clear")).toBeDisabled();

    const box = await stageContent.boundingBox();
    if (!box) throw new Error("Konva stage boundingBox missing");

    // Draw an arrow with default settings.
    await drawDiagonal(page, box, 0.2, 0.2);

    await expect(page.getByTestId("annotate-submit")).toBeEnabled();
    await expect(page.getByTestId("annotate-undo")).toBeEnabled();
    await expect(page.getByTestId("annotate-clear")).toBeEnabled();

    // Switch to Rectangle via toolbar and draw a second markup item.
    await page.getByTestId("annotate-tool-rect").click();
    await expect(page.getByTestId("annotate-tool-rect")).toHaveAttribute("aria-pressed", "true");
    await drawDiagonal(page, box, 0.45, 0.45);

    // Submit and verify server response & download + comparison view.
    await page.getByTestId("annotate-submit").click();
    await waitForProcessing(page);

    await expect(page.getByTestId("annotate-download")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("annotate-workspace")).toHaveCount(0);

    // Returning via Adjust settings restores the live annotation canvas and placed markup.
    await page.getByRole("button", { name: /adjust settings/i }).click();
    await waitForAnnotateStage(page);
    await expect(page.getByTestId("annotate-submit")).toBeEnabled();

    // Clear all disables Apply Annotations again cleanly.
    await page.getByTestId("annotate-clear").click();
    await expect(page.getByTestId("annotate-submit")).toBeDisabled();

    // Draw again with an active annotation tool so EditorStore is dirty right before leaving.
    await drawDiagonal(page, box, 0.3, 0.3);
    await expect(page.getByTestId("annotate-submit")).toBeEnabled();

    // SPA-navigating via Home -> Editor shows a clean, isolated editor workspace
    // (Move tool active + welcome screen, with no leftover annotation document).
    await page.locator('header a[href="/"]').first().click();
    await page.waitForURL((url) => url.pathname === "/");
    const editorLink = page.locator('a[href="/editor"]').first();
    await expect(editorLink).toBeVisible({ timeout: 10_000 });
    await editorLink.click();
    await page.waitForURL((url) => url.pathname === "/editor");
    await expect(page.locator("[data-tool='move']")).toHaveAttribute("data-tool-active", "true");
    await expect(page.getByRole("heading", { level: 2, name: "Image Editor" })).toBeVisible();
  });
});
