import { expect, type Page, test } from "@playwright/test";
import { waitForHydration } from "./helpers";

/**
 * Named CTA and copy events. The docs build carries no PostHog key, so each
 * test swaps in a recording stub and sets the snippet's own once-guard.
 * Internal link clicks route client-side, which keeps the stub's call list;
 * external links are exercised with auxclick so the test never leaves the site.
 */

type Capture = [event: string, props: Record<string, string>];

async function stubPostHog(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as Record<string, unknown>;
    const calls: unknown[] = [];
    w.__docsCalls = calls;
    w.__snapotterAnalytics = 1;
    w.posthog = {
      __SV: 1,
      init() {},
      capture: (...args: unknown[]) => calls.push(args),
    };
  });
}

async function captures(page: Page): Promise<Capture[]> {
  return page.evaluate(() => (window as unknown as { __docsCalls: Capture[] }).__docsCalls);
}

test.describe("docs CTA and copy events", () => {
  test.beforeEach(async ({ page, context }) => {
    await context.grantPermissions(["clipboard-write"]);
    await stubPostHog(page);
  });

  test("home command copy sends the copy event with the home source", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/");
    await waitForHydration(page);

    await page.locator("main .cmd .copy").click();

    await expect(page.locator("main .cmd .copy")).toHaveText("Copied!");
    await expect
      .poll(() => captures(page))
      .toEqual([["docs_copy_command", { source: "home_hero", locale: "en", path: "/" }]]);
  });

  test("home primary CTA sends a CTA event and navigates to getting started", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/");
    await waitForHydration(page);

    await page.locator('a[data-docs-cta="getting_started"][data-docs-location="hero"]').click();
    await expect(page).toHaveURL(/\/guide\/getting-started$/);

    const sent = await captures(page);
    expect(sent).toEqual([
      [
        "docs_cta_clicked",
        {
          cta: "getting_started",
          location: "hero",
          href: "/guide/getting-started",
          locale: "en",
        },
      ],
    ]);
  });

  test("home demo link reports the live_demo CTA", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/");
    await waitForHydration(page);

    await page
      .locator('a[data-docs-cta="live_demo"][data-docs-location="hero_meta"]')
      .dispatchEvent("auxclick", { button: 1 });

    const sent = await captures(page);
    expect(sent).toEqual([
      [
        "docs_cta_clicked",
        {
          cta: "live_demo",
          location: "hero_meta",
          href: "https://demo.snapotter.com",
          locale: "en",
        },
      ],
    ]);
  });

  test("code block copy sends the same event with the page path and language", async ({ page }) => {
    await page.goto("/guide/getting-started");
    await waitForHydration(page);

    await page.locator(".vp-doc div.language-bash button.copy").first().click();

    await expect
      .poll(() => captures(page))
      .toEqual([
        [
          "docs_copy_command",
          {
            source: "code_block",
            locale: "en",
            path: "/guide/getting-started",
            language: "bash",
          },
        ],
      ]);
  });

  test("a middle-click on the primary CTA counts too", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/");
    await waitForHydration(page);

    await page
      .locator('a[data-docs-cta="getting_started"][data-docs-location="hero"]')
      .dispatchEvent("auxclick", { button: 1 });

    const sent = await captures(page);
    expect(sent.map(([, p]) => `${p.cta}@${p.location}`)).toEqual(["getting_started@hero"]);
  });

  test("localized home CTAs report the page locale", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/de/");
    await waitForHydration(page);

    await page
      .locator('a[data-docs-cta="getting_started"][data-docs-location="hero"]')
      .dispatchEvent("auxclick", { button: 1 });

    const sent = await captures(page);
    expect(sent).toEqual([
      [
        "docs_cta_clicked",
        {
          cta: "getting_started",
          location: "hero",
          href: "/de/guide/getting-started",
          locale: "de",
        },
      ],
    ]);
  });

  test("a click outside any tagged element sends nothing", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/");
    await waitForHydration(page);

    await page.locator("h1").first().click();

    expect(await captures(page)).toEqual([]);
  });
});

test("without PostHog on the page, tracked clicks don't throw", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-write"]);
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(err.message));
  await page.addInitScript(() => {
    (window as unknown as Record<string, unknown>).__snapotterAnalytics = 1;
  });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  await waitForHydration(page);

  await page.locator("main .cmd .copy").click();
  await expect(page.locator("main .cmd .copy")).toHaveText("Copied!");

  expect(errors).toEqual([]);
});
