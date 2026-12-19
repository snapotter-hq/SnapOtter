/**
 * End-to-end proof that a fault logged by an API module reaches the support
 * bundle (#1654).
 *
 * console.* never writes LOG_DIR, and the support bundle zips LOG_DIR and
 * nothing else, so a console line only ever existed in `docker logs`. The
 * per-module suites (jobs/connection.test.ts, features-route.test.ts) mock
 * lib/logger.js and assert the call, which cannot tell a real file write from a
 * mocked one. This file keeps the real logger, points LOG_DIR at a temp dir,
 * drives a Redis connection fault through jobs/connection.ts, then builds the
 * support bundle and reads the record back out of the zip.
 *
 * A regression to console.error in the module exercised here fails this test
 * while the mock-level suites keep passing.
 */
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Readable } from "node:stream";
import AdmZip from "adm-zip";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// ── Hoisted mock state ──────────────────────────────────────────────────

const envMock = vi.hoisted(() => ({ env: {} as Record<string, unknown> }));

// ── Module mocks ────────────────────────────────────────────────────────

vi.mock("../../../apps/api/src/config.js", () => envMock);

// A plain handler registry instead of an EventEmitter, so the connection's
// "error" listener can be fired without a Redis server or a hoisted import.
vi.mock("ioredis", () => ({
  default: class RedisStub {
    private handlers = new Map<string, Array<(...args: unknown[]) => void>>();

    on(event: string, handler: (...args: unknown[]) => void) {
      const list = this.handlers.get(event) ?? [];
      list.push(handler);
      this.handlers.set(event, list);
      return this;
    }

    emitOn(event: string, ...args: unknown[]) {
      for (const handler of this.handlers.get(event) ?? []) handler(...args);
    }
  },
}));

// The bundle queries Postgres for counts and failed jobs; both failures are
// swallowed by buildSupportBundle, which is what this test needs.
vi.mock("../../../apps/api/src/db/index.js", () => {
  const chain = {
    select: () => chain,
    from: () => chain,
    where: () => chain,
    orderBy: () => chain,
    limit: () => Promise.resolve([]),
  };
  return {
    db: {
      execute: () => Promise.reject(new Error("no database in this test")),
      select: () => chain,
    },
    schema: {
      jobs: {
        id: {},
        toolId: {},
        pool: {},
        error: {},
        createdAt: {},
        durationMs: {},
        status: {},
      },
    },
  };
});

// ── Helpers ─────────────────────────────────────────────────────────────

let logDir: string;

function logFile(): string {
  const name = readdirSync(logDir).find((entry) => entry.endsWith(".log"));
  if (!name) throw new Error(`no log file under ${logDir}`);
  return join(logDir, name);
}

async function collect(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  return new Promise((resolve, reject) => {
    stream.on("data", (chunk: Buffer) => chunks.push(Buffer.from(chunk)));
    stream.on("end", () => resolve(Buffer.concat(chunks)));
    stream.on("error", reject);
  });
}

beforeEach(() => {
  logDir = mkdtempSync(join(tmpdir(), "snapotter-bundle-logs-"));
  envMock.env = {
    LOG_DIR: logDir,
    LOG_LEVEL: "info",
    REDIS_URL: "redis://localhost:6379",
    WORKSPACE_PATH: logDir,
    DATABASE_URL: "postgres://user:secret@db:5432/snapotter",
  };
  vi.resetModules();
});

afterEach(() => {
  rmSync(logDir, { recursive: true, force: true });
});

describe("support bundle captures API module logs", () => {
  it("zips a Redis connection fault logged by jobs/connection.ts", async () => {
    const { createRedisConnection } = await import("../../../apps/api/src/jobs/connection.js");
    const connection = createRedisConnection("cancel") as unknown as {
      emitOn(event: string, ...args: unknown[]): void;
    };

    const fault = new Error("connect ECONNREFUSED 127.0.0.1:6379");
    connection.emitOn("error", fault);

    // pino-roll opens the file asynchronously, so wait for the record to land.
    await vi.waitFor(
      () => {
        expect(readFileSync(logFile(), "utf8")).toContain("[redis] connection error");
      },
      { timeout: 10_000, interval: 50 },
    );

    const { buildSupportBundle } = await import("../../../apps/api/src/lib/support-bundle.js");
    const zip = new AdmZip(await collect(buildSupportBundle()));
    const entry = zip
      .getEntries()
      .find(
        (candidate) =>
          candidate.entryName.startsWith("logs/") &&
          candidate.getData().toString("utf8").includes("[redis] connection error"),
      );

    expect(entry, "the Redis fault is missing from the bundled logs").toBeDefined();

    const records = (entry as AdmZip.IZipEntry)
      .getData()
      .toString("utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    const record = records.find((row) => row.msg === "[redis] connection error");

    // The structured fields matter as much as the message: the connection name
    // says which socket kept dropping, and err keeps the stack.
    expect(record).toMatchObject({ connection: "cancel" });
    expect(record?.err).toMatchObject({ message: "connect ECONNREFUSED 127.0.0.1:6379" });
  });
});
