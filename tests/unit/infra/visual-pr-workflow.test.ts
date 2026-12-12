import { readFileSync } from "node:fs";
import path from "node:path";
import { load } from "js-yaml";
import { describe, expect, it } from "vitest";

/**
 * #1507 added the visual comparison to nightly only, so a stale baseline was
 * caught the morning after it landed, not on the PR that made it stale (#1873).
 * Every PR that adds a tool moves the home-page shots. This check runs the same
 * two lanes on a PR, path-filtered to what can move a screenshot and left out
 * of branch protection. It stays on ubuntu-24.04 because that is where the
 * committed linux baselines were rendered (and ubuntu-latest is 26.04, where
 * playwright install-deps fails, #5958).
 */

const root = path.resolve(import.meta.dirname, "../../..");
const ci = load(readFileSync(path.join(root, ".github/workflows/ci.yml"), "utf8")) as {
  jobs: Record<
    string,
    Record<string, unknown> & { steps?: Step[]; outputs?: Record<string, unknown> }
  >;
};

interface Step {
  name?: string;
  id?: string;
  if?: string;
  uses?: string;
  run?: string;
  with?: Record<string, unknown>;
  env?: Record<string, string>;
  "continue-on-error"?: unknown;
}

const job = ci.jobs["e2e-visual-pr"];

function step(name: string): Step {
  const found = job?.steps?.find((entry) => entry.name === name);
  expect(found, `missing step: ${name}`).toBeDefined();
  return found ?? {};
}

describe("visual comparison on pull requests (#1873)", () => {
  it("exists and is not required on main", () => {
    expect(job).toBeDefined();
    expect(job["continue-on-error"]).toBeUndefined();
    expect(job.name).toBe("E2E Visual Comparison (PR)");
    expect(job["timeout-minutes"]).toBe(60);
  });

  it("only runs for a PR that can move a screenshot", () => {
    expect(job.needs).toBe("changes");
    const condition = String(job.if);
    expect(condition).toContain("github.event_name == 'pull_request'");
    expect(condition).toContain("needs.changes.outputs.visual == 'true'");
    expect(ci.jobs.changes.outputs?.visual).toBeDefined();
  });

  it("renders on the image the linux baselines were made on, not the fleet", () => {
    // The fleet's Ubuntu release draws fonts differently and fails every shot.
    expect(job["runs-on"]).toBe("ubuntu-24.04");
  });

  it("path-filters on the surfaces that change a screenshot", () => {
    const filter = String(ci.jobs.changes.steps?.[1]?.run ?? "");
    for (const surface of [
      "apps/web/*",
      "packages/shared/*",
      "tests/e2e/*",
      "playwright.config.ts",
    ]) {
      expect(filter, `changes filter is missing ${surface}`).toContain(surface);
    }
  });

  it("compares both lanes with no snapshot writes and no flaky pass", () => {
    const desktop = step("Compare desktop screenshots");
    const device = step("Compare device screenshots");
    expect(desktop.run).toBe(
      "pnpm playwright test --project=chromium-visual --update-snapshots=none --fail-on-flaky-tests",
    );
    expect(device.run).toBe(
      "pnpm playwright test --project=mobile-chromium --project=tablet-chromium --grep @visual --update-snapshots=none --fail-on-flaky-tests",
    );
    expect(desktop["continue-on-error"]).toBeUndefined();
    expect(device["continue-on-error"]).toBeUndefined();
    expect(desktop.env?.PLAYWRIGHT_RUN_ID).toBe("visual-desktop");
    expect(device.env?.PLAYWRIGHT_RUN_ID).toBe("visual-device");
  });

  it("uploads the diff report, tied to the run ids, when a lane fails", () => {
    const upload = step("Upload diff report on failure");
    expect(upload.if).toContain("steps.desktop.outcome == 'failure'");
    expect(upload.if).toContain("steps.device.outcome == 'failure'");
    expect(upload.with?.["if-no-files-found"]).toBe("error");
    const paths = String(upload.with?.path ?? "");
    expect(paths).toContain("e2e-runs/visual-desktop/playwright-report/");
    expect(paths).toContain("e2e-runs/visual-device/playwright-report/");
  });
});
