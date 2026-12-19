import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import {
  test as base,
  expect,
  type Locator,
  type Page,
  type PageAssertionsToHaveScreenshotOptions,
} from "@playwright/test";
import { FEATURE_BUNDLES } from "@snapotter/shared";

// ---------------------------------------------------------------------------
// login(): fill the login form and submit (for tests that need fresh login)
// ---------------------------------------------------------------------------
export async function login(page: Page, username = "admin", password = "admin") {
  await page.goto("/login");
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: /login/i }).click();
  await page.waitForURL("/", { timeout: 15_000 });
}

// ---------------------------------------------------------------------------
// createTestImageFile(): create a small test PNG on disk and return its path
// ---------------------------------------------------------------------------
let _testImagePath: string | null = null;

export function getE2eRunRoot(): string {
  const runRoot = process.env.PLAYWRIGHT_RUN_ROOT;
  if (!runRoot) throw new Error("PLAYWRIGHT_RUN_ROOT was not initialized by playwright.config.ts");
  return runRoot;
}

export function getTestImagePath(): string {
  if (_testImagePath && fs.existsSync(_testImagePath)) return _testImagePath;

  const dir = getE2eRunRoot();
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

  _testImagePath = path.join(dir, "test-image.png");

  // Re-use an existing file (e.g. pre-created before the test run)
  if (fs.existsSync(_testImagePath)) return _testImagePath;

  try {
    const script = [
      "const sharp = require('sharp');",
      `sharp({create:{width:100,height:100,channels:4,background:{r:255,g:0,b:0,alpha:1}}}).png().toFile(${JSON.stringify(_testImagePath)})`,
    ].join(" ");
    execFileSync("node", ["-e", script], {
      cwd: process.cwd(),
      timeout: 5000,
      stdio: ["pipe", "pipe", "pipe"],
    });
  } catch {
    // Fallback: build a valid 100x100 RGBA PNG without sharp
    // zlib imported at top of file
    const width = 100;
    const height = 100;
    const raw = Buffer.alloc((1 + width * 4) * height);
    for (let y = 0; y < height; y++) {
      const off = y * (1 + width * 4);
      raw[off] = 0; // filter: none
      for (let x = 0; x < width; x++) {
        const px = off + 1 + x * 4;
        raw[px] = 255; // R
        raw[px + 3] = 255; // A
      }
    }
    const deflated = zlib.deflateSync(raw);

    const crc32 = (buf: Buffer) => {
      let c = 0xffffffff;
      const t = new Int32Array(256);
      for (let i = 0; i < 256; i++) {
        let v = i;
        for (let j = 0; j < 8; j++) v = v & 1 ? 0xedb88320 ^ (v >>> 1) : v >>> 1;
        t[i] = v;
      }
      for (let i = 0; i < buf.length; i++) c = t[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
      return (c ^ 0xffffffff) >>> 0;
    };

    const chunk = (type: string, data: Buffer) => {
      const tb = Buffer.from(type);
      const len = Buffer.alloc(4);
      len.writeUInt32BE(data.length);
      const crcBuf = Buffer.alloc(4);
      crcBuf.writeUInt32BE(crc32(Buffer.concat([tb, data])));
      return Buffer.concat([len, tb, data, crcBuf]);
    };

    const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(width, 0);
    ihdr.writeUInt32BE(height, 4);
    ihdr[8] = 8; // bit depth
    ihdr[9] = 6; // RGBA
    fs.writeFileSync(
      _testImagePath,
      Buffer.concat([
        sig,
        chunk("IHDR", ihdr),
        chunk("IDAT", deflated),
        chunk("IEND", Buffer.alloc(0)),
      ]),
    );
  }

  return _testImagePath;
}

// ---------------------------------------------------------------------------
// getTestHeicPath(): return a small HEIC test image (from fixtures)
// ---------------------------------------------------------------------------
export function getTestHeicPath(): string {
  return path.join(process.cwd(), "tests", "fixtures", "image", "valid", "test-200x150.heic");
}

// ---------------------------------------------------------------------------
// uploadTestImage(): upload a test image via the file chooser on a tool page
// ---------------------------------------------------------------------------
export async function uploadTestImage(page: Page): Promise<void> {
  await uploadViaDropzone(page, getTestImagePath());

  // Wait for React state to update
  await page.waitForTimeout(500);
}

// ---------------------------------------------------------------------------
// uploadViaDropzone(): upload one or more files through the tool dropzone
// ---------------------------------------------------------------------------
export async function uploadViaDropzone(page: Page, filePath: string | string[]): Promise<void> {
  // The tool page mounts its dropzone when the lazy route chunk resolves,
  // which on a cold server can lag goto. Wait on the button explicitly instead
  // of probing with isVisible() (whose timeout option is ignored) or falling
  // back to clicking the drag-only dropzone section (#5961, #5967).
  const uploadButton = page.getByRole("button", { name: /upload from computer/i }).first();
  await expect(uploadButton, "the tool dropzone never rendered its upload button").toBeVisible({
    timeout: 15_000,
  });
  // Compact/clipped dropzones (e.g. /automate) and Firefox/WebKit need the
  // button scrolled into view before clicking.
  await uploadButton.scrollIntoViewIfNeeded();
  const fileChooserPromise = page.waitForEvent("filechooser");
  await uploadButton.click();
  const fileChooser = await fileChooserPromise;
  await fileChooser.setFiles(filePath);
}

/** Open the Automate builder on the blank canvas when the page arrives on the template gallery. */
export async function startAutomateFromScratch(page: Page): Promise<void> {
  const start = page.getByTestId("automate-start-from-scratch");
  if ((await start.count()) > 0) {
    await start.click();
  }
  await expect(page.getByText("Pipeline Builder")).toBeVisible({ timeout: 10_000 });
}

// ---------------------------------------------------------------------------
// mockAiFeaturesInstalled(): make AI-tool bundles report as installed.
//
// AI tools (erase-object, upscale, ...) render a FeatureInstallPrompt instead of
// the tool UI when their bundle is missing, so their e2e specs otherwise skip in
// CI and on any box without the bundle. Mock the feature-status endpoint so the
// tool UI renders. Call BEFORE navigating to the tool page, then goto (a full
// load resets the in-memory features store, which re-fetches through this mock).
// These specs exercise client-side UI up to mask generation, not the real AI
// backend / processing.
// ---------------------------------------------------------------------------
export async function mockAiFeaturesInstalled(
  page: Page,
  bundles: Array<{ id: string; enablesTools: string[]; name?: string }>,
): Promise<void> {
  await page.route("**/api/v1/features", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        bundles: bundles.map((b) => ({
          id: b.id,
          name: b.name ?? b.id,
          description: "",
          status: "installed",
          installedVersion: "1.0.0",
          estimatedSize: "",
          downloadBytes: null,
          installedBytes: null,
          enablesTools: b.enablesTools,
          progress: null,
        })),
      }),
    }),
  );
}

