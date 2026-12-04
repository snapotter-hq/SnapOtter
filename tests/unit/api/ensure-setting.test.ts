import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const store = vi.hoisted(() => ({
  rows: new Map<string, string>(),
  /**
   * Set to simulate the losing replica: by the time its insert lands another
   * replica's row is already there, so the conflict clause must leave it and
   * the caller must read the winner's value back.
   */
  raceWinner: undefined as { key: string; value: string } | undefined,
  /** Make the insert a no-op, leaving nothing stored, to exercise the re-read guard. */
  dropInsert: false,
  insertCalls: 0,
}));

vi.mock("drizzle-orm", () => ({
  eq: (_col: unknown, val: unknown) => ({ op: "eq", val }),
}));

vi.mock("../../../apps/api/src/db/index.js", () => ({
  db: {
    select: () => ({
      from: () => ({
        where: (pred: { val: string }) => {
          const rows = () => {
            const value = store.rows.get(pred.val);
            return value === undefined ? [] : [{ value }];
          };
          return {
            limit: async () => rows(),
          };
        },
      }),
    }),
    insert: () => ({
      values: (row: { key: string; value: string }) => {
        store.insertCalls++;
        return {
          onConflictDoNothing: async () => {
            if (store.dropInsert) return;
            const winner = store.raceWinner;
            if (winner && winner.key === row.key) {
              store.raceWinner = undefined;
              store.rows.set(winner.key, winner.value);
              return;
            }
            store.rows.set(row.key, row.value);
          },
        };
      },
    }),
  },
  schema: { settings: { key: "settings.key", value: "settings.value" } },
}));

import { ensureSetting } from "../../../apps/api/src/lib/settings-helpers.js";

beforeEach(() => {
  store.rows.clear();
  store.raceWinner = undefined;
  store.dropInsert = false;
  store.insertCalls = 0;
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("ensureSetting", () => {
  it("returns the stored value without inserting or generating another", async () => {
    store.rows.set("a-key", "stored");
    const generate = vi.fn(() => "generated");

    expect(await ensureSetting("a-key", generate)).toBe("stored");
    expect(generate).not.toHaveBeenCalled();
    expect(store.insertCalls).toBe(0);
  });

  it("stores and returns the generated value when the key is absent", async () => {
    expect(await ensureSetting("a-key", () => "generated")).toBe("generated");
    expect(store.rows.get("a-key")).toBe("generated");
  });

  it("adopts the value a concurrent writer stored instead of throwing on the duplicate key (#4500)", async () => {
    store.raceWinner = { key: "a-key", value: "winner" };

    expect(await ensureSetting("a-key", () => "loser")).toBe("winner");
    expect(store.rows.get("a-key")).toBe("winner");
  });

  it("throws when the key is still missing after the insert, rather than returning a value it did not store", async () => {
    store.dropInsert = true;

    await expect(ensureSetting("a-key", () => "generated")).rejects.toThrow(
      "a-key is still missing after insert",
    );
  });
});
