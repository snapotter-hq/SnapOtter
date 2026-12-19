import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "../../..");
const bootstrap = readFileSync(path.join(root, "docker/embedded/postgres-bootstrap.sh"), "utf8");
const runScript = readFileSync(path.join(root, "docker/s6/s6-rc.d/postgres/run"), "utf8");

describe("embedded Postgres memory defaults (#2707)", () => {
  it("writes right-sized shared_buffers, max_connections, and wal_buffers into postgresql.conf", () => {
    expect(bootstrap).toMatch(/shared_buffers = '\$\{EMBEDDED_PG_SHARED_BUFFERS:-32MB\}'/);
    expect(bootstrap).toMatch(/max_connections = \$\{EMBEDDED_PG_MAX_CONNECTIONS:-25\}/);
    expect(bootstrap).toMatch(/wal_buffers = '\$\{EMBEDDED_PG_WAL_BUFFERS:-1MB\}'/);
  });

  it("passes the same defaults and env overrides to postgres on every start", () => {
    expect(runScript).toMatch(/-c "shared_buffers=\$\{EMBEDDED_PG_SHARED_BUFFERS:-32MB\}"/);
    expect(runScript).toMatch(/-c "max_connections=\$\{EMBEDDED_PG_MAX_CONNECTIONS:-25\}"/);
    expect(runScript).toMatch(/-c "wal_buffers=\$\{EMBEDDED_PG_WAL_BUFFERS:-1MB\}"/);
  });
});
