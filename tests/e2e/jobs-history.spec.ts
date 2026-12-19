import { expect, test, uploadTestImage, waitForProcessing } from "./helpers";

// The history page is the full list behind the tray (#1058): a run started in
// one tab is still there, with its download, after a document navigation.
test.describe("job history page", () => {
  test("lists a finished run after leaving its page and downloads the result", async ({ page }) => {
    await page.goto("/image/resize");
    await uploadTestImage(page);
    await page.locator("#resize-width").fill("50");
    await page.getByRole("button", { name: "Resize" }).click();
    await waitForProcessing(page);
    await expect(page.locator("[data-download-button]").first()).toBeVisible({ timeout: 15_000 });
    const downloadHref = await page.getByTestId("resize-download").getAttribute("href");
    const jobId = downloadHref?.match(/\/api\/v1\/download\/([^/]+)\//)?.[1];
    expect(jobId).toBeTruthy();

    await page.goto("/jobs");
    await expect(page.getByRole("heading", { name: "Job history" })).toBeVisible();

    const download = page
      .locator(`[data-testid="job-history-download"][href*="/${jobId}/"]`)
      .first();
    const downloadPromise = page.waitForEvent("download");
    await download.click();
    expect((await downloadPromise).suggestedFilename()).toBeTruthy();

    // The route's tool facet lists a tool that ran, so the filter is usable
    // without loading the whole catalog into a select.
    const toolFilter = page.getByTestId("jobs-history-tool-filter");
    await expect(toolFilter.locator('option[value="resize"]')).toHaveCount(1);
  });

  test("reaches the page from the top nav", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("link", { name: "Jobs", exact: true }).click();
    await expect(page).toHaveURL(/\/jobs$/);
    await expect(page.getByTestId("jobs-history-status-filter")).toBeVisible();
  });

  test("clicking a history row reopens the tool with the restored operation", async ({ page }) => {
    await page.goto("/image/resize");
    await uploadTestImage(page);
    await page.locator("#resize-width").fill("48");
    await page.getByRole("button", { name: "Resize" }).click();
    await waitForProcessing(page);
    await expect(page.locator("[data-download-button]").first()).toBeVisible({ timeout: 15_000 });
    const downloadHref = await page.getByTestId("resize-download").getAttribute("href");
    const jobId = downloadHref?.match(/\/api\/v1\/download\/([^/]+)\//)?.[1];
    expect(jobId).toBeTruthy();

    await page.goto("/jobs");
    const openLink = page
      .locator(`[data-testid="job-history-open"][href*="jobId=${jobId}"]`)
      .first();
    await expect(openLink).toContainText("Resize Image");
    await openLink.click();

    await expect(page).toHaveURL(/\/image\/resize$/);
    await expect(page.locator("#resize-width")).toHaveValue("48", { timeout: 15_000 });
    await expect(page.locator("[data-download-button]").first()).toBeVisible({ timeout: 15_000 });
  });
});
