/**
 * Visibility rules for the home-page starter block.
 *
 * The block used to be admin-only and dismissed per browser. It is now first-run
 * guidance for any signed-in user, tracked as a per-account preference so it
 * follows the person across browsers (#5447).
 */

/** The old per-browser dismissal. Still read so a prior dismissal migrates. */
export const STARTER_DISMISSED_STORAGE_KEY = "snapotter-starter-jobs-dismissed";

/** The per-user preference that records the block as done. */
export const STARTER_JOBS_DISMISSED_PREFERENCE_KEY = "starterJobsDismissedAt";

export interface StarterVisibility {
  /** The dismissal preference has settled; until then we cannot know the answer. */
  loaded: boolean;
  /** The preference (or the migrated legacy marker) records the block as done. */
  dismissed: boolean;
  /** This account has opened a tool, so first-run guidance has done its job. */
  hasRecentTools: boolean;
}

/**
 * Show the block to any user who has not dismissed it and has no recent tools.
 * No role check: the old rule hid it from every non-admin, which is exactly the
 * dead end #5447 reports.
 */
export function shouldShowStarterJobs({
  loaded,
  dismissed,
  hasRecentTools,
}: StarterVisibility): boolean {
  return loaded && !dismissed && !hasRecentTools;
}

export interface StarterMigration {
  /** The preference already says done; nothing to migrate. */
  preferenceSet: boolean;
  /** The old per-browser key under STARTER_DISMISSED_STORAGE_KEY. */
  legacyDismissed: boolean;
  /**
   * The instance has finished a tool run. Only admins can read the marker, so
   * this is false for everyone else. It exists only to migrate admins who used
   * the card's predecessor; it is not part of the live visibility rule.
   */
  instanceHasProcessed: boolean;
  hasRecentTools: boolean;
}

/**
 * Seed the preference for an existing user who was already "past" first-run
 * guidance. Treating an unset preference as dismissed in these cases is what
 * stops a returning admin (or anyone with recents) from seeing the card again
 * after the role gate came off (#5447).
 */
export function shouldMigrateStarterDismissal({
  preferenceSet,
  legacyDismissed,
  instanceHasProcessed,
  hasRecentTools,
}: StarterMigration): boolean {
  if (preferenceSet) return false;
  return legacyDismissed || instanceHasProcessed || hasRecentTools;
}

/**
 * Read the legacy per-browser dismissal. Kept because e2e setup and older
 * browsers still carry it; a truthy value migrates to the preference.
 */
export function readLegacyStarterDismissal(): boolean {
  try {
    return localStorage.getItem(STARTER_DISMISSED_STORAGE_KEY) !== null;
  } catch {
    return false;
  }
}
