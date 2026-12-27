import { expect, test } from "./helpers";

const SPONSOR_URL = "https://github.com/sponsors/snapotter-hq";

test.describe("Sponsor button", () => {
  // Pin a desktop viewport so the full pill (with visible text) renders,
  // not the mobile icon-only form.
  test.use({ viewport: { width: 1280, height: 720 } });

  test("top nav links to GitHub Sponsors with safe rel", async ({ page }) => {
    await page.goto("/");

    const link = page.locator(`a[href="${SPONSOR_URL}"]`);
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute("target", "_blank");
    await expect(link).toHaveAttribute("rel", "noopener noreferrer");
    await expect(link).toContainText(/support us/i);
    await expect(link).toHaveClass(/bg-pink-50/);
    await expect(link).toHaveClass(/text-pink-700/);
    await expect(link).toHaveClass(/border-pink-200/);
  });
});

// 900x600 is the desktop app's minimum window size.
test.describe("Sponsor button in a narrow window", () => {
  test.use({ viewport: { width: 900, height: 600 } });

  test("shows only the heart, in line with the other header icons (#6742)", async ({ page }) => {
    await page.goto("/");

    const link = page.locator("header").getByRole("link", { name: "Support us" });
    await expect(link).toBeVisible();
    const box = await link.boundingBox();
    expect(box?.height).toBeLessThanOrEqual(36);
    expect(box?.width).toBeLessThanOrEqual(40);
  });
});
