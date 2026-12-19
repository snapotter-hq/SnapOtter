/**
 * Cap a region's block size so the mosaic keeps at least a 2x2 grid (#5978).
 *
 * A block wider than half the region rounds to one column and one row, which
 * collapses the whole selection to a single colour. That reads as "nothing
 * happened" even though the tool ran. The cap applies to explicit sizes too:
 * it only binds when the region cannot fit two blocks, and a flat patch there
 * is indistinguishable from a no-op. Full-image pixelation keeps the
 * requested size, because one giant block over the whole image is a
 * deliberate result rather than a selection that vanished.
 *
 * The server and the web panel share this so the block size the panel reports
 * is the one the server actually runs (#5996).
 */
export function clampRegionBlockSize(blockSize: number, width: number, height: number): number {
  const shorterSide = Math.min(width, height);
  const cap = Math.max(2, Math.floor(shorterSide / 2));
  return Math.max(2, Math.min(blockSize, cap));
}
