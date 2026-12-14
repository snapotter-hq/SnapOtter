/**
 * Path of the first non-finite number in parsed settings JSON, or null.
 * JSON.parse turns an overflowing literal like 1e999 into Infinity, and an
 * unbounded z.number() accepts it, so the settings boundary checks once here
 * instead of every field carrying .finite() (#6265).
 */
export function findNonFiniteNumber(value: unknown, path: string[] = []): string | null {
  if (typeof value === "number") return Number.isFinite(value) ? null : path.join(".");
  if (value === null || typeof value !== "object") return null;
  for (const [key, child] of Object.entries(value)) {
    const found = findNonFiniteNumber(child, [...path, key]);
    if (found !== null) return found;
  }
  return null;
}

/** The pipeline routes' per-issue `details` shape for a non-finite settings number, or null. */
export function nonFiniteSettingsDetails(
  settings: unknown,
): Array<{ path: string; message: string }> | null {
  const path = findNonFiniteNumber(settings);
  return path === null ? null : [{ path, message: "Number must be finite" }];
}