// Report every shipped AI bundle as installed. Specs that drive AI tool pages
// (the test image carries no bundles) call this in beforeEach instead of
// listing bundles one by one.
export async function mockAllAiFeaturesInstalled(page: Page): Promise<void> {
  await mockAiFeaturesInstalled(
    page,
    Object.values(FEATURE_BUNDLES).map((b) => ({
      id: b.id,
      name: b.name,
      enablesTools: b.enablesTools,
    })),
  );
}

// ---------------------------------------------------------------------------
// waitForProcessing(): wait for processing to complete
// ---------------------------------------------------------------------------
export async function waitForProcessing(page: Page, timeoutMs = 30_000) {
  try {
    const spinner = page.locator("[class*='animate-spin']");
    if (await spinner.isVisible({ timeout: 2000 })) {
      await spinner.waitFor({ state: "hidden", timeout: timeoutMs });
    }
  } catch {
    // No spinner appeared: processing may have been instant
  }
}

// ---------------------------------------------------------------------------
// Custom test fixture: loggedInPage uses the saved storageState
// (all "chromium" project tests already have auth via storageState,
//  but this provides backward compatibility for tests that use it)
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// putSettings(): write system settings through the API using the page's
// bearer token (the app stores it in localStorage, so page.request alone
// sends no auth).
// ---------------------------------------------------------------------------
async function getAuthToken(page: Page): Promise<string | null> {
  return page.evaluate(() => localStorage.getItem("snapotter-token")).catch(() => null);
}

export async function putSettings(
  page: Page,
  data: Record<string, string>,
): Promise<{ ok: boolean; status: number }> {
  const token = await getAuthToken(page);
  const res = await page.request.put("/api/v1/settings", {
    headers: token ? { authorization: `Bearer ${token}` } : {},
    data,
  });
  return { ok: res.ok(), status: res.status() };
}

