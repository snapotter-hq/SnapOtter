import { createRequire } from "node:module";
import os from "node:os";
import { join } from "node:path";
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { RedisContainer, type StartedRedisContainer } from "@testcontainers/redis";
import { dropRunLeftovers, dropStaleRunLeftovers, newRunId } from "./setup/fork-db.js";
import { removeOrphanedForkDirs } from "./setup/fork-dir.js";

// pg and drizzle-orm live in the api workspace's node_modules. Global-setup
// files run outside Vite's transform pipeline, so vitest resolve.alias does
// not apply. Use createRequire pointed at the api workspace instead.
const apiRequire = createRequire(join(process.cwd(), "apps/api/package.json"));
const pg = apiRequire("pg") as typeof import("pg");
const { drizzle } = apiRequire(
  "drizzle-orm/node-postgres",
) as typeof import("drizzle-orm/node-postgres");
const { migrate } = apiRequire(
  "drizzle-orm/node-postgres/migrator",
) as typeof import("drizzle-orm/node-postgres/migrator");

let container: StartedPostgreSqlContainer | undefined;
let redisContainer: StartedRedisContainer | undefined;

// The least-privilege role every fork serves requests as, so the integration
// suite exercises the same grants a split deployment runs on. Roles are
// cluster-wide while databases are per-fork, so it is created once here and the
// grants go on the template, which CREATE DATABASE ... TEMPLATE then clones.
//
// Both are compile-time literals, never operator or test input, so interpolating
// them into DDL below cannot be an injection vector. Everything in the shipping
// path quotes identifiers server-side with format(%I) instead; see
// apps/api/src/db/bootstrap-roles.ts.
const TEST_RUNTIME_ROLE = "snapotter_app_test";
const TEST_RUNTIME_PASSWORD = "snapotter_app_test_pw";

/** `names`, capped, so one warning can't print hundreds of leftovers. */
function named(names: string[]): string {
  const shown = names.slice(0, 10).join(", ");
  return names.length > 10 ? `${shown}, and ${names.length - 10} more` : shown;
}

