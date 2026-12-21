import { expect, test } from "@playwright/test";

// The rest of the suite starts with the notice dismissed (playwright.landing.config.ts).
test.use({ storageState: { cookies: [], origins: [] } });

test.describe("Cookie notice", () => {
  test("waits for a little scrolling, then explains the cookie and links to the privacy policy", async ({
    page,
  }) => {
    await page.goto("/");
    const notice = page.getByRole("complementary", { name: "One cookie, no tricks" });
    await expect(notice).toBeHidden();

    await page.mouse.wheel(0, 600);
    await expect(notice).toBeVisible();
    await expect(notice).toContainText("single first-party cookie");
    await expect(notice.getByRole("link", { name: "Read the privacy policy" })).toHaveAttribute(
      "href",
      "/privacy/",
    );
  });

  test("stays dismissed after a reload", async ({ page }) => {
    await page.goto("/");
    await page.mouse.wheel(0, 600);
    const notice = page.getByRole("complementary", { name: "One cookie, no tricks" });
    await notice.getByRole("button", { name: "Dismiss the cookie notice" }).click();
    await expect(notice).toBeHidden();

    await page.reload();
    await expect(page.locator("[data-cookie-notice]")).toHaveCount(0);
  });
});
