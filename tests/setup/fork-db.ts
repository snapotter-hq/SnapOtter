import crypto from "node:crypto";
import { createRequire } from "node:module";
import { join } from "node:path";

// pg lives in the api workspace, and tests/global-setup.ts (which also uses
// this module, at teardown) loads outside the resolution vitest gives test
// files, so resolve it the way global-setup does.
const pg = createRequire(join(process.cwd(), "apps/api/package.json"))("pg") as typeof import("pg");

/**
 * A run older than this is presumed dead, whatever its pids look like. Longer
 * than any full run on the slowest host (well under an hour), so a live run
 * cannot be reaped even when its pids live in another namespace; a run paused
 * for longer than this one is the accepted cost, since its objects were about
 * to be abandoned anyway (#1369).
 */
export const STALE_RUN_AGE_MS = 6 * 60 * 60 * 1000;

// A timestamped run id is `<unix-seconds-hex>_<random hex>`. A start time
// before the harness existed means the field is not a real timestamp (a
// hand-made or corrupted id), and reading it as one would make a live run look
// centuries old.
const MIN_PLAUSIBLE_RUN_START_MS = Date.UTC(2020, 0, 1);
const TIMESTAMPED_RUN_ID = /^([0-9a-f]{1,12})_[0-9a-f]{1,16}$/;

/**
 * Mint a run id that carries the time the run started, so a later run can tell
 * this one's leftovers from a live run's when it died before teardown (#1369).
 * The random half keeps two runs in the same second apart.
 */
export function newRunId(now = Date.now()): string {
  return `${Math.floor(now / 1000).toString(16)}_${crypto.randomBytes(4).toString("hex")}`;
}

/**
 * When `runId`'s run started, or null when the id has no usable timestamp
 * (ids minted before #1369 were eight random hex characters).
 */
export function runStartTime(runId: string): number | null {
  const match = TIMESTAMPED_RUN_ID.exec(runId);
  if (!match) return null;
  const started = Number.parseInt(match[1], 16) * 1000;
  return Number.isSafeInteger(started) && started >= MIN_PLAUSIBLE_RUN_START_MS ? started : null;
}

/**
 * Per-file databases are named `snapotter_test_<run>_<pid>_<hex>`: the test
 * run (minted once in tests/global-setup.ts), the test process that cloned it,
 * and a random tag. Vitest runs each file in its own process, so once that pid
 * is gone the database is garbage.
 *
 * The run id is what keeps a sweep to its own run. A pid only means something
 * inside the sweeper's own pid namespace, so on a server two runs share (a
 * container and the host, say, through TEST_DATABASE_URL) a sweep keyed on pid
 * alone would drop the other run's live databases.
 *
 * The run id gained a timestamp in #1369; ids without one still parse, so a
 * run on older code isn't invisible to the sweeps while it is still going.
 */
const FORK_DB = /^snapotter_test_([0-9a-f]+(?:_[0-9a-f]+)?)_(\d+)_[0-9a-f]+$/;

export function forkDatabaseName(runId: string, pid: number): string {
  return `snapotter_test_${runId}_${pid}_${crypto.randomUUID().slice(0, 8)}`;
}

/** The run `name` belongs to if it is a per-file database, else null. */
export function forkDatabaseRunId(name: string): string | null {
  return FORK_DB.exec(name)?.[1] ?? null;
}

/** The pid that owns `name` if it is one of this run's per-file databases, else null. */
export function forkDatabaseOwner(name: string, runId: string): number | null {
  const match = FORK_DB.exec(name);
  return match && match[1] === runId ? Number(match[2]) : null;
}

/**
 * Each file also logs in as its own member of the runtime role (see
 * per-fork-env.ts), named `<runtimeRole>_<run>_<pid>_<hex>` for the same
 * reasons as its database (#1315). The random tag matters more here: with a
 * pid-only name, a file whose pid was reused would find the dead file's role,
 * skip creating it, and then lose it to a sweep.
 */
export function forkRoleName(runtimeRole: string, runId: string, pid: number): string {
  return `${runtimeRole}_${runId}_${pid}_${crypto.randomUUID().slice(0, 8)}`;
}

// `<run>_<pid>_<hex>`, with the run id in either its timestamped or its older
// shape. One optional underscore keeps the split unambiguous: a pre-#1369 run
// id is a single hex word, so it can never be read as a timestamped id's two.
const ROLE_AFTER_RUNTIME = /^([0-9a-f]+(?:_[0-9a-f]+)?)_(\d+)_[0-9a-f]+$/;

