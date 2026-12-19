import { execFileSync, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute } from "node:path";
import pg from "pg";
import { describe, expect, it } from "vitest";
import { env } from "../../../apps/api/src/config.js";
import {
  dropForkDatabase,
  dropOrphanedForkDatabases,
  dropOrphanedForkRoles,
  dropRunLeftovers,
  dropStaleRunLeftovers,
  forkDatabaseName,
  forkDatabaseOwner,
  forkRoleName,
  forkRoleOwner,
  newRunId,
  runStartTime,
  STALE_RUN_AGE_MS,
} from "../../setup/fork-db.js";
import { forkDirOwner } from "../../setup/fork-dir.js";

/**
 * #1277. The test Postgres used to keep its data in the anonymous volume the
 * postgres image declares, and every test file cloned a database into it that
 * nothing dropped, so a full run grew it to about 6 GB. A run that crashed
 * before teardown left that volume behind with nothing on it to say whose it
 * was, on a Docker VM shared with other stacks.
 *
 * Now the data lives on tmpfs (nothing on disk to leak), and each file drops
 * the databases of this run's files whose process has exited before cloning
 * its own (so tmpfs stays small).
 */

const baseUrl = process.env.TEST_PG_BASE_URL as string;
const runId = process.env.TEST_RUN_ID as string;
const runtimeRole = process.env.TEST_RUNTIME_ROLE as string;
const ownDb = new URL(process.env.TEST_PRIVILEGED_DATABASE_URL as string).pathname.slice(1);

/** A pid that just exited, so nothing can own a database or role named after it. */
function deadPid(): number {
  const child = spawnSync(process.execPath, ["-e", "process.stdout.write(String(process.pid))"]);
  const pid = Number(child.stdout.toString());
  if (child.status !== 0 || !Number.isInteger(pid)) {
    throw new Error(`could not get a dead pid: ${child.error ?? child.stderr.toString()}`);
  }
  return pid;
}

/** A run id no other run shares, so tests on one shared server can't collide. */
const otherRunId = () => crypto.randomBytes(4).toString("hex");

// TEST_DATABASE_URL points the suite at a server someone else runs; there is
// no testcontainer of ours to inspect then. Otherwise global-setup recorded it.
describe.runIf(!process.env.TEST_DATABASE_URL)("test Postgres container (#1277)", () => {
  it("keeps its data dir on a capped tmpfs, with no volume to leak", () => {
    const id = process.env.TEST_PG_CONTAINER_ID as string;
    expect(id, "tests/global-setup.ts sets TEST_PG_CONTAINER_ID").toBeTruthy();
    // Fails rather than skips without the docker CLI: the container exists
    // either way, and a skipped check is a silent one.
    const inspect = JSON.parse(execFileSync("docker", ["inspect", id]).toString())[0];
    expect(inspect.HostConfig.Tmpfs?.["/var/lib/postgresql/data"]).toMatch(/size=/);
    const volumes = (inspect.Mounts as Array<{ Type: string }>).filter((m) => m.Type === "volume");
    expect(volumes).toEqual([]);
  });
});

