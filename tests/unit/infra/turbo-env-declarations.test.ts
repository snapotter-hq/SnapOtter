// @vitest-environment node
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The media engine reads these at call time. `SNAPOTTER_HW_ACCEL` picks the
 * encoder family (packages/media-engine/src/encoders.ts), and the two font
 * vars change which font burns into a subtitle or watermark
 * (packages/media-engine/src/fonts.ts).
 *
 * Biome's noUndeclaredEnvVars catches undeclared reads at the repo root but
 * never fires for files under apps/ or packages/, so these package reads went
 * unreported until #1094. This test is the guard for the media engine.
 */
const MEDIA_ENGINE_ENV = ["SNAPOTTER_FONT_FAMILY", "SNAPOTTER_FONT_FILE", "SNAPOTTER_HW_ACCEL"];

/**
 * `SNAPOTTER_DESKTOP` is a deploy marker read at call time by
 * `apps/api/src/lib/deploy-mode.ts`. It changes which deploy mode the API
 * reports, but it is read at runtime rather than during a build, so
 * pass-through is the right bucket: a task needs it in its environment, and
 * changing it should not invalidate a cache entry.
 */
const RUNTIME_ENV = ["SNAPOTTER_DESKTOP"];

/**
 * These feed `scripts/bake-analytics.mjs`, which writes
 * `packages/shared/src/analytics/baked.ts` before the image build. The
 * generated file is a normal hashed build input, so a changed credential
 * reaches the cache key through the file content rather than the environment.
 * Pass-through keeps them available without making every task's cache depend
 * on a rotating secret.
 */
const ANALYTICS_BUILD_ENV = [
  "SNAPOTTER_POSTHOG_KEY",
  "SNAPOTTER_POSTHOG_PROJECT_ID",
  "SNAPOTTER_SENTRY_DSN",
  "SNAPOTTER_SENTRY_DSN_WEB",
];

/**
 * `apps/web/vite.config.ts` reads this to turn on hidden source maps. The
 * Sentry plugin deletes the maps after upload, so the cached `dist` is the
 * same with or without the token; what changes is the upload side effect.
 * Pass-through keeps a rotating secret out of the cache key.
 */
const BUILD_PLUGIN_ENV = ["SENTRY_AUTH_TOKEN"];

const ROOT = path.resolve(__dirname, "../../..");

function globalPassThroughEnv(): string[] {
  const turbo = JSON.parse(readFileSync(path.join(ROOT, "turbo.json"), "utf8")) as {
    globalPassThroughEnv?: string[];
  };
  return turbo.globalPassThroughEnv ?? [];
}

describe("turbo env declarations", () => {
  it("passes the media engine's runtime env vars through task boundaries", () => {
    expect(globalPassThroughEnv()).toEqual(expect.arrayContaining(MEDIA_ENGINE_ENV));
  });

  it("passes the runtime deploy marker through task boundaries", () => {
    expect(globalPassThroughEnv()).toEqual(expect.arrayContaining(RUNTIME_ENV));
  });

  it("passes the analytics bake inputs through task boundaries", () => {
    expect(globalPassThroughEnv()).toEqual(expect.arrayContaining(ANALYTICS_BUILD_ENV));
  });

  it("passes the web build plugin token through task boundaries", () => {
    expect(globalPassThroughEnv()).toEqual(expect.arrayContaining(BUILD_PLUGIN_ENV));
  });

  it("keeps globalPassThroughEnv free of duplicates", () => {
    const declared = globalPassThroughEnv();
    expect(new Set(declared).size).toBe(declared.length);
  });

  it("keeps per-run test and bench bookkeeping out of the pass-through list", () => {
    // These are injected by the test harness for a single run and never reach a
    // turbo task, so declaring them would describe a dependency the build does
    // not have. See #5780 for the full list.
    const declared = globalPassThroughEnv();
    expect(declared.filter((name) => name.startsWith("TEST_") || name.startsWith("PERF_"))).toEqual(
      [],
    );
  });
});