/** The run `name` belongs to if it is a per-file role, else null. */
export function forkRoleRunId(name: string, runtimeRole: string): string | null {
  const prefix = `${runtimeRole}_`;
  if (!name.startsWith(prefix)) return null;
  return ROLE_AFTER_RUNTIME.exec(name.slice(prefix.length))?.[1] ?? null;
}

/** The pid that owns `name` if it is one of this run's per-file roles, else null. */
export function forkRoleOwner(name: string, runtimeRole: string, runId: string): number | null {
  const prefix = `${runtimeRole}_${runId}_`;
  if (!name.startsWith(prefix)) return null;
  const match = /^(\d+)_[0-9a-f]+$/.exec(name.slice(prefix.length));
  return match ? Number(match[1]) : null;
}

export function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // Only ESRCH means gone. Anything else (EPERM: someone else's process)
    // counts as alive, so a surprise can only delay a drop.
    return (err as NodeJS.ErrnoException).code !== "ESRCH";
  }
}

/**
 * Drop a per-file database. WITH (FORCE) because its owner may have died a
 * moment ago and the server can still be tearing down that session, which a
 * plain DROP DATABASE refuses. Names come from forkDatabaseName (hex and
 * digits), never from test input, so it is safe to interpolate.
 */
export async function dropForkDatabase(baseUrl: string, dbName: string): Promise<void> {
  const admin = new pg.Client({ connectionString: baseUrl });
  await admin.connect();
  try {
    await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
  } finally {
    await admin.end();
  }
}

/**
 * Drop this run's per-file databases whose test process has exited. Nothing
 * dropped them before, so a full run grew the test Postgres to about 6 GB
 * (#1277), and that now lives on tmpfs, in the Docker VM's memory. Running this
 * as each file starts keeps the total near the number of live forks, and also
 * clears the databases of files that crashed.
 *
 * Only exited owners are touched: a live file's connections are never cut, and
 * a reused pid can only delay a drop, never cause a wrong one (the random tag
 * means a new owner of that pid gets a different name). Failing to list is
 * fatal, since cloning this file's own database would fail next anyway; failing
 * to drop one leftover is not, since a later sweep retries it.
 */
export async function dropOrphanedForkDatabases(baseUrl: string, runId: string): Promise<string[]> {
  const admin = new pg.Client({ connectionString: baseUrl });
  await admin.connect();
  let names: string[];
  try {
    const { rows } = await admin.query<{ datname: string }>(
      "SELECT datname FROM pg_database WHERE datname LIKE 'snapotter\\_test\\_%'",
    );
    names = rows.map((r) => r.datname);
  } finally {
    await admin.end();
  }
  const dropped: string[] = [];
  for (const name of names) {
    const owner = forkDatabaseOwner(name, runId);
    if (owner === null || processAlive(owner)) continue;
    try {
      await dropForkDatabase(baseUrl, name);
      dropped.push(name);
    } catch (err) {
      console.warn(`[fork-db] could not drop orphaned ${name}; a later sweep will retry`, err);
    }
  }
  return dropped;
}

/** Names from `query` (one text column) on the base server. */
async function listNames(baseUrl: string, query: string): Promise<string[]> {
  const admin = new pg.Client({ connectionString: baseUrl });
  await admin.connect();
  try {
    return (await admin.query<{ name: string }>(query)).rows.map((r) => r.name);
  } finally {
    await admin.end();
  }
}

async function dropRole(baseUrl: string, role: string): Promise<void> {
  const admin = new pg.Client({ connectionString: baseUrl });
  await admin.connect();
  try {
    await admin.query(`DROP ROLE IF EXISTS ${role}`);
  } finally {
    await admin.end();
  }
}

/**
 * Drop this run's per-file roles whose test process has exited (#1315). Runs
 * after the database sweep, since a role can't be dropped while it still
 * owns anything, and the file's database is the only thing it could own.
 * Same failure policy as the database sweep: listing fails loudly, a single
 * drop only warns.
 */
export async function dropOrphanedForkRoles(
  baseUrl: string,
  runtimeRole: string,
  runId: string,
): Promise<string[]> {
  const names = await listNames(
    baseUrl,
    `SELECT rolname AS name FROM pg_roles WHERE starts_with(rolname, '${runtimeRole}_${runId}_')`,
  );
  const dropped: string[] = [];
  for (const name of names) {
    const owner = forkRoleOwner(name, runtimeRole, runId);
    if (owner === null || processAlive(owner)) continue;
    try {
      await dropRole(baseUrl, name);
      dropped.push(name);
    } catch (err) {
      console.warn(`[fork-db] could not drop orphaned role ${name}; a later sweep will retry`, err);
    }
  }
  return dropped;
}

