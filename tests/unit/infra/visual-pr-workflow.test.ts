import { readFileSync } from "node:fs";
import path from "node:path";
import { load } from "js-yaml";
import { describe, expect, it } from "vitest";

/**
 * Nightly's `e2e-visual` was the only place the committed linux screenshots
 * were compared, so a web PR that moved a pixel merged green and the lane went
 * red the next morning (#6011). The linux check compares the desktop lane on a
 * PR that can move a screenshot, path-filtered and left out of branch
 * protection (#1873); device lanes stay nightly-only there to keep the check
 * inside the PR's wait. It stays on ubuntu-24.04 because that is where the
 * committed linux baselines were rendered (and ubuntu-latest is 26.04, where
 * playwright install-deps fails, #5958). The darwin lane runs on macos-26, the
 * image the desktop workflows use, instead of the floating macos-latest label
 * so a runner image rollover cannot drift every committed baseline (#6671). It
 * includes device shots, since no nightly lane covers darwin (#6421).
 */

const root = path.resolve(import.meta.dirname, "../../..");
const ci = load(readFileSync(path.join(root, ".github/workflows/ci.yml"), "utf8")) as {
  jobs: Record<
    string,
    Record<string, unknown> & { steps?: Step[]; outputs?: Record<string, unknown> }
  >;
};
const updateWorkflow = load(
  readFileSync(path.join(root, ".github/workflows/update-visual-baselines.yml"), "utf8"),
) as { jobs: Record<string, { steps?: Step[] }> };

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
const darwinJob = ci.jobs["e2e-visual-pr-darwin"];

function stepOf(target: Record<string, unknown> | undefined, name: string): Step {
  const found = (target?.steps as Step[] | undefined)?.find((entry) => entry.name === name);
  expect(found, `missing step: ${name}`).toBeDefined();
  return found ?? {};
}

function step(name: string): Step {
  return stepOf(job, name);
}

// The `visual` case arm of the Changes filter, from its `visual=false` default
// to the closing `esac`.
function visualArm(): string {
  const filter = String(ci.jobs.changes.steps?.find((entry) => entry.id === "filter")?.run ?? "");
  const start = filter.indexOf("visual=false");
  return filter.slice(start, filter.indexOf("esac", start));
}

describe("visual comparison on pull requests (#6011)", () => {
  it("exists and is not required on main", () => {
    expect(job).toBeDefined();
    expect(job["continue-on-error"]).toBeUndefined();
    expect(job.name).toBe("E2E Visual Comparison (PR)");
    expect(job["timeout-minutes"]).toBe(40);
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
    const visualBlock = visualArm();
    for (const surface of [
      "apps/web/*",
      "tests/e2e/*",
      "playwright.config.ts",
      "packages/shared/src/i18n/en.ts",
    ]) {
      expect(visualBlock, `changes filter is missing ${surface}`).toContain(surface);
    }
    // packages/shared carries server-only code too, and a change there costs a
    // full visual run without touching a screenshot. The reference locale is
    // the one shared input the home page and tool pages actually render.
    expect(visualBlock).not.toContain("packages/shared/*");
  });

  it("path-filters on the tool catalog the home page counts (#6165)", () => {
    const visualBlock = visualArm();
    // Adding a tool moves the home page counts without touching apps/web, so a
    // catalog-only PR used to skip this lane and leave the next web PR red.
    for (const surface of [
      "packages/shared/src/tools/*",
      "packages/shared/src/constants.ts",
      "packages/shared/src/conversion-presets.ts",
    ]) {
      expect(visualBlock, `changes filter is missing ${surface}`).toContain(surface);
    }
    // Keep the rest of packages/shared out; a broad wildcard would run the lane
    // for server-only changes without ever moving a screenshot.
    expect(visualBlock).not.toContain("packages/shared/*");
  });

  it("compares the desktop lane with no snapshot writes and no flaky pass", () => {
    const desktop = step("Compare desktop screenshots");
    expect(desktop.run).toBe(
      "pnpm playwright test --project=chromium-visual --update-snapshots=none --fail-on-flaky-tests",
    );
    expect(desktop["continue-on-error"]).toBeUndefined();
    expect(desktop.env?.PLAYWRIGHT_RUN_ID).toBe("visual-desktop");
    // The device lanes stay in nightly; this one only has a desktop step.
    expect(job.steps?.filter((entry) => entry.run?.includes("playwright test"))).toHaveLength(1);
  });

  it("uploads the diff report, tied to the run id, when the lane fails", () => {
    const upload = step("Upload diff report on failure");
    expect(upload.if).toContain("steps.desktop.outcome == 'failure'");
    expect(upload.with?.["if-no-files-found"]).toBe("error");
    const paths = String(upload.with?.path ?? "");
    expect(paths).toContain("e2e-runs/visual-desktop/playwright-report/");
    expect(paths).not.toContain("visual-device");
  });

  it("tells the author to refresh the baselines for their own branch", () => {
    const summary = step("Summarize");
    expect(summary.if).toContain("!cancelled()");
    expect(summary.env?.REF).toContain("github.head_ref");
    const script = String(summary.run);
    // The exact dispatch an author needs, on the branch they can push to, not
    // main. The annotation puts it on the failing check as well.
    expect(script).toContain(
      "gh workflow run update-visual-baselines.yml --ref $REF -f update_snapshots=all",
    );
    expect(script).toContain("GITHUB_STEP_SUMMARY");
    expect(script).toContain("::error title=");
  });
});

