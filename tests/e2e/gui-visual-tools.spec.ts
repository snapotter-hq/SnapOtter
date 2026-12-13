import path from "node:path";
import { TOOLS } from "../../packages/shared/src/constants";
import { expect, hideJobsTrayBadge, test } from "./helpers";

// ---------------------------------------------------------------------------
// Visual baseline per tool page, generated from the shared TOOLS catalog.
//
// Runs in the chromium-visual project only. Baselines are platform-suffixed:
// the update-visual-baselines workflow regenerates both linux (ubuntu-24.04)
// and darwin (macos-latest) baselines and opens per-OS PRs with refreshed
// goldens; darwin baselines can also be regenerated locally on macOS.
// AI tool pages capture whatever the default install state shows, which in CI
// is the install prompt.
// ---------------------------------------------------------------------------

test.describe("Tool page visual baselines", () => {
  for (const tool of TOOLS) {
    test(`${tool.id} page matches baseline`, async ({ loggedInPage: page }) => {
      // 2.0 tool routes are section-prefixed (e.g. "/image/resize"); tool.route
      // already carries the prefix (rewritten at module load in constants.ts).
      await page.goto(tool.route);
      // Settle: the tool name renders after the lazy settings chunk loads.
      await expect(page.getByText(tool.name, { exact: false }).first()).toBeVisible();
      await page.waitForLoadState("networkidle");

      await expect(page).toHaveScreenshot(
        `tool-${tool.id}.png`,
        hideJobsTrayBadge({
          fullPage: false,
          animations: "disabled",
        }),
      );
    });
  }
});

// A parallel visual spec can start a real compress run while this file takes a
// shot, and the one admin's jobs tray then paints its "1" badge into the
// header. That is the 137-pixel diff that made the passport-photo baseline
// flaky (#6213). Force the state and prove the capture still matches the
// committed baseline; this fails if hideJobsTrayBadge() stops hiding it.
test("a running job from a parallel spec cannot move the passport-photo shot", async ({
  loggedInPage: page,
}) => {
  await page.route(/\/api\/v1\/jobs\?/, async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    await route.fulfill({
      status: 200,
      json: {
        jobs: [
          {
            jobId: "parallel-compress",
            toolId: "compress",
            type: "tool",
            status: "processing",
            createdAt: new Date().toISOString(),
            completedAt: null,
            durationMs: null,
            expiresAt: null,
            swept: false,
            progress: { percent: 40 },
          },
        ],
        total: 1,
        page: 1,
        limit: 20,
        retentionHours: 0,
        toolIds: ["compress"],
      },
    });
  });

  await page.goto("/image/passport-photo");
  await expect(page.getByTestId("jobs-tray-badge")).toBeVisible();
  await expect(page.getByText("Passport Photo", { exact: false }).first()).toBeVisible();

  await expect(page).toHaveScreenshot(
    "tool-passport-photo.png",
    hideJobsTrayBadge({ fullPage: false, animations: "disabled" }),
  );
});

// The per-tool shot above captures the empty dropzone, and the GIF preset
// controls only render after a file loads, low in the scrollable settings
// panel. Capture that panel so a regression in fps, width, start or duration
// moves a baseline instead of hiding below the fold (#5608).
const GIF_PRESETS = [
  { id: "mp4-to-gif", fixture: "tiny.mp4" },
  { id: "mov-to-gif", fixture: "tiny.mov" },
  { id: "mkv-to-gif", fixture: "tiny-subs.mkv" },
  { id: "avi-to-gif", fixture: "tiny.avi" },
];

test.describe("GIF preset settings panel", () => {
  for (const preset of GIF_PRESETS) {
    test(`${preset.id} shows fps, width and trim controls`, async ({ loggedInPage: page }) => {
      await page.goto(`/video/${preset.id}`);

      const chooserPromise = page.waitForEvent("filechooser");
      await page
        .getByRole("button", { name: /upload from computer/i })
        .first()
        .click();
      const chooser = await chooserPromise;
      await chooser.setFiles(
        path.join(process.cwd(), "tests", "fixtures", "video", "formats", preset.fixture),
      );

      // The form is the shared conversion-preset settings panel. Scope the
      // shot to it so the four controls are in frame no matter how tall the
      // surrounding file-selection UI grows.
      const settings = page.locator('form:has([data-testid="preset-submit"])');
      await expect(settings.getByLabel("Frames per second")).toBeVisible();
      await expect(settings.getByLabel("Width (px)")).toBeVisible();
      await expect(settings.getByLabel("Start (seconds)")).toBeVisible();
      await expect(settings.getByLabel("Duration (seconds)")).toBeVisible();

      await expect(settings).toHaveScreenshot(`gif-preset-${preset.id}-settings.png`, {
        animations: "disabled",
      });
    });
  }
});
