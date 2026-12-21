import { expect, type Page, test } from "@playwright/test";

/**
 * Named CTA events (#5010). The build carries a placeholder PostHog key, so a
 * real snippet would try to load the SDK from an unroutable host. Each test
 * swaps in a recording stub instead and sets the snippet's own once-guard, so
 * the inline loader never runs. Link default actions are cancelled in the
 * bubble phase, after the tracker's capture-phase listener has fired, so the
 * page stays put and nothing reaches docs.snapotter.com or the demo.
 */

type Capture = [event: string, props: Record<string, string>];

async function stubPostHog(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as Record<string, unknown>;
    const calls: unknown[] = [];
    w.__ctaCalls = calls;
    w.__snapotterAnalytics = 1;
    w.posthog = {
      __SV: 1,
      init() {},
      capture: (...args: unknown[]) => calls.push(args),
    };
    document.addEventListener("click", (e) => {
      if ((e.target as Element | null)?.closest?.("a")) e.preventDefault();
    });
  });
}

async function captures(page: Page): Promise<Capture[]> {
  return page.evaluate(() => (window as unknown as { __ctaCalls: Capture[] }).__ctaCalls);
}

test.describe("landing CTA events", () => {
  test.beforeEach(async ({ page }) => {
    await stubPostHog(page);
  });

  test("hero Download, live demo and a platform card each send one event", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/");

    await page.locator("#hero-download").click();
    await page.locator('a[data-cta="live-demo"][data-cta-location="hero"]').click();
    await page
      .locator('a[data-cta="download"][data-cta-location="platforms"][data-cta-detail="linux"]')
      .click();

    const sent = await captures(page);
    expect(sent.map(([event, p]) => `${event}:${p.cta}@${p.location}`)).toEqual([
      "landing_cta_clicked:download@hero",
      "landing_cta_clicked:live-demo@hero",
      "landing_cta_clicked:download@platforms",
    ]);
    // The hero button names the visitor's OS, which depends on the test browser,
    // so only check it carries one.
    expect(sent[0][1].detail).toMatch(/^(macos|windows|linux)$/);
    expect(sent[1][1]).toMatchObject({ href: "https://demo.snapotter.com", locale: "en" });
    expect(sent[2][1]).toMatchObject({ detail: "linux", locale: "en" });
  });

  test("navbar Download is told apart from the pricing Download", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/");

    await page.locator('a[data-cta="download"][data-cta-location="nav"]').click();
    await page.locator('a[data-cta="download"][data-cta-location="pricing"]').click();

    const sent = await captures(page);
    expect(sent.map(([, p]) => `${p.cta}@${p.location}`)).toEqual([
      "download@nav",
      "download@pricing",
    ]);
  });

  test("phone: the sticky bar and the mobile menu report their own location", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("/");

    await page.locator('a[data-cta="download"][data-cta-location="sticky-mobile"]').click();
    await page.getByLabel("Toggle menu").click();
    await page.locator('a[data-cta="download"][data-cta-location="nav-mobile"]').click();

    const sent = await captures(page);
    expect(sent.map(([, p]) => `${p.cta}@${p.location}`)).toEqual([
      "download@sticky-mobile",
      "download@nav-mobile",
    ]);
  });

  test("a middle-click on a CTA link counts too", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/");

    await page
      .locator('a[data-cta="download"][data-cta-location="nav"]')
      .dispatchEvent("auxclick", { button: 1 });

    const sent = await captures(page);
    expect(sent.map(([, p]) => `${p.cta}@${p.location}`)).toEqual(["download@nav"]);
  });

  test("a click outside any CTA sends nothing", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/");

    await page.locator("h1").first().click();

    expect(await captures(page)).toEqual([]);
  });
});

test("without PostHog on the page, CTA clicks don't throw", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(err.message));
  await page.addInitScript(() => {
    // Stand in for a fork build: no key, so no snippet and no window.posthog.
    (window as unknown as Record<string, unknown>).__snapotterAnalytics = 1;
  });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");

  // The nav Download link is an in-page anchor, so the click can't leave the page.
  await page.locator('a[data-cta="download"][data-cta-location="nav"]').click();

  expect(errors).toEqual([]);
});
