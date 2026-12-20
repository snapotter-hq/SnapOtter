// Byte sizes of the two files behind the before/after slider. They are written
// down here (not read at build time) so the page never touches the filesystem;
// tests/unit/landing/compare-demo.test.ts fails if a file changes without this.
export const COMPARE_DEMO = {
  width: 1400,
  height: 875,
  original: { src: "/demo/compare-original.jpg", bytes: 1_311_913 },
  compressed: { src: "/demo/compare-compressed.jpg", bytes: 109_916 },
} as const;

/** Decimal units, matching what macOS and most file managers show. */
export function formatBytes(bytes: number, locale = "en"): string {
  if (bytes >= 1_000_000) {
    const mb = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(
      bytes / 1_000_000,
    );
    return `${mb} MB`;
  }
  const kb = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(bytes / 1000);
  return `${kb} KB`;
}

export function savedPercent(before: number, after: number): number {
  return Math.round((1 - after / before) * 100);
}
