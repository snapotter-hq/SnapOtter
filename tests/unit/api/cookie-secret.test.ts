import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const store = vi.hoisted(() => ({
  rows: new Map<string, string>(),
  raceWinner: undefined as { key: string; value: string } | undefined,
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

import { ensureCookieSecret } from "../../../apps/api/src/lib/cookie-secret.js";

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

beforeEach(() => {
  store.rows.clear();
  store.raceWinner = undefined;
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("ensureCookieSecret", () => {
  it("returns the stored secret so every replica signs with the same key", async () => {
    store.rows.set("cookie_secret", "stored-secret");

    expect(await ensureCookieSecret()).toBe("stored-secret");
  });

  it("generates and stores a fresh secret on first boot", async () => {
    const secret = await ensureCookieSecret();

    expect(secret).toMatch(/^[0-9a-f-]{72}$/);
    expect(secret.slice(0, 36)).toMatch(UUID_V4);
    expect(secret.slice(36)).toMatch(UUID_V4);
    expect(store.rows.get("cookie_secret")).toBe(secret);
  });

  it("adopts the secret a concurrent replica stored first (#4500)", async () => {
    store.raceWinner = { key: "cookie_secret", value: "winner-secret" };

    expect(await ensureCookieSecret()).toBe("winner-secret");
    expect(store.rows.get("cookie_secret")).toBe("winner-secret");
  });
});
