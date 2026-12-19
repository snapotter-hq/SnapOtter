import type { Page } from "@playwright/test";

/**
 * Wait until every entrance animation on the page has finished.
 *
 * `.reveal` transitions opacity over 0.7s and the delay modifiers push the last
 * one to 1.2s, while `networkidle` fires as soon as the requests stop. The hero
 * category cards fade in through `.animate-fade-up` with a further 0.22s delay.
 * An axe scan in either window samples a card at partial opacity, blends its
 * colour with the page background, and reports a contrast ratio the user never
 * sees: `#f1ebe8` on `#b74939` instead of white on `#BE4A3C`. That is how the
 * landing contrast spec produced 4.41:1 failures against markup that measures
 * clean once the animation settles.
 *
 * Waits for no element to be mid-transition, and for every finite CSS animation
 * to stop running. Infinite decoration (the testimonial marquee, the cursor
 * blink, the drifting mesh gradients) never finishes and is excluded by its
 * non-finite iteration count. An element still at 0 has not been scrolled into
 * view and is not going to move, so it is settled too.
 */
export async function waitForEntranceSettled(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    const revealed = document.querySelectorAll<HTMLElement>(".reveal");
    const revealsSettled = [...revealed].every((element) => {
      const opacity = Number.parseFloat(getComputedStyle(element).opacity);
      return opacity === 0 || opacity === 1;
    });
    if (!revealsSettled) return false;
    return document.getAnimations().every((animation) => {
      const timing = animation.effect?.getComputedTiming();
      if (!timing || !Number.isFinite(timing.endTime)) return true;
      return animation.playState !== "running";
    });
  });
}
