import { sql } from "drizzle-orm";
import { db } from "../db/index.js";

/** How many affected usernames the warning names before it becomes a list. */
const USERNAME_SAMPLE_LIMIT = 5;

export interface OrphanedTeamMembers {
  count: number;
  usernames: string[];
}

/**
 * Users whose `team` points at a teams.id that no longer exists.
 *
 * There is no foreign key on users.team (#1518), so a team deleted without
 * moving its members first, a 1.x import that could not map a name, or a
 * hand-edited row leaves these users unmanaged: every per-team lookup (storage
 * quota, retention, legal hold, MFA policy) skips a missing team without a
 * word. The boot log and the Teams settings page surface them so an admin can
 * move them back onto a real team.
 */
export async function findOrphanedTeamMembers(): Promise<OrphanedTeamMembers> {
  const { rows } = await db.execute<{ username: string }>(sql`
    SELECT u.username
    FROM users u
    WHERE NOT EXISTS (SELECT 1 FROM teams t WHERE t.id = u.team)
    ORDER BY u.username
  `);
  return {
    count: rows.length,
    usernames: rows.slice(0, USERNAME_SAMPLE_LIMIT).map((row) => row.username),
  };
}
