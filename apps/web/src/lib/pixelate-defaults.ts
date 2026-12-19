/**
 * Pixelate's first-run block size (#5734). A 12 px block on a 4000 px photo
 * covers 0.3 percent of its width, which reads as "nothing happened" at
 * fit-to-screen zoom. Scale the starting size with the long edge so the first
 * result is visibly pixelated, and let the slider start from that value.
 *
 * The API default stays 12: the panel sends the resolved size explicitly, so
 * the server and the preview always agree, and API callers that omit the field
 * keep the size their docs promise.
 */
export const PIXELATE_BLOCK_SIZE_MIN = 2;
export const PIXELATE_BLOCK_SIZE_MAX = 128;
export const PIXELATE_BLOCK_SIZE_FLOOR = 12;
export const PIXELATE_LONG_EDGE_PER_BLOCK = 300;

export function defaultPixelateBlockSize(
  dims: { w: number; h: number } | null | undefined,
): number {
  if (!dims) return PIXELATE_BLOCK_SIZE_FLOOR;
  const longEdge = Math.max(dims.w, dims.h);
  if (!Number.isFinite(longEdge) || longEdge <= 0) return PIXELATE_BLOCK_SIZE_FLOOR;
  const scaled = Math.round(longEdge / PIXELATE_LONG_EDGE_PER_BLOCK);
  return Math.min(PIXELATE_BLOCK_SIZE_MAX, Math.max(PIXELATE_BLOCK_SIZE_FLOOR, scaled));
}
