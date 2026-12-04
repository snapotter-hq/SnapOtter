import { expect, test } from "@playwright/test";
import de from "../../apps/landing/src/i18n/de.json";
import en from "../../apps/landing/src/i18n/en.json";

/**
 * The harness builds and then previews, and `astro preview` serves dist as flat
 * files without running _worker.js, so /api/status really is absent here. Tests
 * that need a verdict mock it; the ones that do not are exercising the degraded
 * path on purpose. The worker's own behaviour is covered in worker.spec.ts.
 */

const INDICATOR = "[data-status-indicator]";
const DOT = "[data-status-dot]";
const LABEL = "[data-status-label]";

/** --color-muted #6B6560. The label must never take a state color (AA: success is 4.498:1). */
const MUTED = "rgb(107, 101, 96)";

function mockStatus(page: import("@playwright/test").Page, status: string) {
  return page.route("**/api/status", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ status }),
    }),
  );
}

/**
 * The badge's label table rides in a data attribute on the server-rendered
 * markup, and the browser decodes the entities while reading it. A missing or
 * unparseable attribute means the inline script has no labels to apply, so it
 * gets a failure of its own rather than a JSON.parse crash.
 */
function parseLabels(raw: string | null): Record<string, string> {
  expect(raw, "status badge is missing data-labels").not.toBeNull();
  return JSON.parse(raw as string);
}

/**
 * `waitForResponse` resolves when Playwright sees the response over CDP, which
 * is ahead of the page's own `.then` chain. Two frames give the badge its
 * chance to change, so a "stays grey" assertion proves it did not rather than
 * just winning a race.
 */
function flushFrames(page: import("@playwright/test").Page) {
  return page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
}