describe("darwin visual comparison on pull requests (#6421)", () => {
  it("exists, is hosted on macos-26, and is not required on main", () => {
    expect(darwinJob).toBeDefined();
    expect(darwinJob["continue-on-error"]).toBeUndefined();
    expect(darwinJob.name).toBe("E2E Visual Comparison (PR, macOS)");
    expect(darwinJob["timeout-minutes"]).toBe(60);
    expect(darwinJob["runs-on"]).toBe("macos-26");
    // Service containers are Linux-only; macOS provisioning is a step below.
    expect(darwinJob.services).toBeUndefined();
  });

  it("only runs for a PR that can move a screenshot", () => {
    expect(darwinJob.needs).toBe("changes");
    const condition = String(darwinJob.if);
    expect(condition).toContain("github.event_name == 'pull_request'");
    expect(condition).toContain("needs.changes.outputs.visual == 'true'");
    expect(condition).toBe(String(job.if));
  });

  it("starts Postgres and Redis via Homebrew before Playwright runs", () => {
    const steps = (darwinJob.steps ?? []) as Step[];
    const services = steps.findIndex((entry) => entry.name === "Start Postgres and Redis on macOS");
    const compare = steps.findIndex((entry) => entry.name === "Compare desktop screenshots");
    expect(services).toBeGreaterThanOrEqual(0);
    expect(compare).toBeGreaterThan(services);
    const run = String(steps[services].run ?? "");
    expect(run).toContain("brew install postgresql@17 redis");
    expect(run).toContain("brew services start postgresql@17");
    expect(run).toContain("brew services start redis");
    expect(run).toContain("CREATE ROLE snapotter WITH LOGIN SUPERUSER PASSWORD 'snapotter';");
    expect(run).toContain("createdb -h localhost -O snapotter snapotter");

    const cache = stepOf(darwinJob, "Cache Playwright browsers");
    expect(cache.with?.path).toContain("~/Library/Caches/ms-playwright");
    const install = stepOf(darwinJob, "Install Playwright Chromium");
    expect(install.uses).toBe("./.github/actions/playwright-install");

    // The same brew setup serves update-visual-baselines.yml; keep both in step.
    const updateServices = updateWorkflow.jobs["update-baselines"]?.steps?.find(
      (entry) => entry.name === "Start Postgres and Redis on macOS",
    );
    expect(updateServices?.run).toBeDefined();
    expect(steps[services].run).toBe(updateServices?.run);
    expect(steps[services].env).toEqual(updateServices?.env);
  });

  it("compares desktop and device baselines with no snapshot writes and no flaky pass", () => {
    const desktop = stepOf(darwinJob, "Compare desktop screenshots");
    expect(desktop.run).toBe(
      "pnpm playwright test --project=chromium-visual --update-snapshots=none --fail-on-flaky-tests",
    );
    expect(desktop["continue-on-error"]).toBeUndefined();
    expect(desktop.env?.PLAYWRIGHT_RUN_ID).toBe("visual-darwin-desktop");

    const device = stepOf(darwinJob, "Compare device screenshots");
    expect(device.run).toBe(
      "pnpm playwright test --project=mobile-chromium --project=tablet-chromium --grep @visual --update-snapshots=none --fail-on-flaky-tests",
    );
    expect(device.if).toContain("!cancelled()");
    expect(device.if).toContain("steps.desktop.outcome != 'skipped'");
    expect(device.env?.PLAYWRIGHT_RUN_ID).toBe("visual-darwin-device");
  });

  it("uploads both lanes' diff reports, tied to their run ids, on failure", () => {
    const upload = stepOf(darwinJob, "Upload diff report on failure");
    expect(String(upload.if)).toContain("steps.desktop.outcome == 'failure'");
    expect(String(upload.if)).toContain("steps.device.outcome == 'failure'");
    expect(upload.with?.["if-no-files-found"]).toBe("error");
    const paths = String(upload.with?.path ?? "");
    expect(paths).toContain("e2e-runs/visual-darwin-desktop/playwright-report/");
    expect(paths).toContain("e2e-runs/visual-darwin-desktop/playwright-output/");
    expect(paths).toContain("e2e-runs/visual-darwin-device/playwright-report/");
    expect(paths).toContain("e2e-runs/visual-darwin-device/playwright-output/");
  });

  it("tells the author to commit both OS artifacts and annotates the failing check", () => {
    const summary = stepOf(darwinJob, "Summarize");
    expect(summary.if).toContain("!cancelled()");
    expect(summary.env?.REF).toContain("github.head_ref");
    const script = String(summary.run);
    expect(script).toContain(
      "gh workflow run update-visual-baselines.yml --ref $REF -f update_snapshots=all",
    );
    expect(script).toContain("visual-baselines-linux-...");
    expect(script).toContain("visual-baselines-darwin-...");
    // An infrastructure failure skips both lanes; don't call that stale baselines.
    expect(script).toContain('[ "$DESKTOP" = failure ] || [ "$DEVICE" = failure ]');
    expect(script).not.toContain('"$DESKTOP" != success');
    expect(script).toContain("GITHUB_STEP_SUMMARY");
    expect(script).toContain("::error title=");
  });
});
