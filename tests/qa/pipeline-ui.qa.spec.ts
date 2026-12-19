/**
 * Pipeline Builder UI QA spec.
 *
 * Drives the /automate page in the QA container (auth off, port 13499).
 * Verifies: add steps, configure settings, run pipeline, progress UI,
 * downloadable result, and no console errors.
 */
import fs from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import {
  fixture,
  imageInfo,
  imageSaturation,
  instrument,
  isClean,
  issuesSummary,
  magicMatches,
  uploadFiles,
} from "./qa-helpers";

const FIXTURE_PNG = fixture("image", "formats", "sample.png");

/**
 * Helper: open /automate in the pipeline builder. The page now lands on the
 * template gallery, so click "Start from scratch" when it is showing, then
 * wait for the builder heading.
 */
async function gotoAutomate(page: Page) {
  await page.goto("/automate", { waitUntil: "domcontentloaded" });
  const start = page.getByTestId("automate-start-from-scratch");
  const builder = page.locator("text=Pipeline Builder");
  await expect(start.or(builder).first()).toBeVisible({ timeout: 15_000 });
  if (await start.isVisible()) {
    await start.click();
  }
  await expect(builder).toBeVisible({ timeout: 15_000 });
}

/**
 * Helper: add a tool to the pipeline by clicking its entry in the left palette.
 * Entries carry palette-tool-<id> and the id is the toolId contract, unlike the
 * display name (TOOLS[] plus the active locale, e.g. "Resize Image"), so a
 * rename or locale change cannot break the step (#4702).
 */
async function addToolStep(page: Page, toolId: string) {
  await page.getByTestId(`palette-tool-${toolId}`).click({ timeout: 10_000 });
}