describe("per-file database cleanup (#1277)", () => {
  async function adminQuery<T extends pg.QueryResultRow>(sql: string, params: unknown[] = []) {
    const admin = new pg.Client({ connectionString: baseUrl });
    await admin.connect();
    try {
      return (await admin.query<T>(sql, params)).rows;
    } finally {
      await admin.end();
    }
  }

  const exists = async (name: string) =>
    (await adminQuery("SELECT 1 FROM pg_database WHERE datname = $1", [name])).length > 0;

  it("ran the sweep in this file's own setup", () => {
    // tests/setup/per-fork-env.ts sets this right after sweeping. Without the
    // call, nothing drops per-file databases and a run fills its tmpfs.
    expect(process.env.TEST_FORK_SWEEP_RAN).toBe("1");
  });

  it("names this file's database in the format the sweep reads back", () => {
    // If per-fork-env's names drift from what forkDatabaseOwner parses, the
    // sweep silently matches nothing.
    expect(forkDatabaseOwner(ownDb, runId)).toBe(process.pid);
  });

  it("drops the database even while a connection to it is still open", async () => {
    const name = `snapotter_hygiene_${crypto.randomUUID().slice(0, 8)}`;
    await adminQuery(`CREATE DATABASE ${name}`);
    // The owner of an orphan may have died a moment ago, with the server still
    // tearing its session down. A plain DROP DATABASE refuses then.
    const leaked = new pg.Client({
      connectionString: Object.assign(new URL(baseUrl), { pathname: `/${name}` }).toString(),
    });
    const terminated = new Promise<Error>((resolve) => leaked.on("error", resolve));
    await leaked.connect();

    await dropForkDatabase(baseUrl, name);

    expect(await exists(name)).toBe(false);
    expect((await terminated).message).toMatch(/terminat/i);
  });

  it("drops this run's databases whose test process has exited and keeps live ones", async () => {
    const orphan = forkDatabaseName(runId, deadPid());
    const live = forkDatabaseName(runId, process.pid);
    await adminQuery(`CREATE DATABASE ${orphan}`);
    await adminQuery(`CREATE DATABASE ${live}`);
    try {
      const dropped = await dropOrphanedForkDatabases(baseUrl, runId);
      expect(dropped).not.toContain(live);
      // Asserted as end state: another fork starting a file sweeps too, and
      // may be the one that drops it.
      expect(await exists(orphan)).toBe(false);
      expect(await exists(live)).toBe(true);
      expect(await exists(ownDb)).toBe(true);
    } finally {
      await dropForkDatabase(baseUrl, live);
    }
  });

  it("leaves another run's databases alone, even with a dead owner", async () => {
    // Another run's pids may belong to another pid namespace, where "not
    // running here" says nothing about whether they're alive.
    const otherRun = forkDatabaseName(otherRunId(), deadPid());
    await adminQuery(`CREATE DATABASE ${otherRun}`);
    try {
      expect(forkDatabaseOwner(otherRun, runId)).toBeNull();
      await dropOrphanedForkDatabases(baseUrl, runId);
      expect(await exists(otherRun)).toBe(true);
    } finally {
      await dropForkDatabase(baseUrl, otherRun);
    }
  });

  it("leaves databases outside the per-file naming alone", async () => {
    // Passes the LIKE prefilter but not the per-file pattern: the shape
    // users-identity-index-migration.test.ts uses for its scratch database.
    const scratch = `snapotter_test_mig_${deadPid()}_${crypto.randomUUID().slice(0, 8)}`;
    await adminQuery(`CREATE DATABASE ${scratch}`);
    try {
      expect(forkDatabaseOwner(scratch, runId)).toBeNull();
      await dropOrphanedForkDatabases(baseUrl, runId);
      expect(await exists(scratch)).toBe(true);
      expect(await exists("snapotter_template")).toBe(true);
    } finally {
      await dropForkDatabase(baseUrl, scratch);
    }
  });

  it("is a no-op for a database that is already gone", async () => {
    const name = `snapotter_hygiene_${crypto.randomUUID().slice(0, 8)}`;
    await expect(dropForkDatabase(baseUrl, name)).resolves.toBeUndefined();
  });
});

/**
 * #1315. Each test file also logs in as its own role, and nothing dropped
 * those either: harmless on the throwaway testcontainer, but on a long-lived
 * TEST_DATABASE_URL server every run left one role per file behind, plus its
 * last files' databases, which only a later sweep of the same run would clear.
 */
