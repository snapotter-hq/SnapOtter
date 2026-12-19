import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { waitForEntranceSettled } from "./helpers.js";

/**
 * Color-contrast smoke for the landing site (issue #557). The landing shares
 * the Otter palette with the app but had no axe coverage, so AA regressions
 * shipped unnoticed. Scans the pages that exercise every palette role:
 * hero + CTA gradient + category cards (/), tool grid chips (/tools),
 * dark sections and comparison table (/enterprise), prose links (/faq),
 * and the SEO card grids (/self-hosted).
 */

// Every page family, not every page. The five original entries all sit at the top
// of their trees, so the two families with their own palette work (the category
// badge on a tool-detail page, the risk callout on a self-hosted spoke) were the
// only ones with AA failures and the only ones nobody was scanning.
const PAGES = [
  "/",
  "/tools",
  "/enterprise",
  "/faq",
  "/self-hosted",
  "/download/",
  "/tools/image/resize/",
  "/tools/pdf/merge-pdf/",
  "/self-hosted/pdf-ocr/",
  "/alternatives/convertio/",
];

// axe on the heaviest pages plus a cold preview server can outrun the 30 s default on
// slower hosts (the windows WSL2 fleet host, #5240), so each scan gets triple the budget.
for (const path of PAGES) {
  test(`landing ${path} has no color-contrast violations`, async ({ page }) => {
    test.slow();
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    await waitForEntranceSettled(page);
    const results = await new AxeBuilder({ page }).withTags(["wcag2aa"]).analyze();
    const contrast = results.violations.filter((v) => v.id === "color-contrast");
    const offenders = contrast.flatMap((v) =>
      v.nodes.map((n) => `${n.target.join(" ")}: ${n.failureSummary?.split("\n")[1] ?? ""}`),
    );
    expect(offenders, `color-contrast violations on ${path}`).toEqual([]);
  });
}

/**
 * Contrast was the only rule under watch, so a critical ARIA defect on the hero
 * search sat on every localized home page unnoticed. This covers the rest of
 * WCAG A/AA plus heading order, across the same page families.
 */
const WCAG_PAGES = ["/", "/ar/", "/tools/image/resize/", "/self-hosted/pdf-ocr/", "/tools/"];

for (const path of WCAG_PAGES) {
  test(`landing ${path} has no WCAG A/AA or heading-order violations`, async ({ page }) => {
    test.slow();
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    await waitForEntranceSettled(page);
    // AxeBuilder#withRules overwrites withTags (they cannot be chained on one
    // builder), so run the WCAG A/AA tag pass and the best-practice heading-order
    // rule in separate analyze() calls, matching the #sponsors check below.
    const wcagResults = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    // Guard against AxeBuilder#withRules silently overwriting withTags again.
    expect(wcagResults.passes.length, `WCAG A/AA rules executed on ${path}`).toBeGreaterThan(5);
    const headingResults = await new AxeBuilder({ page }).withRules(["heading-order"]).analyze();
    const offenders = [...wcagResults.violations, ...headingResults.violations].map(
      (v) => `${v.id} [${v.impact}] ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`,
    );
    expect(offenders, `axe violations on ${path}`).toEqual([]);
  });
}

test("landing #sponsors slot passes WCAG contrast after reveal scroll", async ({ page }) => {
  test.slow();
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  const sponsors = page.locator("#sponsors");
  await sponsors.scrollIntoViewIfNeeded();
  await expect(sponsors).toHaveClass(/visible/);
  await waitForEntranceSettled(page);
  const wcagResults = await new AxeBuilder({ page })
    .include("#sponsors")
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  const headingResults = await new AxeBuilder({ page })
    .include("#open-source")
    .withRules(["heading-order"])
    .analyze();
  const offenders = [...wcagResults.violations, ...headingResults.violations].map(
    (v) => `${v.id} [${v.impact}] ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`,
  );
  expect(offenders, "axe violations on #sponsors").toEqual([]);
});
