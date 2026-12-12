/** A unit the resize tool accepts for its width and height. */
export const RESIZE_UNITS = ["px", "cm", "mm", "in"] as const;
export type ResizeUnit = (typeof RESIZE_UNITS)[number];

/** Units that describe a printed size rather than a pixel grid. */
export type PhysicalUnit = Exclude<ResizeUnit, "px">;

export const MM_PER_INCH = 25.4;

const MM_PER_UNIT: Record<PhysicalUnit, number> = { cm: 10, mm: 1, in: MM_PER_INCH };

/**
 * Convert a physical size to pixels at a print resolution.
 *
 * The one rounding rule is `Math.round`, shared by the API schema, the web
 * hint, and the tests so a printed size converts to exactly one pixel count.
 * 3.5 cm at 300 DPI is 413 px. `px` passes the value through rounded, which
 * keeps the helper usable for every unit the panel offers.
 */
export function physicalToPixels(value: number, unit: ResizeUnit, dpi: number): number {
  if (unit === "px") return Math.round(value);
  return Math.round((value * MM_PER_UNIT[unit] * dpi) / MM_PER_INCH);
}