describe("per-file login role cleanup (#1315)", () => {
  async function adminQuery<T extends pg.QueryResultRow>(sql: string, params: unknown[] = []) {
    const admin = new pg.Client({ connectionString: baseUrl });
    await admin.connect();
    try {
      return (await admin.query<T>(sql, params)).rows;
    } finally {
      await admin.end();
    }
  }

  const roleExists = async (name: string) =>
    (await adminQuery("SELECT 1 FROM pg_roles WHERE rolname = $1", [name])).length > 0;
  const dbExists = async (name: string) =>
    (await adminQuery("SELECT 1 FROM pg_database WHERE datname = $1", [name])).length > 0;

  it("ran the role sweep in this file's own setup", () => {
    expect(process.env.TEST_FORK_ROLE_SWEEP_RAN).toBe("1");
  });

  it("logs this file in as a role named in the format the sweep reads back", async () => {
    const ownRole = decodeURIComponent(new URL(process.env.DATABASE_URL as string).username);
    expect(forkRoleOwner(ownRole, runtimeRole, runId)).toBe(process.pid);
    expect(await roleExists(ownRole)).toBe(true);
  });

  it("gives two roles for the same pid different names", () => {
    // A reused pid must never find an old role and skip CREATE ROLE while a
    // sweeper is about to drop that old role out from under it.
    expect(forkRoleName(runtimeRole, runId, 4242)).not.toBe(forkRoleName(runtimeRole, runId, 4242));
  });

  it("drops this run's roles whose test process has exited and keeps live ones", async () => {
    const orphan = forkRoleName(runtimeRole, runId, deadPid());
    const live = forkRoleName(runtimeRole, runId, process.pid);
    await adminQuery(`CREATE ROLE ${orphan} LOGIN IN ROLE ${runtimeRole}`);
    await adminQuery(`CREATE ROLE ${live} LOGIN IN ROLE ${runtimeRole}`);
    try {
      const dropped = await dropOrphanedForkRoles(baseUrl, runtimeRole, runId);
      expect(dropped).not.toContain(live);
      // End state: another fork's sweep may be the one that drops it.
      expect(await roleExists(orphan)).toBe(false);
      expect(await roleExists(live)).toBe(true);
      expect(await roleExists(runtimeRole)).toBe(true);
    } finally {
      await adminQuery(`DROP ROLE IF EXISTS ${live}`);
    }
  });

  it("leaves another run's roles alone, even with a dead owner", async () => {
    const other = forkRoleName(runtimeRole, otherRunId(), deadPid());
    await adminQuery(`CREATE ROLE ${other} LOGIN IN ROLE ${runtimeRole}`);
    try {
      expect(forkRoleOwner(other, runtimeRole, runId)).toBeNull();
      await dropOrphanedForkRoles(baseUrl, runtimeRole, runId);
      expect(await roleExists(other)).toBe(true);
    } finally {
      await adminQuery(`DROP ROLE IF EXISTS ${other}`);
    }
  });

  it("clears a finished run's databases and roles at the end of the run", async () => {
    // Stands in for global teardown: a separate run with a dead file's
    // database and role still present, and one whose pid is alive (a reused
    // pid, say). Teardown drops both, since every fork of the run is gone.
    const finishedRun = otherRunId();
    const pid = deadPid();
    const db = forkDatabaseName(finishedRun, pid);
    const role = forkRoleName(runtimeRole, finishedRun, pid);
    const liveDb = forkDatabaseName(finishedRun, process.pid);
    const liveRole = forkRoleName(runtimeRole, finishedRun, process.pid);
    const otherRunDb = forkDatabaseName(otherRunId(), pid);
    await adminQuery(`CREATE DATABASE ${db}`);
    await adminQuery(`CREATE DATABASE ${liveDb}`);
    await adminQuery(`CREATE DATABASE ${otherRunDb}`);
    await adminQuery(`CREATE ROLE ${role} LOGIN IN ROLE ${runtimeRole}`);
    await adminQuery(`CREATE ROLE ${liveRole} LOGIN IN ROLE ${runtimeRole}`);
    try {
      const cleared = await dropRunLeftovers(baseUrl, runtimeRole, finishedRun);
      expect(cleared.databases.sort()).toEqual([db, liveDb].sort());
      expect(cleared.roles.sort()).toEqual([role, liveRole].sort());
      expect(cleared.failed).toEqual([]);
      for (const name of [db, liveDb]) expect(await dbExists(name)).toBe(false);
      for (const name of [role, liveRole]) expect(await roleExists(name)).toBe(false);
      expect(await dbExists(otherRunDb)).toBe(true);
    } finally {
      for (const name of [otherRunDb, db, liveDb]) await dropForkDatabase(baseUrl, name);
      for (const name of [role, liveRole]) await adminQuery(`DROP ROLE IF EXISTS ${name}`);
    }
  });
});

/**
 * #1369. A run killed before teardown never reaches its own sweeps, and no
 * later run shares its id, so its last files' databases and roles stayed on a
 * TEST_DATABASE_URL server forever. Startup now drops another run's per-file
 * objects once the start time in its run id says it is older than any live run
 * can be. Pids are deliberately not consulted: another run's pids may live in
 * another pid namespace.
 */
