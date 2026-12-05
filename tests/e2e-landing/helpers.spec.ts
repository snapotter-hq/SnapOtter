import { expect, test } from "@playwright/test";
import { waitForEntranceSettled } from "./helpers.js";

/**
 * Pins the waiting contract the contrast scans depend on (#5412, #4260).
 *
 * The scan used to call the helper after `networkidle`, which says nothing
 * about the hero category cards: they fade in through `.animate-fade-up` and
 * axe sometimes sampled them at partial opacity. Injecting a fresh finite
 * animation reproduces that window on demand, so this fails whenever the
 * helper only looks at `.reveal` elements.
 */
test("waitForEntranceSettled waits out a running finite animation", async ({ page }) => {
  await page.goto("/");
  await page.waitForLoadState("networkidle");

  await page.evaluate(() => {
    const style = document.createElement("style");
    style.textContent = "@keyframes entrance-probe { from { opacity: 0 } to { opacity: 1 } }";
    const probe = document.createElement("div");
    probe.id = "entrance-probe";
    probe.style.cssText =
      "position:fixed;inset:0;pointer-events:none;opacity:0;animation:entrance-probe 2s linear both";
    document.head.appendChild(style);
    document.body.appendChild(probe);
  });

  await waitForEntranceSettled(page);

  // Read immediately, without polling: a helper that returns mid-animation
  // leaves the probe below full opacity instead of catching up later.
  const opacity = await page.$eval("#entrance-probe", (el) => getComputedStyle(el).opacity);
  expect(opacity).toBe("1");
});
