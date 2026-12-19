/**
 * The retention deadline for a finished job. `deleteAfter` is set only when an
 * enterprise team override applies, so an ordinary instance reads the shared
 * temp-file age (DB setting, env fallback) instead. A null deadline with a
 * non-positive max age means the job never expires.
 *
 * Shared by the jobs tray and shared result links so both report the same
 * deadline; a share must never claim a later expiry than the bytes it serves.
 */
export function jobRetentionDeadline(
  row: { deleteAfter: Date | null; completedAt: Date | null; createdAt: Date },
  maxAgeMs: number,
): Date | null {
  if (row.deleteAfter) return row.deleteAfter;
  if (maxAgeMs <= 0) return null;
  const finishedAt = row.completedAt ?? row.createdAt;
  return new Date(finishedAt.getTime() + maxAgeMs);
}