/**
 * Drop everything a finished run left behind: its per-file databases and
 * roles, whatever their owners' state. Called from global teardown, when every
 * fork of the run has exited. The per-file sweeps only ever clear files that
 * finished before another one started, so a run's last files outlived it; on
 * a long-lived TEST_DATABASE_URL server they piled up run after run (#1315).
 *
 * One failed drop doesn't stop the rest: the result lists what went and, in
 * `failed`, what's still there, so the caller can name it.
 */
export async function dropRunLeftovers(
  baseUrl: string,
  runtimeRole: string,
  runId: string,
): Promise<{ databases: string[]; roles: string[]; failed: string[] }> {
  const result = { databases: [] as string[], roles: [] as string[], failed: [] as string[] };
  const databases = (
    await listNames(
      baseUrl,
      "SELECT datname AS name FROM pg_database WHERE datname LIKE 'snapotter\\_test\\_%'",
    )
  ).filter((name) => forkDatabaseOwner(name, runId) !== null);
  for (const name of databases) {
    try {
      await dropForkDatabase(baseUrl, name);
      result.databases.push(name);
    } catch {
      result.failed.push(name);
    }
  }
  // Attempted even when a database stayed: every other role can still go.
  const roles = (
    await listNames(
      baseUrl,
      `SELECT rolname AS name FROM pg_roles WHERE starts_with(rolname, '${runtimeRole}_${runId}_')`,
    )
  ).filter((name) => forkRoleOwner(name, runtimeRole, runId) !== null);
  for (const name of roles) {
    try {
      await dropRole(baseUrl, name);
      result.roles.push(name);
    } catch {
      result.failed.push(name);
    }
  }
  return result;
}

export interface StaleRunSweep {
  databases: string[];
  roles: string[];
  /** Objects left in place because their run id has no start time to age. */
  skipped: string[];
  /** Objects that should have gone but could not be dropped. */
  failed: string[];
}

/**
 * Drop the per-file databases and roles of any other run that started more
 * than STALE_RUN_AGE_MS ago (#1369). A run killed before teardown never gets
 * to its own sweeps, and no later run shares its id, so on a server that
 * outlives runs those objects used to stay forever.
 *
 * Age comes from the run id, never from a pid: another run's pids may live in
 * another pid namespace, where "not running here" proves nothing. This run's
 * own objects and any run young enough to still be going are left alone.
 * Objects under an id without a timestamp (minted before #1369) are named in
 * `skipped` rather than guessed at. Databases go before roles, since a role
 * cannot be dropped while it owns anything.
 *
 * A listing failure throws, so startup fails loudly rather than skipping the
 * sweep unnoticed; a single failed drop is reported in `failed`.
 */
export async function dropStaleRunLeftovers(
  baseUrl: string,
  runtimeRole: string,
  runId: string,
  now = Date.now(),
): Promise<StaleRunSweep> {
  const result: StaleRunSweep = { databases: [], roles: [], skipped: [], failed: [] };
  const isStale = (otherRunId: string): boolean => {
    const started = runStartTime(otherRunId);
    return started !== null && now - started >= STALE_RUN_AGE_MS;
  };

  const databases = await listNames(
    baseUrl,
    "SELECT datname AS name FROM pg_database WHERE datname LIKE 'snapotter\\_test\\_%'",
  );
  for (const name of databases) {
    const other = forkDatabaseRunId(name);
    if (other === null || other === runId) continue;
    if (runStartTime(other) === null) {
      result.skipped.push(name);
      continue;
    }
    if (!isStale(other)) continue;
    try {
      await dropForkDatabase(baseUrl, name);
      result.databases.push(name);
    } catch {
      result.failed.push(name);
    }
  }

  const roles = await listNames(
    baseUrl,
    `SELECT rolname AS name FROM pg_roles WHERE starts_with(rolname, '${runtimeRole}_')`,
  );
  for (const name of roles) {
    const other = forkRoleRunId(name, runtimeRole);
    if (other === null) {
      // Pre-#1315 roles are `<runtimeRole>_<pid>`, with no run id to age.
      // Named for the operator instead of dropped on a pid guess.
      if (new RegExp(`^${runtimeRole}_\\d+$`).test(name)) result.skipped.push(name);
      continue;
    }
    if (other === runId) continue;
    if (runStartTime(other) === null) {
      result.skipped.push(name);
      continue;
    }
    if (!isStale(other)) continue;
    try {
      await dropRole(baseUrl, name);
      result.roles.push(name);
    } catch {
      result.failed.push(name);
    }
  }
  return result;
}
