import { expect, test } from "@playwright/test";

/**
 * Homepage answers to what visitors were looking for (#5011): is it free, how
 * do I log in after the Docker command, where are the common jobs, and the
 * short FAQ near the top instead of below the enterprise pitch.
 */

test.describe("homepage first screens", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
  });

  test("leads with one download button and no self-host command", async ({ page }) => {
    const download = page.locator("#hero-download");
    await expect(download).toBeVisible();
    await expect(download).toHaveText(/Download (for (Mac|Windows|Linux)|the app)/);
    await expect(page.locator("#hero-docker-copy")).toHaveCount(0);
    await expect(page.getByTestId("hero-top-jobs")).toHaveCount(0);
  });

  test("puts the short FAQ right after the hero, honest about telemetry", async ({ page }) => {
    const faq = page.locator("#quick-answers");
    await expect(faq.getByText("Is SnapOtter really free?")).toBeVisible();
    await expect(faq.getByText("Does SnapOtter collect any analytics?")).toBeVisible();
    await expect(faq.getByText("What hardware does it need?")).toBeVisible();
    await expect(faq).toContainText("PostHog");
    await expect(faq).toContainText("Sentry");
    await expect(faq).not.toContainText(/no tracking/i);
    await expect(faq.getByRole("link", { name: "All questions" })).toHaveAttribute("href", "/faq/");

    const order = await page
      .locator("main > section, main > div")
      .evaluateAll((els) => els.map((el) => el.id).filter(Boolean));
    for (const id of ["quick-answers", "pricing", "enterprise"]) expect(order).toContain(id);
    expect(order.indexOf("quick-answers")).toBeLessThan(order.indexOf("pricing"));
    expect(order.indexOf("pricing")).toBeLessThan(order.indexOf("enterprise"));
  });

  test("pricing leads with the free edition", async ({ page }) => {
    await expect(page.locator("#pricing")).toContainText(
      "Every tool is free and open source. A paid license only adds enterprise admin features",
    );
  });
});

test("localized homepages carry the new strings, not English fallbacks", async ({ page }) => {
  await page.goto("/de/");
  await expect(page.getByTestId("hero-login-hint")).toContainText("melde dich mit");
  await expect(page.getByTestId("hero-login-hint").locator("code").first()).toHaveText(
    "http://localhost:1349",
  );
  await expect(page.getByText(/Kostenlos und Open Source unter AGPLv3/)).toBeVisible();
  await expect(page.locator("#quick-answers")).toContainText("Welche Hardware wird benötigt?");
});

test.describe("mobile menu", () => {
  test("is a real button that opens, closes and swaps its icon", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("/");
    const toggle = page.getByRole("button", { name: "Toggle menu" });
    const panel = page.locator("#mobile-menu");

    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(panel).toBeHidden();

    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(panel).toBeVisible();
    await expect(toggle.locator(".menu-close")).toBeVisible();
    await expect(toggle.locator(".menu-open")).toBeHidden();

    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(panel).toBeHidden();
    await expect(toggle.locator(".menu-open")).toBeVisible();
  });

  test("opens from the keyboard", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("/");
    await page.getByRole("button", { name: "Toggle menu" }).focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("#mobile-menu")).toBeVisible();
  });
});
