/**
 * #5623: the library reads `GET /api/v1/files`, `GET /api/v1/files/:id`,
 * `GET /api/v1/files/:id/download`, and `GET /api/v1/files/:id/thumbnail`
 * carried their own 300/min route limits, which @fastify/rate-limit applies
 * instead of the global one. Raising RATE_LIMIT_PER_MIN therefore did nothing
 * for them. They now use the global limiter. Thumbnail keeps no separate cap
 * because it serves from a persistent disk cache; only a first request for a
 * file pays for the Sharp resize. Writes (upload, bulk download/delete) keep
 * their limits.
 */
import { Readable } from "node:stream";
import rateLimit from "@fastify/rate-limit";
import Fastify from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";

const FILE = {
  id: "file-1",
  userId: "user-1",
  originalName: "photo.png",
  storedName: "stored.png",
  mimeType: "image/png",
  size: 128,
  width: 10,
  height: 10,
  version: 1,
  parentId: null,
  toolChain: [],
  createdAt: new Date(0),
};

async function buildApp(perMinute: number) {
  vi.resetModules();

  vi.doMock("drizzle-orm", () => ({
    and: (...args: unknown[]) => ({ op: "and", args }),
    desc: (col: unknown) => ({ op: "desc", col }),
    eq: (col: unknown, val: unknown) => ({ op: "eq", col, val }),
    inArray: (col: unknown, vals: unknown) => ({ op: "inArray", col, vals }),
    isNull: (col: unknown) => ({ op: "isNull", col }),
    like: (col: unknown, pattern: string) => ({ op: "like", col, pattern }),
    sql: (strings: TemplateStringsArray) => strings.join("?"),
  }));
  vi.doMock("../../../apps/api/src/db/index.js", () => ({
    db: {
      select: (fields?: unknown) => ({
        from: () => ({
          where: () => {
            if (fields && typeof fields === "object" && "count" in fields) {
              return Promise.resolve([{ count: 1 }]);
            }
            return {
              orderBy: () => ({
                limit: () => ({ offset: () => Promise.resolve([FILE]) }),
              }),
              // Thenable so `await db.select().from().where()` resolves to [FILE].
              // biome-ignore lint/suspicious/noThenProperty: mock query builder
              then: (resolve: (value: unknown) => unknown) => Promise.resolve([FILE]).then(resolve),
            };
          },
        }),
      }),
      execute: async () => ({ rows: [] }),
    },
    schema: {
      userFiles: {
        id: "user_files.id",
        userId: "user_files.user_id",
        originalName: "user_files.original_name",
        storedName: "user_files.stored_name",
        mimeType: "user_files.mime_type",
        parentId: "user_files.parent_id",
        createdAt: "user_files.created_at",
        deletedAt: "user_files.deleted_at",
      },
    },
  }));
  vi.doMock("../../../apps/api/src/lib/file-storage.js", () => ({
    deleteStoredFile: async () => {},
    getCachedThumbnail: async () => Buffer.from("cached-thumbnail"),
    isStorageServiceFault: () => false,
    readStoredFile: async () => Buffer.from("raw"),
    saveFile: async () => "stored.png",
    saveThumbnail: async () => {},
    streamStoredFile: async () => Readable.from([Buffer.from("bytes")]),
  }));
  vi.doMock("../../../apps/api/src/permissions.js", () => ({
    hasEffectivePermission: async () => true,
    requireFileAccess: async () => ({ id: "user-1", username: "alice", role: "admin" }),
    requireLibraryAccess: async () => ({ id: "user-1", username: "alice", role: "admin" }),
  }));

  const [{ userFileRoutes }, { rateLimitMax }] = await Promise.all([
    import("../../../apps/api/src/routes/user-files.js"),
    import("../../../apps/api/src/lib/rate-limit-max.js"),
  ]);

  const app = Fastify({ logger: false });
  await app.register(rateLimit, {
    max: rateLimitMax(perMinute),
    timeWindow: "1 minute",
    allowList: (request) => !request.url.startsWith("/api/"),
  });
  await userFileRoutes(app);
  await app.ready();
  return app;
}

const READS = [
  { label: "file list", url: "/api/v1/files" },
  { label: "file detail", url: "/api/v1/files/file-1" },
  { label: "file download", url: "/api/v1/files/file-1/download" },
  { label: "file thumbnail", url: "/api/v1/files/file-1/thumbnail" },
];

afterEach(() => {
  vi.restoreAllMocks();
});

describe("library reads under RATE_LIMIT_PER_MIN (#5623)", () => {
  it.each(READS)(
    "lets a 320-request burst through on the $label when the operator raises the limit",
    async ({ url }) => {
      const app = await buildApp(100_000);
      try {
        for (let request = 0; request < 320; request++) {
          const res = await app.inject({ method: "GET", url });
          expect(res.statusCode).toBe(200);
        }
      } finally {
        await app.close();
      }
    },
  );

  it.each(READS)("answers an abusive rate on the $label with the global 429", async ({ url }) => {
    const app = await buildApp(5);
    try {
      for (let request = 0; request < 5; request++) {
        const res = await app.inject({ method: "GET", url });
        expect(res.statusCode).toBe(200);
        expect(res.headers["x-ratelimit-limit"]).toBe("5");
      }

      const limited = await app.inject({ method: "GET", url });
      expect(limited.statusCode).toBe(429);
      expect(limited.headers["x-ratelimit-limit"]).toBe("5");
    } finally {
      await app.close();
    }
  });
});