describe("stale run cleanup (#1369)", () => {
  const ownRole = decodeURIComponent(new URL(process.env.DATABASE_URL as string).username);

  async function adminQuery<T extends pg.QueryResultRow>(sql: string, params: unknown[] = []) {
    const admin = new pg.Client({ connectionString: baseUrl });
    await admin.connect();
    try {
      return (await admin.query<T>(sql, params)).rows;
    } finally {
      await admin.end();
    }
  }

  const roleExists = async (name: string) =>
    (await adminQuery("SELECT 1 FROM pg_roles WHERE rolname = $1", [name])).length > 0;
  const dbExists = async (name: string) =>
    (await adminQuery("SELECT 1 FROM pg_database WHERE datname = $1", [name])).length > 0;

  /** A run that started long enough ago that no live run could be it. */
  const staleRunId = () => newRunId(Date.now() - STALE_RUN_AGE_MS - 60_000);

  async function createRunObjects(run: string, pid: number) {
    const db = forkDatabaseName(run, pid);
    const role = forkRoleName(runtimeRole, run, pid);
    await adminQuery(`CREATE DATABASE ${db}`);
    await adminQuery(`CREATE ROLE ${role} LOGIN IN ROLE ${runtimeRole}`);
    return { db, role };
  }

  async function dropRunObjects(objects: Array<{ db: string; role: string }>) {
    for (const { db } of objects) await dropForkDatabase(baseUrl, db);
    for (const { role } of objects) await adminQuery(`DROP ROLE IF EXISTS ${role}`);
  }

  it("gives this run's id a start time", () => {
    // Without it a later run can never tell this run's leftovers from a live
    // run's, which is the whole gap #1369 is about.
    expect(runStartTime(runId)).not.toBeNull();
  });

  it("drops an old run's databases and roles and keeps a young run's", async () => {
    const stale = await createRunObjects(staleRunId(), deadPid());
    const young = await createRunObjects(newRunId(), deadPid());
    try {
      const swept = await dropStaleRunLeftovers(baseUrl, runtimeRole, runId);
      expect(swept.failed).toEqual([]);
      expect(swept.databases).toContain(stale.db);
      expect(swept.roles).toContain(stale.role);
      expect(await dbExists(stale.db)).toBe(false);
      expect(await roleExists(stale.role)).toBe(false);
      expect(await dbExists(young.db)).toBe(true);
      expect(await roleExists(young.role)).toBe(true);
      // The reaper must never touch the run that is asking.
      expect(await dbExists(ownDb)).toBe(true);
      expect(await roleExists(ownRole)).toBe(true);
    } finally {
      await dropRunObjects([stale, young]);
    }
  });

  it("ages a run by its id, never by whether its pid is alive", async () => {
    // The other run's pids can belong to another pid namespace, so "not
    // running here" says nothing. The stale run here "owns" this live pid and
    // still goes; the young run's owner just exited and still stays.
    const stale = await createRunObjects(staleRunId(), process.pid);
    const young = await createRunObjects(newRunId(), deadPid());
    try {
      await dropStaleRunLeftovers(baseUrl, runtimeRole, runId);
      expect(await dbExists(stale.db)).toBe(false);
      expect(await roleExists(stale.role)).toBe(false);
      expect(await dbExists(young.db)).toBe(true);
      expect(await roleExists(young.role)).toBe(true);
    } finally {
      await dropRunObjects([stale, young]);
    }
  });

  it("leaves a run id without a start time in place, and reports it", async () => {
    // Ids minted before #1369 carry no timestamp, so their age can't be
    // checked. Dropping on a pid guess is exactly what the per-file sweeps
    // must not do, so these are named instead of guessed at.
    const legacy = await createRunObjects(otherRunId(), deadPid());
    try {
      const swept = await dropStaleRunLeftovers(baseUrl, runtimeRole, runId);
      expect(swept.skipped).toContain(legacy.db);
      expect(swept.skipped).toContain(legacy.role);
      expect(await dbExists(legacy.db)).toBe(true);
      expect(await roleExists(legacy.role)).toBe(true);
    } finally {
      await dropRunObjects([legacy]);
    }
  });

  it("leaves pre-#1315 pid-only roles alone, and reports them", async () => {
    // Before #1315 a file's role was `<runtimeRole>_<pid>`, with no run id.
    // Nothing can age it, so it is named for the operator instead.
    const legacy = `${runtimeRole}_${deadPid()}`;
    await adminQuery(`CREATE ROLE ${legacy} LOGIN IN ROLE ${runtimeRole}`);
    try {
      const swept = await dropStaleRunLeftovers(baseUrl, runtimeRole, runId);
      expect(swept.skipped).toContain(legacy);
      expect(await roleExists(legacy)).toBe(true);
    } finally {
      await adminQuery(`DROP ROLE IF EXISTS ${legacy}`);
    }
  });
});

/**
 * #1471. Library files used to land in one folder for the whole run
 * (FILES_STORAGE_PATH defaulted to ./data/files, relative to the repo), so a
 * test counting or reading blobs raced every other file's uploads and
 * deletes, and a local run left blobs in the checkout. Each file now stores
 * them in its own fork directory, next to its workspace, which is removed
 * when the file's process exits.
 */
describe("per-file library storage (#1471)", () => {
  it("gives this file its own FILES_STORAGE_PATH, next to its workspace", () => {
    const files = process.env.FILES_STORAGE_PATH as string;
    const workspace = process.env.WORKSPACE_PATH as string;
    expect(files, "tests/setup/per-fork-env.ts sets FILES_STORAGE_PATH").toBeTruthy();
    expect(isAbsolute(files)).toBe(true);
    expect(dirname(files)).toBe(dirname(workspace));
    expect(dirname(files).startsWith(tmpdir())).toBe(true);
    // The fork dir this worker owns, so its exit handler and the orphan sweep
    // both remove the files with it.
    expect(forkDirOwner(basename(dirname(files)))).toBe(process.pid);
  });

  it("is the path the app's config reads", () => {
    expect(env.FILES_STORAGE_PATH).toBe(process.env.FILES_STORAGE_PATH);
  });
});