/** Upsert the current user's preferences (e.g. reset shared state a spec mutates). */
export async function putPreferences(
  page: Page,
  data: Record<string, unknown>,
): Promise<{ ok: boolean; status: number }> {
  const token = await getAuthToken(page);
  const res = await page.request.put("/api/v1/preferences", {
    headers: token ? { authorization: `Bearer ${token}` } : {},
    data,
  });
  return { ok: res.ok(), status: res.status() };
}

/**
 * Make the shared admin look like it has never opened a tool (#5454). Recent
 * tools live on the server now, so clearing localStorage is not enough. The
 * interception is read-only: the GET answer loses `recentTools`, and writes
 * pass through.
 */
export async function hideServerRecentTools(page: Page): Promise<void> {
  await page.route("**/api/v1/preferences", async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const response = await route.fetch();
    const body = (await response.json()) as { preferences: Record<string, unknown> };
    delete body.preferences.recentTools;
    await route.fulfill({ response, json: body });
  });
}

/**
 * Make the shared admin look like it has never opened a tool (#5454) or
 * dismissed the first-run starter block (#5447), both of which live on the
 * server now. The GET answer loses `recentTools` and `starterJobsDismissedAt`.
 * A starter dismissal write is answered here and replayed on later GETs
 * instead of reaching the shared account, so a parallel spec cannot inherit
 * it; every other write passes through.
 */
export async function hideServerFirstRunState(page: Page): Promise<void> {
  let starterDismissedAt: string | null = null;
  await page.route("**/api/v1/preferences", async (route) => {
    const request = route.request();
    if (request.method() === "PUT") {
      const body = request.postDataJSON() as Record<string, unknown>;
      if (typeof body.starterJobsDismissedAt === "string") {
        starterDismissedAt = body.starterJobsDismissedAt;
        return route.fulfill({ status: 200, json: { ok: true } });
      }
      return route.continue();
    }
    if (request.method() !== "GET") return route.continue();
    const response = await route.fetch();
    const body = (await response.json()) as { preferences: Record<string, unknown> };
    delete body.preferences.recentTools;
    if (starterDismissedAt === null) delete body.preferences.starterJobsDismissedAt;
    else body.preferences.starterJobsDismissedAt = starterDismissedAt;
    await route.fulfill({ response, json: body });
  });
}

/**
 * expectNoPinnedSection(): call right before a screenshot of the home page.
 * Every spec shares one admin, and pinned tools are a server-side preference
 * of that admin, so a pin left by another spec puts a Pinned section in the
 * shot (#1706). This names that cause instead of leaving a bare pixel diff.
 * It asks the server as well as the page, because the page fetches pins after
 * mount and an empty DOM alone could mean "not loaded yet".
 */
