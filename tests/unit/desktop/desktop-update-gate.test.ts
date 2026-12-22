import { readFileSync } from "node:fs";
import path from "node:path";
import { load } from "js-yaml";
import { describe, expect, it } from "vitest";
import { answers, MODES } from "../../../apps/desktop/e2e/update-gate/feed.mjs";
import { previous } from "../../../apps/desktop/e2e/update-gate/previous.mjs";
import { results } from "../../../apps/desktop/e2e/update-gate/results.mjs";

const root = path.resolve(import.meta.dirname, "../../..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");

interface Step {
  if?: string;
  run?: string;
  uses?: string;
  "continue-on-error"?: unknown;
}
interface Job {
  needs?: string | string[];
  if?: string;
  uses?: string;
  with?: Record<string, unknown>;
  steps?: Step[];
  "continue-on-error"?: unknown;
}
const jobs = (file: string) =>
  (load(read(`.github/workflows/${file}`)) as { jobs: Record<string, Job> }).jobs;

describe("the update gate in desktop-release.yml", () => {
  const release = jobs("desktop-release.yml");
  const gate = jobs("desktop-update-test.yml");

  it("comes before every job that can publish", () => {
    expect(release["update-gate"].uses).toBe("./.github/workflows/desktop-update-test.yml");
    expect(release["update-gate"].if).toBeUndefined();
    const reaches = (name: string): boolean =>
      [release[name].needs ?? []].flat().some((n) => n === "update-gate" || reaches(n));
    const publishing = Object.entries(release).filter(([, job]) =>
      JSON.stringify(job).includes("secrets.R2_"),
    );
    expect(publishing.length).toBeGreaterThan(0);
    for (const [name, job] of publishing) {
      expect(reaches(name), name).toBe(true);
      expect(job.if ?? "", name).not.toMatch(/always|cancelled|failure/u);
    }
  });

  it("runs again from staging before production is asked for", () => {
    const staged = release["staged-update-gate"];
    expect(staged.uses).toBe("./.github/workflows/desktop-update-test.yml");
    expect(staged.with?.staged).toBe(true);
    expect([staged.needs].flat()).toContain("publish-staging");
    expect(staged.if).toBe("inputs.upload != 'none'");
    expect(release["update-gate"].with?.staged).toBe(false);
    expect([release["publish-production"].needs].flat()).toContain("staged-update-gate");
  });

  it("can't pass by skipping something", () => {
    expect(Object.keys(gate).sort()).toEqual(["linux", "macos", "previous", "results", "windows"]);
    for (const [name, job] of Object.entries(gate)) {
      expect(job.if, name).toBe(name === "results" ? "always()" : undefined);
      expect(job["continue-on-error"], name).toBeUndefined();
      for (const step of job.steps ?? []) {
        expect(step.if, name).toBeUndefined();
        expect(step["continue-on-error"], name).toBeUndefined();
      }
    }
    const runs = Object.values(gate).flatMap((job) => job.steps?.map((s) => s.run ?? "") ?? []);
    for (const format of ["deb", "appimage", "macos", "windows"]) {
      const step = runs.filter((run) => run.includes(`--format ${format} `));
      expect(step, format).toHaveLength(1);
      // Every case: a subset is for pull requests only.
      expect(step[0], format).not.toMatch(/--cases|--sabotage|\|\|/u);
    }
  });

  it("names every check that didn't run", () => {
    expect([gate.results.needs].flat().sort()).toEqual(["linux", "macos", "windows"]);
    const updates = "tampered relabelled cut wrong-signer older killed good";
    const all = {
      windows: updates,
      macos: updates,
      appimage: `${updates} engine`,
      deb: "tampered cut wrong-signer older good engine",
    };
    const missing = (reported: Record<string, string>, staged = false) =>
      Object.fromEntries(
        results(reported, staged)
          .filter((row) => row.missing.length > 0)
          .map((row) => [row.format, row.missing.join(" ")]),
      );
    expect(missing(all)).toEqual({});
    // A Mac that never got a runner, and an AppImage step that was skipped.
    expect(missing({ ...all, macos: "", appimage: "" })).toEqual({
      macos: updates,
      appimage: all.appimage,
    });
    expect(missing({ ...all, windows: updates.replace(" killed", "") })).toEqual({
      windows: "killed",
    });
    const staged = { windows: "good", macos: "good", appimage: "good engine", deb: "good engine" };
    expect(missing(staged, true)).toEqual({});
    expect(missing({ ...staged, deb: "engine" }, true)).toEqual({ deb: "good" });
  });

  it("keeps the failures it causes out of real crash reports", () => {
    expect(read("apps/desktop/e2e/update-gate/run.mjs")).toContain(
      'process.env.SNAPOTTER_TELEMETRY = "off";',
    );
    for (const [job, forTheUser] of [
      ["macos", "launchctl setenv SNAPOTTER_TELEMETRY off"],
      ["windows", "setx SNAPOTTER_TELEMETRY off"],
    ]) {
      const update = gate[job].steps?.find((s) => s.run?.includes("run.mjs"));
      expect(update?.run, job).toContain(forTheUser);
    }
  });

  it("reads no secret and uploads no build with test hooks", () => {
    const text = read(".github/workflows/desktop-update-test.yml");
    expect(text).not.toMatch(/\bsecrets\b[.[:]|upload-artifact/u);
  });
});

describe("the short form on pull requests", () => {
  it("checks on every system that a wrong update is noticed", () => {
    const build = jobs("desktop-build.yml");
    for (const name of ["linux-shell", "macos", "windows-shell"]) {
      const runs = build[name].steps?.map((s) => s.run ?? "").join("\n") ?? "";
      expect(runs, name).toContain("--sabotage tampered=good");
      expect(runs, name).toMatch(/--cases tampered,good$/mu);
    }
  });
});

describe("the version to update from", () => {
  const commit = "a".repeat(40);
  const published = "b".repeat(40);

  it("is the published one, from the commit it records", () => {
    expect(previous({ version: "2.4.0", commit: published }, "2.4.1", commit)).toEqual({
      version: "2.4.0",
      commit: published,
    });
  });

  it("is this commit with a lower number when there is nothing older to use", () => {
    const own = { version: "2.3.9", commit };
    expect(previous(null, "2.4.0", commit)).toEqual(own);
    expect(previous({ version: "2.4.0", commit: published }, "2.4.0", commit)).toEqual(own);
  });

  it("stops the release instead of guessing", () => {
    expect(() => previous({ version: "2.4.0" }, "2.4.1", commit)).toThrow(/which commit/u);
    expect(() => previous({ version: "2.5.0", commit: published }, "2.4.1", commit)).toThrow(
      /newer/u,
    );
  });
});

describe("the feed", () => {
  const entry = { url: "https://example.test/SnapOtter.AppImage", signature: "real" };
  const latest = {
    version: "2.4.0",
    platforms: { "linux-x86_64": entry, "linux-x86_64-appimage": entry },
  };
  const bytes = Buffer.from("the candidate");
  const all = answers({
    latest,
    format: "appimage",
    version: "2.4.0",
    bytes,
    dead: Buffer.from("not an app"),
    signatures: { foreign: "foreign", older: "older", lower: "2.3.8", dead: "dead" },
  });

  it("breaks each update in the one way its name says", () => {
    expect(Object.keys(all).sort()).toEqual([...MODES].sort());
    expect(all.good).toEqual({ latest, bytes });
    expect(all.tampered.latest).toEqual(latest);
    expect(all.tampered.bytes).toHaveLength(bytes.length);
    expect(all.tampered.bytes.equals(bytes)).toBe(false);
    for (const [mode, version, signature] of [
      ["wrong-signer", "2.4.0", "foreign"],
      ["older", "2.3.8", "older"],
      ["relabelled", "2.4.1", "real"],
      ["dead", "2.4.0", "dead"],
    ]) {
      expect(all[mode].latest.version, mode).toBe(version);
      for (const p of Object.values(all[mode].latest.platforms)) {
        expect(p, mode).toEqual({ ...entry, signature });
      }
    }
  });
});
