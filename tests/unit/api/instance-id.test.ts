import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const store = vi.hoisted(() => ({
  rows: new Map<string, string>(),
  /**
   * Set to simulate the losing replica: by the time its insert lands another
   * replica's row is already there, so the conflict clause must leave it and
   * the caller must read the winner's value back.
   */
  raceWinner: undefined as { key: string; value: string } | undefined,
}));

vi.mock("drizzle-orm", () => ({
  eq: (col: unknown, val: unknown) => ({ op: "eq", col, val }),
}));

vi.mock("../../../apps/api/src/db/index.js", () => ({
  db: {
    select: () => ({
      from: () => ({
        where: () => {
          const rows = () => {
            const value = store.rows.get("instance_id");
            return value === undefined ? [] : [{ key: "instance_id", value }];
          };
          return {
            limit: async () => rows(),
          };
        },
      }),
    }),
    insert: () => ({
      values: (row: { key: string; value: string }) => ({
        onConflictDoNothing: async () => {
          const winner = store.raceWinner;
          if (winner && winner.key === row.key) {
            store.raceWinner = undefined;
            store.rows.set(winner.key, winner.value);
            return;
          }
          store.rows.set(row.key, row.value);
        },
      }),
    }),
  },
  schema: { settings: { key: "settings.key", value: "settings.value" } },
}));

import { ensureInstanceId } from "../../../apps/api/src/lib/instance-id.js";
import { logger } from "../../../apps/api/src/lib/logger.js";

const SEED_ID = "3f2c1a9e-8b7d-4c6e-9a5f-1e2d3c4b5a69";
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

beforeEach(() => {
  store.rows.clear();
  store.raceWinner = undefined;
  vi.spyOn(logger, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("ensureInstanceId", () => {
  it("keeps an existing id, whatever the seed says", async () => {
    store.rows.set("instance_id", "existing-id");
    expect(await ensureInstanceId(SEED_ID)).toBe("existing-id");
    expect(store.rows.get("instance_id")).toBe("existing-id");
  });

  it("warns once that the stored id wins when the seed names a different one", async () => {
    store.rows.set("instance_id", "existing-id");
    await ensureInstanceId(SEED_ID);
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(
      { storedId: "existing-id", seed: SEED_ID },
      "SNAPOTTER_INSTANCE_ID differs from the instance id already stored; keeping the stored id",
    );
  });

  // A provisioned instance passes the same seed on every boot, and most
  // installs pass none, so neither may warn.
  it.each([
    ["matches the stored id", SEED_ID],
    ["is empty", ""],
  ])("stays quiet when the seed %s", async (_case, seed) => {
    store.rows.set("instance_id", SEED_ID);
    expect(await ensureInstanceId(seed)).toBe(SEED_ID);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it("adopts the seed on first boot, so a provisioning tool's records match the instance's events", async () => {
    expect(await ensureInstanceId(SEED_ID)).toBe(SEED_ID);
    expect(store.rows.get("instance_id")).toBe(SEED_ID);
  });

  it("creates a random v4 id when no seed is given", async () => {
    const id = await ensureInstanceId("");
    expect(id).toMatch(UUID_V4);
    expect(store.rows.get("instance_id")).toBe(id);
  });

  it("adopts the id a concurrent replica stored instead of crashing on the duplicate key (#4500)", async () => {
    store.raceWinner = { key: "instance_id", value: "winner-id" };

    expect(await ensureInstanceId("")).toBe("winner-id");
    expect(store.rows.get("instance_id")).toBe("winner-id");
  });

  it("keeps the winner's id and warns when a concurrent replica won with a different id (#4500)", async () => {
    store.raceWinner = { key: "instance_id", value: "winner-id" };

    expect(await ensureInstanceId(SEED_ID)).toBe("winner-id");
    expect(logger.warn).toHaveBeenCalledWith(
      { storedId: "winner-id", seed: SEED_ID },
      "SNAPOTTER_INSTANCE_ID differs from the instance id already stored; keeping the stored id",
    );
  });
});
