/**
 * Device visual regression -- small, curated set.
 *
 * Screenshots a few key pages on mobile-chromium (Pixel 7) and
 * tablet-chromium (Galaxy Tab S9). Uses toHaveScreenshot with
 * platform-suffixed baselines: update-visual-baselines.yml generates both
 * linux (ubuntu-24.04) and darwin (macos-latest) baselines in CI, and darwin
 * baselines can also be refreshed locally on macOS.
 *
 * Tagged @mobile / @tablet so device projects' grep filter picks them up.
 * Matched by DEVICE_SPECS for project routing.
 */
import {
  expect,
  expectNoPinnedSection,
  hideJobsTrayBadge,
  hideServerRecentTools,
  maskAppVersion,
  openSettings,
  test,
} from "./helpers";

// Recent tools are a server preference of the one admin every spec shares
// (#5663), so the home page's Recent row shows whatever tools other specs in
// the run happened to open first, and the baselines flip between runs
// (#5819). Hide it so every run renders the same home page.
test.beforeEach(async ({ page }) => {
  await hideServerRecentTools(page);
});

// ---------------------------------------------------------------------------
// Mobile (Pixel 7 -- mobile-chromium)
// ---------------------------------------------------------------------------
test.describe("@mobile @visual Device visual regression", () => {
  test("home page", async ({ loggedInPage: page }) => {
    await page.goto("/");
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(500);
    await expectNoPinnedSection(page);

    await expect(page).toHaveScreenshot(
      "device-home-mobile.png",
      hideJobsTrayBadge({
        fullPage: false,
      }),
    );
  });

  test("tool page -- image resize (empty state)", async ({ loggedInPage: page }) => {
    await page.goto("/image/resize");
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(500);

    await expect(page).toHaveScreenshot(
      "device-resize-mobile.png",
      hideJobsTrayBadge({
        fullPage: false,
      }),
    );
  });

  test("settings dialog", async ({ loggedInPage: page }) => {
    await page.goto("/");
    await page.waitForLoadState("networkidle");
    await expectNoPinnedSection(page);
    await openSettings(page);
    await page.waitForTimeout(500);

    await expect(page).toHaveScreenshot(
      "device-settings-mobile.png",
      hideJobsTrayBadge({
        fullPage: false,
        ...(await maskAppVersion(page.getByRole("dialog"))),
      }),
    );
  });
});

// ---------------------------------------------------------------------------
// Tablet (Galaxy Tab S9 -- tablet-chromium)
// ---------------------------------------------------------------------------
test.describe("@tablet @visual Device visual regression", () => {
  test("home page", async ({ loggedInPage: page }) => {
    await page.goto("/");
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(500);
    await expectNoPinnedSection(page);

    await expect(page).toHaveScreenshot(
      "device-home-tablet.png",
      hideJobsTrayBadge({
        fullPage: false,
      }),
    );
  });

  test("tool page -- image resize (empty state)", async ({ loggedInPage: page }) => {
    await page.goto("/image/resize");
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(500);

    await expect(page).toHaveScreenshot(
      "device-resize-tablet.png",
      hideJobsTrayBadge({
        fullPage: false,
      }),
    );
  });

  test("settings dialog", async ({ loggedInPage: page }) => {
    await page.goto("/");
    await page.waitForLoadState("networkidle");
    await expectNoPinnedSection(page);
    await openSettings(page);
    await page.waitForTimeout(500);

    await expect(page).toHaveScreenshot(
      "device-settings-tablet.png",
      hideJobsTrayBadge({
        fullPage: false,
        ...(await maskAppVersion(page.getByRole("dialog"))),
      }),
    );
  });
});
