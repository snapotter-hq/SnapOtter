import { describe, expect, it } from "vitest";
import {
  forkDatabaseName,
  forkDatabaseOwner,
  forkDatabaseRunId,
  forkRoleName,
  forkRoleOwner,
  forkRoleRunId,
  newRunId,
  runStartTime,
  STALE_RUN_AGE_MS,
} from "../setup/fork-db.js";

/**
 * #1369. A run killed before teardown leaves its per-file databases and roles
 * on a TEST_DATABASE_URL server for good, because no later run shares its id
 * and so none of their sweeps can see them. A later run can only age those
 * objects if the run id carries the time the run started, so these pin the new
 * id shape and that every parser reads both shapes.
 */

// A pre-#1369 id: eight random hex characters with no timestamp.
const OLD_ID = "abcd1234";
const NEW_ID = "68e0a1b2_deadbeef";
const RUNTIME_ROLE = "snapotter_app_test";

describe("timestamped run ids (#1369)", () => {
  it("embeds the run's start time in unix seconds, in hex", () => {
    const started = Date.UTC(2026, 11, 9, 12, 0, 0);
    const id = newRunId(started);
    expect(id).toMatch(/^[0-9a-f]+_[0-9a-f]{8}$/);
    expect(runStartTime(id)).toBe(started);
  });

  it("gives two runs in the same second different ids", () => {
    const now = Date.UTC(2026, 11, 9, 12, 0, 0);
    expect(newRunId(now)).not.toBe(newRunId(now));
  });

  it("has no start time for an id minted before #1369", () => {
    expect(runStartTime(OLD_ID)).toBeNull();
  });

  it("has no start time for anything that isn't a timestamped id", () => {
    expect(runStartTime("not-a-run-id")).toBeNull();
    expect(runStartTime("_deadbeef")).toBeNull();
    expect(runStartTime("68e0a1b2_")).toBeNull();
  });

  it("rejects a timestamp no clock could have produced", () => {
    // 0x1 is 1970; reading that as a start time would make a live run look
    // centuries old.
    expect(runStartTime("1_abcd1234")).toBeNull();
  });

  it("keeps the stale cutoff well past a full run but under a day", () => {
    expect(STALE_RUN_AGE_MS).toBeGreaterThanOrEqual(60 * 60 * 1000);
    expect(STALE_RUN_AGE_MS).toBeLessThan(24 * 60 * 60 * 1000);
  });
});

describe("per-file names parse for both run id shapes (#1369)", () => {
  it("reads the run id out of a database name", () => {
    expect(forkDatabaseRunId(forkDatabaseName(NEW_ID, 42))).toBe(NEW_ID);
    expect(forkDatabaseRunId(forkDatabaseName(OLD_ID, 42))).toBe(OLD_ID);
    expect(forkDatabaseRunId(`snapotter_test_mig_42_abcd`)).toBeNull();
    expect(forkDatabaseRunId("snapotter_test_abc12345")).toBeNull();
  });

  it("still finds the owner of an old-shaped database", () => {
    expect(forkDatabaseOwner(forkDatabaseName(OLD_ID, 42), OLD_ID)).toBe(42);
    expect(forkDatabaseOwner(forkDatabaseName(NEW_ID, 42), NEW_ID)).toBe(42);
    expect(forkDatabaseOwner(forkDatabaseName(NEW_ID, 42), OLD_ID)).toBeNull();
  });

  it("reads the run id out of a role name", () => {
    expect(forkRoleRunId(forkRoleName(RUNTIME_ROLE, NEW_ID, 42), RUNTIME_ROLE)).toBe(NEW_ID);
    expect(forkRoleRunId(forkRoleName(RUNTIME_ROLE, OLD_ID, 42), RUNTIME_ROLE)).toBe(OLD_ID);
    // Pre-#1315 roles carried only a pid, and the runtime role itself is not
    // a per-file role.
    expect(forkRoleRunId(`${RUNTIME_ROLE}_1234`, RUNTIME_ROLE)).toBeNull();
    expect(forkRoleRunId(RUNTIME_ROLE, RUNTIME_ROLE)).toBeNull();
  });

  it("still finds the owner of a role for either shape", () => {
    expect(forkRoleOwner(forkRoleName(RUNTIME_ROLE, OLD_ID, 42), RUNTIME_ROLE, OLD_ID)).toBe(42);
    expect(forkRoleOwner(forkRoleName(RUNTIME_ROLE, NEW_ID, 42), RUNTIME_ROLE, NEW_ID)).toBe(42);
    expect(forkRoleOwner(forkRoleName(RUNTIME_ROLE, NEW_ID, 42), RUNTIME_ROLE, OLD_ID)).toBeNull();
  });
});