export async function setup(): Promise<void> {
  // Workers killed before their exit handler ran leave their workspace behind
  // (#1004); clear those from earlier runs before this one adds its own.
  const swept = removeOrphanedForkDirs(os.tmpdir());
  if (swept.length > 0) {
    console.log(`[fork-dir] removed ${swept.length} orphaned test workspaces`);
  }
  // Base server: testcontainer by default, or an existing server via
  // TEST_DATABASE_URL (must allow CREATE DATABASE, e.g. postgres://...:5432/postgres).
  let baseUrl: string;
  if (process.env.TEST_DATABASE_URL) {
    baseUrl = process.env.TEST_DATABASE_URL;
  } else {
    // Data on tmpfs, not the anonymous volume the image declares: a run that
    // dies before teardown otherwise leaves that volume behind, unlabelled, on
    // a Docker VM other stacks share (#1277). per-fork-env.ts drops the
    // databases of finished files as new ones start, which keeps this small.
    // The cap turns a regression in that cleanup into a loud "no space left"
    // inside Postgres instead of memory pressure on the rest of the VM.
    container = await new PostgreSqlContainer("postgres:17-alpine")
      .withTmpFs({ "/var/lib/postgresql/data": "rw,size=2g" })
      .start();
    baseUrl = container.getConnectionUri();
    process.env.TEST_PG_CONTAINER_ID = container.getId();
  }
  // Scopes per-file database names to this run, so per-fork-env.ts only ever
  // sweeps its own run's leftovers (tests/setup/fork-db.ts). It carries the
  // run's start time too, so a later run can age what a killed run left (#1369).
  const runId = newRunId();
  process.env.TEST_RUN_ID = runId;
  process.env.TEST_PG_BASE_URL = baseUrl; // forks inherit this
  // Setup files load outside Vite's transform pipeline (the reason for
  // createRequire above), so per-fork-env.ts reads these from env rather than
  // importing them.
  process.env.TEST_RUNTIME_ROLE = TEST_RUNTIME_ROLE;
  process.env.TEST_RUNTIME_PASSWORD = TEST_RUNTIME_PASSWORD;

  // A run killed before teardown never reaches its own sweeps, and no later
  // run shares its id, so on a server that outlives runs its per-file
  // databases and roles stayed there forever (#1369). Drop another run's once
  // its id says it started longer ago than any live run can be; this run has
  // no per-file objects yet, so nothing of its own can match. Skipped on our
  // own testcontainer, which takes everything with it.
  if (!container) {
    try {
      const stale = await dropStaleRunLeftovers(baseUrl, TEST_RUNTIME_ROLE, runId);
      if (stale.databases.length + stale.roles.length > 0) {
        console.log(
          `[global-setup] dropped ${stale.databases.length} stale test database(s) and ${stale.roles.length} login role(s) from earlier runs`,
        );
      }
      if (stale.skipped.length > 0) {
        console.warn(
          `[global-setup] left ${stale.skipped.length} per-file test object(s) whose run id has no start time, so their age can't be checked: ${named(stale.skipped)}`,
        );
      }
      if (stale.failed.length > 0) {
        console.warn(
          `[global-setup] could not drop these stale test databases and roles; remove them by hand: ${named(stale.failed)}`,
        );
      }
    } catch (err) {
      console.warn(
        "[global-setup] could not clear stale test databases and roles from earlier runs",
        err,
      );
    }
  }

  // Build the migrated template database once; forks clone it.
  const admin = new pg.Client({ connectionString: baseUrl });
  await admin.connect();
  // CREATE ROLE has no IF NOT EXISTS, and TEST_DATABASE_URL can point at a
  // long-lived server where an earlier run already created it.
  const { rows: existing } = await admin.query("SELECT 1 FROM pg_roles WHERE rolname = $1", [
    TEST_RUNTIME_ROLE,
  ]);
  if (existing.length === 0) {
    await admin.query(
      `CREATE ROLE ${TEST_RUNTIME_ROLE} LOGIN PASSWORD '${TEST_RUNTIME_PASSWORD}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`,
    );
  }
  await admin.query("DROP DATABASE IF EXISTS snapotter_template");
  await admin.query("CREATE DATABASE snapotter_template");
  await admin.end();

  const templateUrl = new URL(baseUrl);
  templateUrl.pathname = "/snapotter_template";
  const pool = new pg.Pool({ connectionString: templateUrl.toString(), max: 1 });
  try {
    await migrate(drizzle(pool), { migrationsFolder: join(process.cwd(), "apps/api/drizzle") });
    // Grants live inside the database, so cloning the template carries them into
    // every fork. Mirrors grantRuntimePrivileges/grantOnExistingObjects in
    // apps/api/src/db/bootstrap-roles.ts: DML on app tables, their sequences,
    // and nothing on the drizzle migration schema.
    await pool.query(`GRANT USAGE ON SCHEMA public TO ${TEST_RUNTIME_ROLE}`);
    await pool.query(
      `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${TEST_RUNTIME_ROLE}`,
    );
    await pool.query(
      `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO ${TEST_RUNTIME_ROLE}`,
    );
    await pool.query(
      `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${TEST_RUNTIME_ROLE}`,
    );
    await pool.query(
      `GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${TEST_RUNTIME_ROLE}`,
    );
  } finally {
    await pool.end();
  }

  // Redis server: testcontainer by default, or an existing server via
  // TEST_REDIS_URL (e.g. inside Docker where testcontainers cannot spawn).
  if (process.env.TEST_REDIS_URL) {
    process.env.TEST_REDIS_BASE_URL = process.env.TEST_REDIS_URL;
  } else {
    redisContainer = await new RedisContainer("redis:8-alpine").start();
    process.env.TEST_REDIS_BASE_URL = redisContainer.getConnectionUrl();
  }
}

export async function teardown(): Promise<void> {
  // Every fork has exited by now, so whatever per-file databases and roles the
  // run's own sweeps didn't get to can go. Only on a TEST_DATABASE_URL server,
  // where they'd otherwise pile up run after run (#1315); our own testcontainer
  // is about to be thrown away with everything in it.
  const baseUrl = process.env.TEST_PG_BASE_URL;
  const runId = process.env.TEST_RUN_ID;
  if (!container && baseUrl && runId) {
    try {
      const { failed } = await dropRunLeftovers(baseUrl, TEST_RUNTIME_ROLE, runId);
      if (failed.length > 0) {
        console.warn(
          `[global-setup] could not drop these test databases and roles; remove them by hand: ${failed.join(", ")}`,
        );
      }
    } catch (err) {
      console.warn("[global-setup] could not clear this run's test databases and roles", err);
    }
  }
  await redisContainer?.stop();
  await container?.stop();
}
