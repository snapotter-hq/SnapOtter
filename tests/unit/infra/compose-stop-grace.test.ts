import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { load } from "js-yaml";
import { describe, expect, it } from "vitest";

/**
 * On SIGTERM the app lets running jobs finish for SHUTDOWN_TIMEOUT_MS. Without
 * a stop_grace_period Docker sends SIGKILL after 10 s, so an update or restart
 * killed those jobs, and they run with attempts: 1, so nothing retried them.
 */
const root = resolve(import.meta.dirname, "../../..");
const read = (path: string) => readFileSync(resolve(root, path), "utf8");

const shutdownMs = Number(
  /const SHUTDOWN_TIMEOUT_MS = (\d+);/.exec(read("apps/api/src/index.ts"))?.[1],
);

describe("Compose gives the app time to shut down", () => {
  it("reads the app's shutdown budget", () => {
    expect(shutdownMs).toBeGreaterThan(0);
  });

  for (const file of ["docker/docker-compose.yml", "docker/docker-compose-gpu.yml"]) {
    it(`${file} waits longer than the app's own shutdown timeout`, () => {
      const { services } = load(read(file)) as {
        services: Record<string, { stop_grace_period?: string }>;
      };
      const seconds = /^(\d+)s$/.exec(services.SnapOtter?.stop_grace_period ?? "")?.[1];
      expect(Number(seconds) * 1000).toBeGreaterThan(shutdownMs);
    });
  }
});
