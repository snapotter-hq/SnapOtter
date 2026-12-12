/**
 * Server-side entry point for the region block clamp. The implementation lives
 * in `@snapotter/shared` so the web panel renders the same effective block the
 * server runs for a small selection (#5996).
 */
export { clampRegionBlockSize } from "@snapotter/shared";