test.describe("Footer status indicator", () => {
  test("ships the grey state in the served HTML, before any script runs", async ({ page }) => {
    // Fetched as raw markup rather than a rendered page, so this covers the
    // no-JavaScript reader too. The badge must never be baked green.
    const res = await page.request.get("/");
    const html = await res.text();
    expect(html).toContain('data-status="checking"');
    expect(html).toMatch(/<span data-status-label[^>]*>Checking status<\/span>/);
    // Scoped to the badge's own rendered text rather than the whole document.
    // The three verdict strings do appear further down, inside the script's
    // label table, because the client has to localize whatever /api/status
    // reports. What must never happen is the markup claiming a verdict.
    for (const verdict of ["All systems operational", "Partial outage", "Service disruption"]) {
      expect(html).not.toMatch(new RegExp(`<span data-status-label[^>]*>${verdict}</span>`));
    }
  });

  test("stays grey when the status route is unavailable", async ({ page }) => {
    const settled = page.waitForResponse("**/api/status");
    await page.goto("/");
    await settled;
    await flushFrames(page);
    await expect(page.locator(INDICATOR)).toHaveAttribute("data-status", "checking");
    await expect(page.locator(INDICATOR)).toContainText("Checking status");
    // The state most visitors see first, so it needs pinning too. The dot was
    // once #A8A29A: 2.19:1 on the footer, under WCAG 1.4.11's 3:1 for non-text.
    // --color-muted is 4.97:1 and is a palette token rather than a magic hex.
    await expect(page.locator(DOT)).toHaveCSS("background-color", MUTED);
  });

  // The body is parseable and claims green on purpose. With an empty body the
  // badge stays grey because res.json() rejects, so `res.ok` is never exercised
  // and deleting it passes. A 5xx carrying a verdict is the realistic case: a
  // Cloudflare error envelope, or a stale cached body served on a 502.
  test("stays grey when the status route errors, even with a parseable body", async ({ page }) => {
    await page.route("**/api/status", (route) =>
      route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ status: "operational" }),
      }),
    );
    const settled = page.waitForResponse("**/api/status");
    await page.goto("/");
    await settled;
    await flushFrames(page);
    await expect(page.locator(INDICATOR)).toHaveAttribute("data-status", "checking");
    await expect(page.locator(INDICATOR)).toContainText("Checking status");
  });

  // Reaches the .catch through a rejected fetch rather than a bad response.
  test("stays grey when the request itself fails", async ({ page }) => {
    await page.route("**/api/status", (route) => route.abort("failed"));
    await page.goto("/");
    await flushFrames(page);
    await expect(page.locator(INDICATOR)).toHaveAttribute("data-status", "checking");
    await expect(page.locator(INDICATOR)).toContainText("Checking status");
  });

  // Reaches the .catch through res.json() instead. This is the broken-deploy
  // signature: _worker.js fails to load, or a _redirects rule shadows the
  // route, and the client gets a 200 carrying HTML.
  test("stays grey when a 200 carries HTML instead of JSON", async ({ page }) => {
    await page.route("**/api/status", (route) =>
      route.fulfill({
        status: 200,
        contentType: "text/html",
        body: "<!doctype html><title>404</title>",
      }),
    );
    const settled = page.waitForResponse("**/api/status");
    await page.goto("/");
    await settled;
    await flushFrames(page);
    await expect(page.locator(INDICATOR)).toHaveAttribute("data-status", "checking");
    await expect(page.locator(INDICATOR)).toContainText("Checking status");
  });

  for (const [status, label, dotColor] of [
    ["operational", "All systems operational", "rgb(30, 123, 92)"],
    ["partial", "Partial outage", "rgb(168, 85, 24)"],
    ["down", "Service disruption", "rgb(190, 58, 53)"],
  ] as const) {
    test(`renders the ${status} state`, async ({ page }) => {
      await mockStatus(page, status);
      await page.goto("/");
      // Scoped to the footer, which is where the badge belongs. This subsumes
      // the standalone placement test that used to sit at the bottom of the
      // file and never observed its own mock.
      const badge = page.locator(`footer ${INDICATOR}`);
      await expect(badge).toHaveAttribute("data-status", status);
      await expect(badge).toContainText(label);
      // The dot is the only thing that carries state. Each color clears WCAG
      // 1.4.11's 3:1 non-text floor against the footer's --color-background-alt,
      // pinned as a ratio in tests/unit/palette-contrast.test.ts.
      await expect(badge.locator(DOT)).toHaveCSS("background-color", dotColor);
      // And the label never carries it, in any state. --color-success is
      // 4.498:1 on the footer's --color-background-alt, just under AA.
      // palette-contrast.test.ts pins the dot ratios but cannot answer a
      // cascade question like "does the label take a state color", so this
      // assertion is the only guard. "down" is the tempting one to redden.
      await expect(badge.locator(LABEL)).toHaveCSS("color", MUTED);
    });
  }

  // "banana" is absent for the easy reason. "toString" is the one that matters:
  // it resolves on Object.prototype, so an unguarded lookup renders
  // "function toString() { [native code] }" in the footer.
  for (const status of ["banana", "toString"] as const) {
    test(`ignores the unrecognized status "${status}"`, async ({ page }) => {
      await mockStatus(page, status);
      const settled = page.waitForResponse("**/api/status");
      await page.goto("/");
      await settled;
      await flushFrames(page);
      await expect(page.locator(INDICATOR)).toHaveAttribute("data-status", "checking");
      await expect(page.locator(INDICATOR)).toContainText("Checking status");
    });
  }

  test("names the three services it speaks for", async ({ page }) => {
    // The badge reports on snapotter.com's own properties, never on a visitor's
    // self-hosted instance. The title is the only thing that says which.
    await page.goto("/");
    const title = await page.locator(INDICATOR).getAttribute("title");
    // Compared as whole entries, not substrings: "snapotter.com" is a suffix of
    // the other two, so toContain would pass on a title missing the apex.
    const hosts = new Set(title?.split(",").map((host) => host.trim()));
    expect(hosts).toEqual(new Set(["snapotter.com", "demo.snapotter.com", "docs.snapotter.com"]));
  });

  test("keeps the decorative dot out of the accessible name", async ({ page }) => {
    // Without aria-hidden the empty span joins the badge's accessible name.
    await page.goto("/");
    await expect(page.locator(DOT)).toHaveAttribute("aria-hidden", "true");
  });

  test("carries the label table in its markup", async ({ page }) => {
    // Server-rendered, so the response a no-JS reader gets already has it. The
    // browser read below decodes the attribute's entities.
    const html = await (await page.request.get("/")).text();
    expect(html).toMatch(/data-status-indicator[^>]*\sdata-labels="/);
    await page.goto("/");
    const labels = parseLabels(await page.locator(INDICATOR).getAttribute("data-labels"));
    // Resolved server-side and attached to the badge, so the inline script
    // never needs a second request or a build-injected global. Astro's
    // define:vars has no visible declaration for astro check to resolve, which
    // is what made the landing typecheck noisy.
    expect(labels).toEqual({
      checking: en["footer.status.checking"],
      operational: en["footer.status.operational"],
      partial: en["footer.status.partial"],
      down: en["footer.status.down"],
    });
  });

  test("localizes the badge on a locale-prefixed page", async ({ page }) => {
    // Without it, dropping the locale prop from <StatusIndicator /> in
    // Footer.astro serves English on all 20 and every other test still passes.
    await page.goto("/de/");
    const labels = parseLabels(await page.locator(INDICATOR).getAttribute("data-labels"));
    const checking = de["footer.status.checking"];
    // Makes the assertion below mean something: it fails loudly if de.json ever
    // falls back to the English string rather than silently comparing "" to "".
    expect(checking).not.toBe("Checking status");
    // The label table has to be German too, not just the server-rendered
    // default the reader sees first.
    expect(labels.checking).toBe(checking);
    expect(labels.operational).toBe(de["footer.status.operational"]);
    // And the visible default is right in the raw response a no-JS reader gets.
    const html = await (await page.request.get("/de/")).text();
    expect(html).toContain(`>${checking}</span>`);
  });
});