export async function expectNoPinnedSection(page: Page): Promise<void> {
  const leak = "another spec left a pinned tool on the shared admin (#1706)";
  const token = await getAuthToken(page);
  const res = await page.request.get("/api/v1/preferences", {
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
  expect(res.status(), "GET /api/v1/preferences").toBe(200);
  const body = (await res.json()) as { preferences?: { pinnedTools?: unknown } };
  expect(body.preferences?.pinnedTools ?? [], leak).toEqual([]);
  await expect(page.getByRole("heading", { name: /^Pinned$/i }), leak).toHaveCount(0);
}

/**
 * changePasswordViaApi(): revert a password change without driving the UI.
 * The current session token survives a password change (the API only revokes
 * other sessions), so tests that successfully change the admin password MUST
 * call this to restore it before finishing.
 */
export async function changePasswordViaApi(
  page: Page,
  currentPassword: string,
  newPassword: string,
): Promise<{ ok: boolean; status: number }> {
  const token = await getAuthToken(page);
  const res = await page.request.post("/api/auth/change-password", {
    headers: token ? { authorization: `Bearer ${token}` } : {},
    data: { currentPassword, newPassword },
  });
  return { ok: res.ok(), status: res.status() };
}

export const test = base.extend<{ loggedInPage: Page }>({
  loggedInPage: async ({ page }, use) => {
    // storageState is already loaded by the project config. Each Playwright
    // invocation owns a fresh database, so this fixture must not mutate shared
    // system settings before every test.
    await page.goto("/");
    // "load" fires before the lazy home page mounts, and its search box
    // first renders as "Search 0 tools..." until settings arrive. A fill in
    // that window was occasionally dropped in macOS WebKit (#1875), so hand
    // tests a home page that shows a non-zero tool count.
    await expect(
      page.locator("[data-search-input]"),
      "loggedInPage: the home page never showed a non-zero tool count in its search box",
    ).toHaveAttribute("placeholder", /[1-9]/);
    await use(page);
  },
});

// ---------------------------------------------------------------------------
// isAiSidecarRunning(): check if the Python AI dispatcher is ready
// ---------------------------------------------------------------------------
export async function isAiSidecarRunning(page: Page): Promise<boolean> {
  try {
    const response = await page.request.get("/api/v1/admin/health");
    if (!response.ok()) return false;
    const health = (await response.json()) as {
      ai?: { dispatcher?: { ready?: boolean; running?: boolean } };
    };
    return health.ai?.dispatcher?.ready === true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// openSettings(): reliably open the Settings dialog across all viewports
// ---------------------------------------------------------------------------
/**
 * Click a control without Playwright's "stable" gate. The windows fleet host
 * sometimes fires no requestAnimationFrame callbacks (measured 0 over a second,
 * #5655) even though the page is visible, and the stable half of the default
 * click waits for two frames, so the click hangs until the test times out.
 * Wait for the element to be visible and enabled (these checks poll without
 * frames), then force the click. Each attempt waits: right after a navigation
 * the control may not have rendered yet, and checking only once made all three
 * attempts fail instantly (#5605). Retried a bounded number of times so a
 * transient detach recovers.
 */
async function clickWithoutStability(locator: Locator, label: string): Promise<void> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      await expect(locator).toBeVisible({ timeout: 10_000 });
      await expect(locator).toBeEnabled({ timeout: 5_000 });
      await locator.click({ force: true, timeout: 5_000 });
      return;
    } catch (error) {
      lastError = error;
    }
  }
  throw new Error(
    `Could not click ${label} after 3 attempts; it never became visible and enabled, or ` +
      `detached. The windows fleet host can stop firing requestAnimationFrame (#5655). ` +
      `Last error: ${String(lastError)}`,
  );
}

export async function openSettings(page: Page): Promise<void> {
  // 2.0 removed the desktop sidebar. Settings now opens from the mobile bottom
  // nav (below the 768px breakpoint) or the top-nav avatar (user) dropdown
  // above it. Branch on viewport width rather than probing element visibility:
  // WebKit can take longer than a short visibility timeout to paint the avatar,
  // which would otherwise misroute to the mobile path. The avatar button
  // carries data-testid="user-menu" so this works for any logged-in user.
  const width = page.viewportSize()?.width ?? 1280;
  if (width < 768) {
    // Mobile: Settings lives in the fixed bottom nav.
    await clickWithoutStability(page.getByTestId("open-settings"), "the mobile settings button");
  } else {
    await clickWithoutStability(page.getByTestId("user-menu"), "the user menu");
    await clickWithoutStability(page.getByTestId("open-settings"), "the settings menu item");
  }
  await page.getByRole("dialog").waitFor({ state: "visible", timeout: 5000 });
}

/**
 * A settings dialog nav button, matched by its exact visible label.
 *
 * Scoped to the dialog and exact-named on purpose: the top nav's search button
 * is labelled "Search tools...", so a page-wide /tools/i matches two buttons
 * and Playwright strict mode rejects the click. The absence assertions need
 * the same scope; otherwise the always-visible search button makes them fail.
 */
export function settingsTab(page: Page, label: string): Locator {
  return page.getByRole("dialog").getByRole("button", { name: label, exact: true });
}

// ---------------------------------------------------------------------------
// Pipeline step settings: /pipeline/save validates each step against the
// tool's schema, so a step left at its form defaults is rejected with a 400
// and the save form stays open. Both helpers act on the just-added step,
// which is the one the builder auto-expands.
// ---------------------------------------------------------------------------
export async function giveResizeStepWidth(page: Page, width = "150"): Promise<void> {
  await page.locator("#resize-width").fill(width);
}

export async function chooseCompressQuality(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Quality", exact: true }).click();
}

// ---------------------------------------------------------------------------
// compressToSlider(): run compress on the test image and return the
// before/after slider, failing if it never mounts (#1896)
// ---------------------------------------------------------------------------
export async function compressToSlider(page: Page): Promise<Locator> {
  await page.goto("/image/compress");
  await uploadTestImage(page);
  // Below the 768px breakpoint the settings live in a bottom sheet that the
  // "Process" peek bar opens, and the open sheet covers the preview.
  const isMobile = (page.viewportSize()?.width ?? 1280) < 768;
  if (isMobile) await page.getByRole("button", { name: "Process", exact: true }).click();
  // Quality is the default and has a value, so pick it explicitly.
  await page.getByRole("button", { name: "Quality", exact: true }).click();
  await page.getByTestId("compress-submit").click();
  const slider = page.getByRole("slider", { name: "Before/after comparison slider" });
  await expect(slider).toBeVisible({ timeout: 15_000 });
  if (isMobile) {
    await page.getByRole("dialog").getByRole("button", { name: /close/i }).click();
    await expect(page.getByRole("dialog")).toBeHidden();
  }
  await expect(slider).toHaveAttribute("aria-valuenow", "50");
  return slider;
}

// ---------------------------------------------------------------------------
// touchDragCropHandle(): drag the crop selection's bottom-right handle up and
// left by a fraction of the selection, as touch input
// ---------------------------------------------------------------------------
// Playwright's touchscreen can only tap, and a tap never moves a crop handle.
// So this dispatches the pointer events a finger drag produces, with
// pointerType "touch", which is the input react-image-crop listens to.
export async function touchDragCropHandle(page: Page, fraction: number): Promise<void> {
  const handle = page.locator(".ReactCrop__drag-handle.ord-se");
  await expect(handle).toBeAttached();
  await handle.evaluate((el, f) => {
    const selection = el.closest(".ReactCrop__crop-selection");
    if (!selection) throw new Error("crop handle is outside the crop selection");
    const sel = selection.getBoundingClientRect();
    const box = el.getBoundingClientRect();
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    const init = (clientX: number, clientY: number): PointerEventInit => ({
      pointerId: 1,
      pointerType: "touch",
      isPrimary: true,
      bubbles: true,
      cancelable: true,
      composed: true,
      clientX,
      clientY,
    });
    const endX = x - sel.width * f;
    const endY = y - sel.height * f;
    el.dispatchEvent(new PointerEvent("pointerdown", init(x, y)));
    el.ownerDocument.dispatchEvent(new PointerEvent("pointermove", init(endX, endY)));
    el.ownerDocument.dispatchEvent(new PointerEvent("pointerup", init(endX, endY)));
  }, fraction);
}

// ---------------------------------------------------------------------------
// maskAppVersion(): screenshot options that hide the app version (#1862)
// ---------------------------------------------------------------------------
// The version renders in the Settings General and About tabs. It changes with
// every release and says nothing about layout, so with a zero-pixel budget it
// would turn those shots red on each version bump. Mask it instead. (The help
// dialog shows it too, below the fold of its screenshot, so that shot leaves
// it alone.) The visibility check comes first so a renamed
// or dropped test id fails here rather than quietly masking nothing.
//
// A mask covers its element's box, and a version string's box is as wide as
// its text, so app-version-mask.css pins it to one width while the screenshot
// is taken. toHaveScreenshot only takes a stylesheet by path: it has no
// inline `style` option and silently ignores one passed through a spread.
// Typing the result as toHaveScreenshot's own options makes a misspelled
// option a type error here.
export type AppVersionMask = Pick<PageAssertionsToHaveScreenshotOptions, "mask" | "stylePath">;

const APP_VERSION_STYLESHEET = path.join(process.cwd(), "tests", "e2e", "app-version-mask.css");
const JOBS_TRAY_STYLESHEET = path.join(process.cwd(), "tests", "e2e", "jobs-tray-mask.css");

export async function maskAppVersion(scope: Page | Locator): Promise<AppVersionMask> {
  const version = scope.getByTestId("app-version");
  await expect(
    version,
    'the app version (data-testid="app-version") is missing, so the screenshot can no longer mask it',
  ).toBeVisible();
  return { mask: [version], stylePath: APP_VERSION_STYLESHEET };
}

// ---------------------------------------------------------------------------
// hideJobsTrayBadge(): screenshot options that drop the shared jobs badge (#6213)
// ---------------------------------------------------------------------------
// The badge counts queued or processing jobs for the one admin every spec
// shares, and gui-visual-desktop starts a real compress run, so a shot taken
// while another worker's run is in flight picks up its "1" (#6213). That is
// server state, not tool layout, and no baseline contains it. jobs-tray-mask.css
// hides it for the duration of the screenshot; appending to an existing
// stylePath keeps maskAppVersion()'s stylesheet applied too.
export function hideJobsTrayBadge(
  options: PageAssertionsToHaveScreenshotOptions = {},
): PageAssertionsToHaveScreenshotOptions {
  const existing = options.stylePath
    ? Array.isArray(options.stylePath)
      ? options.stylePath
      : [options.stylePath]
    : [];
  return { ...options, stylePath: [...existing, JOBS_TRAY_STYLESHEET] };
}

export { expect };
