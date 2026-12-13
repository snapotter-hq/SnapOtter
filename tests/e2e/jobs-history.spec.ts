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

    await page.goto("/jobs");
    await expect(page.getByRole("heading", { name: "Job history" })).toBeVisible();

    const row = page.getByTestId("job-history-row").first();
    await expect(row).toContainText("Resize Image");
    const download = row.getByTestId("job-history-download");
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
});
