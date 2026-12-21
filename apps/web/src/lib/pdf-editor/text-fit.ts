/*
 * The server lays a content text box out with insert_htmlbox(scale_low=0):
 * when the text overflows, MuPDF's Story.fit_scale finds the smallest factor
 * k >= 1 for which a k-times larger box holds the text (rewrapped at the wider
 * width), then draws it scaled by 1 / k. The preview mirrors that search so it
 * shows the size the saved PDF will have.
 */

/** Largest factor k this search tries; text needing more is drawn at 1 / MAX_GROWTH. */
const MAX_GROWTH = 1000;

/**
 * The uniform scale (0 < s <= 1) the server draws a text box's text at.
 * `measure(width)` is the laid-out text height at that wrap width, both in
 * points; the box is `width` x `height`.
 */
export function fitTextScale(
  measure: (width: number) => number,
  width: number,
  height: number,
  delta = 0.001,
): number {
  const fits = (k: number) => measure(k * width) <= k * height + 1e-6;
  if (fits(1)) return 1;
  let low = 1;
  let high = 2;
  while (!fits(high)) {
    low = high;
    high *= 2;
    if (high >= MAX_GROWTH) return 1 / MAX_GROWTH;
  }
  while (high - low > delta) {
    const mid = (low + high) / 2;
    if (fits(mid)) high = mid;
    else low = mid;
  }
  return 1 / high;
}
