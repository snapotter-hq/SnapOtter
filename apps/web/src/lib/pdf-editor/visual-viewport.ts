/*
 * Typing into a field on a phone: iOS zooms the page in on any input whose
 * font is under 16px, and the virtual keyboard covers the bottom of the
 * screen without resizing the layout. These helpers keep an inline editor
 * readable and in view.
 */

/** Smallest input font size iOS Safari does not zoom in on. */
export const MIN_INPUT_FONT_PX = 16;

/**
 * How much to enlarge an input's font (and box) so its font size is at least
 * MIN_INPUT_FONT_PX; the caller scales it back down by the same factor with a
 * transform, so it looks the same.
 */
export function inputZoomFactor(fontSize: number): number {
  return fontSize > 0 && fontSize < MIN_INPUT_FONT_PX ? MIN_INPUT_FONT_PX / fontSize : 1;
}

/**
 * Pixels to scroll so a box (client coordinates) sits inside the visible part
 * of the screen (the visual viewport, above the keyboard) with `margin` to
 * spare. Positive scrolls the content up.
 */
export function keyboardRevealDelta(
  box: { top: number; bottom: number },
  visible: { offsetTop: number; height: number },
  margin: number,
): number {
  const top = visible.offsetTop + margin;
  const bottom = visible.offsetTop + visible.height - margin;
  if (box.bottom > bottom) return box.bottom - bottom;
  if (box.top < top) return box.top - top;
  return 0;
}
