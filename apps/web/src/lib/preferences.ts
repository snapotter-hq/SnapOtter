import { apiGet, apiPut } from "./api";

export type Preferences = Record<string, unknown>;

// One GET /v1/preferences per page load, shared by every consumer. The support
// button, recent tools, pins and the starter block each read a single key, and
// with their own requests a tool page fetched the same object twice (#6263).
// Login and logout reload the page, so the cache never spans two accounts.
let cached: Promise<Preferences> | null = null;

/**
 * The account's preferences, fetched once and shared. A failed read is not
 * kept, so the next caller retries.
 */
export function loadPreferences(): Promise<Preferences> {
  if (!cached) {
    share(
      apiGet<{ preferences?: Preferences }>("/v1/preferences").then((d) => d.preferences ?? {}),
    );
  }
  return cached as Promise<Preferences>;
}

function share(next: Promise<Preferences>): void {
  cached = next;
  next.catch(() => {
    if (cached === next) cached = null;
  });
}

/**
 * Write preference keys, then fold them into the shared copy so a consumer
 * that loads later sees the new values instead of the page-load snapshot.
 */
export async function savePreferences(patch: Preferences): Promise<void> {
  await apiPut("/v1/preferences", patch);
  const current = cached;
  if (current) share(current.then((prefs) => ({ ...prefs, ...patch })));
}

/** Forget the shared copy (logout, and a test seam between cases). */
export function resetPreferencesCache(): void {
  cached = null;
}
