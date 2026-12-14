/**
 * Throws when a value the test depends on is missing, narrowing it for the
 * assertions that follow. Use where a null check would otherwise need a
 * non-null assertion.
 */
export function required<T>(value: T, what: string): NonNullable<T> {
  if (value == null) throw new Error(`expected ${what}`);
  return value;
}