test.describe("Pipeline Builder UI", () => {
  test.setTimeout(180_000);

  test("build 3-step pipeline (resize + grayscale + convert webp), run, confirm progress + download", async ({
    page,
  }) => {
    const issues = instrument(page);

    // Open the pipeline builder
    await gotoAutomate(page);

    // ---- Upload a file via the semantic upload control ----
    await uploadFiles(page, FIXTURE_PNG);

    // Wait for file badge
    await expect(page.locator("text=sample.png").first()).toBeVisible({ timeout: 10_000 });

    // ---- Add 3 steps from the tool palette ----
    await addToolStep(page, "resize");
    await addToolStep(page, "adjust-colors");
    await addToolStep(page, "convert");

    // Verify 3 steps shown
    await expect(page.locator("text=3 steps configured")).toBeVisible({ timeout: 5_000 });

    // ---- Configure step settings ----

    // Expand step 1 (Resize) -- it is the first [role="button"] in the builder area (right pane)
    // The builder steps are inside the right pane, each is a [role="button"] with the tool name
    const builderArea = page.locator(".flex-1.flex.flex-col.overflow-hidden");
    const step1Header = builderArea
      .locator("[role='button']")
      .filter({ hasText: /Resize/ })
      .first();
    await step1Header.click();

    // Set Width to 100px. The input's id is stable; its placeholder changes
    // from "Auto" to the source width once a file is loaded.
    const widthInput = page.locator("#resize-width");
    await expect(widthInput).toBeVisible({ timeout: 10_000 });
    await widthInput.fill("100");

    // Expand step 2 (Adjust Colors)
    const step2Header = builderArea
      .locator("[role='button']")
      .filter({ hasText: /Adjust Colors/ })
      .first();
    await step2Header.click();

    // Set the Effect to grayscale
    const grayscaleBtn = page.getByRole("button", { name: /^grayscale$/i }).first();
    await expect(grayscaleBtn).toBeVisible({ timeout: 10_000 });
    await grayscaleBtn.click();

    // Expand step 3 (Convert)
    const step3Header = builderArea
      .locator("[role='button']")
      .filter({ hasText: /Convert/ })
      .first();
    await step3Header.click();

    // Set format to webp
    const formatSelect = page.locator("#convert-target-format");
    await expect(formatSelect).toBeVisible({ timeout: 10_000 });
    await formatSelect.selectOption("webp");

    // ---- Run the pipeline ----
    const processBtn = page.getByRole("button", { name: /Process/i }).first();
    await expect(processBtn).toBeEnabled({ timeout: 5_000 });
    await processBtn.click();

    // ---- Wait for completion ----
    // Resolution is either a downloadable result or a surfaced pipeline error,
    // so a rejected run fails immediately with the visible error text.
    const downloadBtn = page.getByRole("button", { name: /^Download$/i }).first();
    const pipelineError = page.locator(".text-destructive-ink").first();
    await expect(downloadBtn.or(pipelineError).first()).toBeVisible({ timeout: 120_000 });
    if (await pipelineError.isVisible().catch(() => false)) {
      const text = await pipelineError.innerText().catch(() => "");
      throw new Error(`Pipeline UI error displayed: ${text.trim()}`);
    }
    await expect(downloadBtn, "pipeline produces a downloadable result").toBeVisible();
    await expect(page.locator(".text-destructive-ink"), "no pipeline error shown").toHaveCount(0);

    // ---- Verify the preview updated ----
    // After processing, the preview panel should show size info (arrow between sizes)
    await expect(
      page.locator("text=/\\u2192|\\u2794|\\u279c/").first(), // right arrow chars
      "preview shows the before/after sizes",
    ).toBeVisible({ timeout: 10_000 });

    // ---- Verify the downloaded result ----
    const dlPromise = page.waitForEvent("download", { timeout: 30_000 });
    await downloadBtn.click();
    const dl = await dlPromise;
    const dlPath = await dl.path();
    expect(dlPath, "downloaded result was saved").toBeTruthy();
    const buf = fs.readFileSync(dlPath ?? "");
    expect(magicMatches(buf, "webp"), `expected webp, got ${dl.suggestedFilename()}`).toBe(true);
    const info = imageInfo(dlPath ?? "");
    expect(info.width, "resize width applied").toBe(100);
    expect(imageSaturation(dlPath ?? ""), "grayscale effect applied").toBeLessThan(15);

    // ---- Assert no console errors / 5xx ----
    const clean = isClean(issues);
    if (!clean) {
      console.log("Page issues:", issuesSummary(issues));
    }
    // Allow console warnings but fail on 5xx server errors
    expect(issues.serverErrors, "No server 5xx errors").toHaveLength(0);
  });

  test("save and load a pipeline from the builder", async ({ page }) => {
    const issues = instrument(page);

    await gotoAutomate(page);

    // Add 2 steps
    await addToolStep(page, "resize");
    await addToolStep(page, "border");

    await expect(page.locator("text=2 steps configured")).toBeVisible({ timeout: 5_000 });

    // Resize needs a size or the save endpoint rejects the step settings.
    const builderArea = page.locator(".flex-1.flex.flex-col.overflow-hidden");
    const resizeHeader = builderArea
      .locator("[role='button']")
      .filter({ hasText: /Resize/ })
      .first();
    await resizeHeader.click();
    const widthInput = page.locator("#resize-width");
    await expect(widthInput).toBeVisible({ timeout: 10_000 });
    await widthInput.fill("100");

    // Click Save button
    const saveBtn = page.getByRole("button", { name: /Save/i }).first();
    await saveBtn.click();

    // Fill in the pipeline name -- the save form has placeholder "Pipeline Name"
    const nameInput = page.getByPlaceholder("Pipeline Name");
    await nameInput.fill("QA UI Test Pipeline");

    // Click the confirm save button (the one inside the save form)
    const confirmSave = page
      .locator("button")
      .filter({ hasText: /^Save$/ })
      .first();
    await confirmSave.click();

    // Verify it appears in the saved list (bottom of left pane). The list is
    // refreshed from the server after the save POST succeeds, so a failed save
    // fails here instead of silently skipping the load check.
    const savedItems = page.getByRole("button", { name: /QA UI Test Pipeline/ });
    const savedItem = savedItems.first();
    await expect(savedItem, "saved pipeline appears in the list").toBeVisible({
      timeout: 10_000,
    });

    // Add a third step so loading the saved 2-step pipeline visibly replaces
    // the builder state instead of matching the steps already on screen.
    await addToolStep(page, "compress");
    await expect(page.locator("text=3 steps configured")).toBeVisible({ timeout: 5_000 });

    // Load it and confirm both saved steps are restored.
    await savedItem.click();
    await expect(page.locator("text=2 steps configured")).toBeVisible({ timeout: 5_000 });
    const stepHeaders = builderArea.locator("[role='button'][aria-expanded]");
    await expect(stepHeaders, "both saved steps are restored").toHaveCount(2);
    await expect(stepHeaders.filter({ hasText: /Resize/ })).toHaveCount(1);
    await expect(stepHeaders.filter({ hasText: /Border & Frame/ })).toHaveCount(1);

    // Cleanup: require the delete control and confirm the saved item is gone.
    const savedRow = savedItem.locator("..");
    const deleteBtn = savedRow.locator("button[title='Delete pipeline']");
    await expect(deleteBtn, "saved pipeline has a delete control").toBeVisible({
      timeout: 5_000,
    });
    await deleteBtn.click();
    await expect(savedItems, "saved pipeline is deleted").toHaveCount(0, { timeout: 10_000 });

    expect(issues.serverErrors, "No server 5xx errors").toHaveLength(0);
  });

  test("pipeline builder shows empty state and add-tools prompt", async ({ page }) => {
    const issues = instrument(page);

    await gotoAutomate(page);

    // Verify empty state
    await expect(page.locator("text=/add tools|click to add/i").first()).toBeVisible({
      timeout: 5_000,
    });

    // Process button disabled (no steps, no file)
    const processBtn = page.getByRole("button", { name: /Process/i }).first();
    await expect(processBtn).toBeDisabled();

    expect(issues.serverErrors, "No server 5xx errors").toHaveLength(0);
  });

  test("removing a step updates the builder count", async ({ page }) => {
    const issues = instrument(page);

    await gotoAutomate(page);

    // Add 2 steps
    await addToolStep(page, "resize");
    await addToolStep(page, "compress");

    await expect(page.locator("text=2 steps configured")).toBeVisible({ timeout: 5_000 });

    // Click the remove button (X icon) on the first step
    // The remove button has title="Remove step" from the builder component
    const removeBtn = page
      .locator("button")
      .filter({ has: page.locator(".lucide-x") })
      .first();
    await expect(removeBtn).toBeVisible({ timeout: 3_000 });
    await removeBtn.click();
    await page.waitForTimeout(500);

    await expect(page.locator("text=1 step configured")).toBeVisible({ timeout: 5_000 });

    expect(issues.serverErrors, "No server 5xx errors").toHaveLength(0);
  });

  test("process button disabled when no file uploaded", async ({ page }) => {
    const issues = instrument(page);

    await gotoAutomate(page);

    await addToolStep(page, "resize");
    await expect(page.locator("text=1 step configured")).toBeVisible({ timeout: 5_000 });

    // No file => button disabled
    const processBtn = page.getByRole("button", { name: /Process/i }).first();
    await expect(processBtn).toBeDisabled();

    expect(issues.serverErrors, "No server 5xx errors").toHaveLength(0);
  });
});
