import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { load } from "js-yaml";
import { describe, expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "../../..");
const text = readFileSync(path.join(root, ".github/workflows/desktop-release.yml"), "utf8");

interface Step {
  id?: string;
  name?: string;
  uses?: string;
  run?: string;
  if?: string;
  shell?: string;
  with?: Record<string, unknown>;
  env?: Record<string, string>;
}

interface Job {
  name: string;
  needs?: string | string[];
  if?: string;
  "runs-on": string;
  environment?: string;
  permissions?: Record<string, string>;
  "continue-on-error"?: boolean;
  outputs?: Record<string, string>;
  env?: Record<string, string>;
  // A job that calls a reusable workflow has none.
  steps?: Step[];
}

interface Input {
  type: string;
  default?: unknown;
  required?: boolean;
  options?: string[];
}

interface Workflow {
  on: Record<string, { inputs: Record<string, Input> }>;
  permissions: Record<string, string>;
  jobs: Record<string, Job>;
}

const wf = load(text) as Workflow;
const jobs = Object.entries(wf.jobs);
const allSteps = jobs.flatMap(([, job]) => job.steps ?? []);
const stepsOf = (job: string) => wf.jobs[job].steps ?? [];
const secretsIn = (value: unknown) =>
  [...JSON.stringify(value ?? "").matchAll(/secrets\.([A-Z0-9_]+)/gu)].map((m) => m[1]);
const step = (job: string, match: (s: Step) => boolean) => {
  const index = stepsOf(job).findIndex(match);
  expect(index, `step not found in ${job}`).toBeGreaterThanOrEqual(0);
  return index;
};

describe("desktop-release.yml", () => {
  it("runs only by hand, uploading nothing unless asked", () => {
    expect(Object.keys(wf.on)).toEqual(["workflow_dispatch"]);
    const inputs = wf.on.workflow_dispatch.inputs;
    expect(inputs.upload).toMatchObject({
      type: "choice",
      default: "none",
      options: ["none", "staging", "production"],
    });
    expect(inputs.version).toMatchObject({ type: "string", required: true });
    expect(text).not.toMatch(/pull_request|push:|schedule:|workflow_run|repository_dispatch/u);
    expect(wf.permissions).toEqual({ contents: "read" });
  });

  it("puts both uploading jobs behind the input and a publish-images approval each", () => {
    const uploaders = jobs
      .filter(([, job]) => /r2-publish\.sh|s3:\/\/|\baws s3\b|rclone/u.test(JSON.stringify(job)))
      .map(([name]) => name);
    expect(uploaders).toEqual(["publish-staging", "publish-production"]);
    expect(wf.jobs["publish-staging"].if).toBe("inputs.upload != 'none'");
    expect(wf.jobs["publish-production"].if).toBe("inputs.upload == 'production'");
    for (const name of uploaders) expect(wf.jobs[name].environment).toBe("publish-images");
  });

  it("holds the R2 token in the publish jobs and the release key in the staging one alone", () => {
    for (const [name, job] of jobs) {
      const held = new Set(secretsIn(job).map((s) => /^(DESKTOP_SIGNING|R2|APT)_/u.exec(s)?.[1]));
      held.delete(undefined);
      const want: Record<string, string[]> = {
        "publish-staging": ["APT", "DESKTOP_SIGNING", "R2"],
        "publish-production": ["APT", "R2"],
      };
      expect([...held].sort(), name).toEqual(want[name] ?? []);
    }
  });

  it("lets production ship only what the staging job signed", () => {
    const uploaded = stepsOf("publish-staging").find((s) =>
      (s.uses ?? "").startsWith("actions/upload-artifact@"),
    );
    const downloads = stepsOf("publish-production").filter((s) =>
      (s.uses ?? "").startsWith("actions/download-artifact@"),
    );
    expect(downloads.map((s) => s.with?.name)).toEqual([uploaded?.with?.name]);
    expect([wf.jobs["publish-production"].needs].flat()).toContain("publish-staging");
    expect(JSON.stringify(wf.jobs["publish-production"])).not.toContain("sign-release.sh");
  });

  it("puts latest.json after the files and the apt index, the same way for both targets", () => {
    for (const target of ["staging", "production"]) {
      const run = stepsOf(`publish-${target}`).find((s) => s.run?.includes("r2-publish.sh"))?.run;
      expect(run?.trim().split("\n")).toEqual([
        `bash scripts/desktop/r2-publish.sh files dist "$VERSION" ${target}`,
        `bash scripts/desktop/apt-repo.sh dist "$VERSION" ${target}`,
        `bash scripts/desktop/r2-publish.sh live dist "$VERSION" ${target}`,
      ]);
    }
  });

  it("runs one release at a time, and a tag is the only thing it writes to the repo", () => {
    const { concurrency } = load(text) as { concurrency: Record<string, unknown> };
    expect(concurrency.group).toContain("inputs.upload == 'none' && github.run_id || 'publish'");
    expect(concurrency["cancel-in-progress"]).toBe(false);
    for (const [name, job] of jobs) {
      if (name === "tag") {
        expect(job.permissions).toEqual({ contents: "write" });
        expect(job.needs).toBe("publish-production");
      } else expect(job.permissions?.contents ?? "read", name).toBe("read");
    }
  });

  it("reads secrets only in jobs with a protected environment, never through inherit", () => {
    expect(text).not.toMatch(/secrets:\s*inherit/u);
    for (const [name, job] of jobs) {
      if (secretsIn(job).length === 0) continue;
      expect(["desktop-signing", "publish-images"], name).toContain(job.environment);
    }
    expect(secretsIn(wf.jobs.windows).every((s) => s.startsWith("AZURE_"))).toBe(true);
    expect(secretsIn(wf.jobs.macos).every((s) => s.startsWith("APPLE_"))).toBe(true);
    for (const name of ["tooling", "prepare", "launcher", "linux", "assemble", "tag", "cleanup"]) {
      expect(secretsIn(wf.jobs[name]), name).toEqual([]);
      expect(wf.jobs[name].environment, name).toBeUndefined();
    }
  });

  // A dry run with no secrets must still build: every step that reads a
  // signing secret is either the gate that checks for it or runs only when
  // the gate says so, and the gate logs why it skipped.
  it("gates every signing step on its secrets and logs a skip", () => {
    for (const name of ["windows", "macos"]) {
      const gate = stepsOf(name).find((s) => s.id === "gate");
      expect(gate, name).toBeDefined();
      expect(gate?.run, name).toMatch(/::notice::[^\n]*skipped/u);
      for (const s of stepsOf(name)) {
        if (s === gate || secretsIn(s).length === 0) continue;
        if (s.name === "Sign inside out, notarize and staple") {
          // Signs ad hoc ("-") when the gate found no certificate.
          expect(s.env?.APPLE_SIGNING_IDENTITY).toMatch(
            /steps\.gate\.outputs\.sign == 'true' && .* \|\| '-'/u,
          );
          continue;
        }
        expect(s.if, `${name}: ${s.name ?? s.uses}`).toMatch(
          /steps\.gate\.outputs\.sign == 'true'/u,
        );
      }
    }
  });

  it("signs Windows through OIDC with no client secret", () => {
    const job = wf.jobs.windows;
    expect(job.permissions).toEqual({ contents: "read", "id-token": "write" });
    const login =
      stepsOf("windows")[step("windows", (s) => (s.uses ?? "").startsWith("azure/login@"))];
    expect(login.with).toMatchObject({ "allow-no-subscriptions": true });
    expect(text).not.toMatch(/AZURE_CLIENT_SECRET|client-secret|creds:/u);
    const tools =
      stepsOf("windows")[
        step("windows", (s) => (s.run ?? "").includes("Azure.CodeSigning.Dlib.dll"))
      ].run ?? "";
    expect(tools).toMatch(/sha256sum -c/u);
    expect(tools).toContain("signCommand");
    expect(tools).toContain("windows-sign.ps1");
    const build = step("windows", (s) => (s.run ?? "").includes("tauri build --bundles nsis"));
    expect(stepsOf("windows")[build].run).toContain('--config "$TAURI_SIGN_CONFIG"');
    for (const [name, j] of jobs) {
      if (name !== "windows") expect(j.permissions?.["id-token"], name).toBeUndefined();
    }
  });

  it("deletes the macOS signing keychain even when signing fails", () => {
    const job = wf.jobs.macos;
    const create = step("macos", (s) => (s.run ?? "").includes("macos-signing-keychain.sh create"));
    const sign = step("macos", (s) => (s.run ?? "").includes("macos-release-sign.sh"));
    const remove = step("macos", (s) => (s.run ?? "").includes("macos-signing-keychain.sh delete"));
    expect([create < sign, sign < remove]).toEqual([true, true]);
    expect(stepsOf("macos")[remove].if).toMatch(
      /^always\(\) && steps\.gate\.outputs\.sign == 'true'$/u,
    );
    expect(job.env?.DEFAULT_SIGNING_IDENTITY).toBe(
      "Developer ID Application: CHOCOLATE WAFERS GENERAL TRADING PTE. LTD. (6RJ37RU586)",
    );
  });

  it("tells the truth about what a test build embeds", () => {
    const kind = stepsOf("prepare").find((s) => s.id === "kind");
    expect(kind?.run).toContain(
      "so the shells embed no release keys, runtime base URL or updater endpoint.",
    );
    // Only the prepare job's release_build output can turn on the release
    // build flag, and an upload refuses a test build.
    const expr = "$" + "{{ needs.prepare.outputs.release_build == 'true' && '1' || '' }}";
    for (const name of ["windows", "macos", "linux"]) {
      expect(wf.jobs[name].env?.SNAPOTTER_RELEASE_BUILD, name).toBe(expr);
    }
    expect(kind?.run).toContain('echo "release_build=false" >> "$GITHUB_OUTPUT"');
    const guard = stepsOf("prepare").find((s) => s.if === "inputs.upload != 'none'");
    expect(guard?.run).toContain('[ "$RELEASE_BUILD" = true ]');
  });

  it("keeps test builds out of the baked release values", () => {
    const read = (p: string) => readFileSync(path.join(root, p), "utf8");
    // desktop-build.yml and the local scripts call these without the release
    // flag, so their shells have no release keys, base URL or endpoint.
    expect(read("apps/desktop/scripts/build-linux.sh")).not.toContain("SNAPOTTER_RELEASE_BUILD");
    expect(read("apps/desktop/scripts/build-windows.ps1")).toContain(
      "Remove-Item Env:\\SNAPOTTER_RELEASE_BUILD",
    );
    expect(read("apps/desktop/scripts/build-macos.sh").match(/SNAPOTTER_RELEASE_BUILD/g)).toEqual([
      "SNAPOTTER_RELEASE_BUILD",
    ]);
  });

  it("refuses a bad upload before the long builds, and an unsigned one before any approval", () => {
    const guards = stepsOf("prepare");
    const isNew = guards[step("prepare", (s) => (s.run ?? "").includes("new-version"))];
    expect(isNew.if).toBe("inputs.upload != 'none'");
    expect(isNew.run).toContain('[ "$GITHUB_REF" = refs/heads/main ]');
    expect(
      guards[step("prepare", (s) => (s.run ?? "").includes("live-check.mjs runtime"))].if,
    ).toBe("steps.kind.outputs.release_build == 'true'");
    const signed =
      stepsOf("assemble")[
        step("assemble", (s) => /WINDOWS_SIGNED.*MACOS_NOTARIZED/u.test(s.run ?? ""))
      ];
    expect(signed.if).toBe("inputs.upload != 'none'");
    expect(signed.run).toContain("exit 1");
  });

  it("signs with the lockfile's signer, after every secret is known to be there", () => {
    const steps = stepsOf("publish-staging");
    const run = (text: string) => step("publish-staging", (s) => (s.run ?? "").includes(text));
    const install = run("npm ci --prefix docker/desktop/signer --ignore-scripts");
    const sign = run("sign-release.sh");
    expect(steps[0].run).toMatch(/DESKTOP_SIGNING_PRIVATE_KEY .*R2_\S+ .*APT_GPG_PRIVATE_KEY/u);
    expect([install < sign, sign < run("r2-publish.sh")]).toEqual([true, true]);
    expect(steps[sign].env?.TAURI_CLI).toMatch(
      /docker\/desktop\/signer\/node_modules\/\.bin\/tauri$/u,
    );
  });

  it("names the installers per the owner's decision", () => {
    expect(text).toContain('SnapOtter-Setup-$VERSION.exe"');
    const expr = "$" + "{{ inputs.version }}";
    for (const name of [
      `SnapOtter-${expr}.dmg`,
      `SnapOtter-${expr}.AppImage`,
      `snapotter_${expr}_amd64.deb`,
      `SnapOtter_${expr}_aarch64.app.tar.gz`,
    ]) {
      expect(text).toContain(name);
    }
  });

  it("builds the AppImage with only the -base and -good GStreamer plugins on the runner", () => {
    const apt = stepsOf("linux").find((s) => s.uses === "./.github/actions/apt-install");
    const packages = String(apt?.with?.packages ?? "").split(/\s+/u);
    expect(packages).toEqual(
      expect.arrayContaining([
        "patchelf",
        "gstreamer1.0-plugins-base",
        "gstreamer1.0-plugins-good",
      ]),
    );
    expect(packages.filter((p) => /bad|ugly|libav/u.test(p))).toEqual([]);
    expect(JSON.stringify(wf.jobs.linux)).toContain("build-linux.sh");
  });

  it("pins every third-party action to a commit and never leaves the token in a checkout", () => {
    for (const s of allSteps) {
      if (!s.uses || s.uses.startsWith("./.github/actions/")) continue;
      expect(s.uses).toMatch(/^[a-z-]+\/[a-z-]+@[0-9a-f]{40}$/u);
      if (s.uses.startsWith("actions/checkout@"))
        expect(s.with?.["persist-credentials"]).toBe(false);
    }
  });

  it("keeps inputs out of run scripts", () => {
    for (const s of allSteps) {
      expect(s.run ?? "", s.name).not.toMatch(/\$\{\{\s*(inputs|github\.event)\./u);
    }
  });

  it("keeps a release's files long enough to test staging, and everything else a day", () => {
    const retention: Record<string, unknown> = {};
    for (const s of allSteps) {
      if ((s.uses ?? "").startsWith("actions/upload-artifact@"))
        retention[String(s.with?.name)] = s.with?.["retention-days"];
    }
    const version = "$" + "{{ inputs.version }}";
    expect(retention[`desktop-signed-${version}`]).toBe(14);
    expect(retention[`desktop-release-${version}`]).toContain("inputs.upload == 'none' && 1 || 14");
    delete retention[`desktop-signed-${version}`];
    delete retention[`desktop-release-${version}`];
    expect(new Set(Object.values(retention))).toEqual(new Set([1]));
  });

  it("deletes the installers only after the upload the run was asked for has worked", () => {
    const job = wf.jobs.cleanup;
    const cleans = (upload: string, staged: string, production: string) => {
      const expression = (job.if ?? "")
        .replaceAll("needs.staged-update-gate.result", JSON.stringify(staged))
        .replaceAll("needs.publish-production.result", JSON.stringify(production))
        .replaceAll("inputs.upload", JSON.stringify(upload))
        .replaceAll("always()", "true");
      return new Function(`return ${expression}`)();
    };
    expect(cleans("staging", "success", "skipped")).toBe(true);
    expect(cleans("production", "success", "success")).toBe(true);
    // A rejected approval is a failure, and an unanswered one a cancellation.
    // Either skips the staged update test, which has to work before a staging
    // upload counts as done: a rerun of it needs the files.
    for (const result of ["failure", "cancelled", "skipped"]) {
      expect(cleans("staging", result, "skipped"), result).toBe(false);
      expect(cleans("production", "success", result), result).toBe(false);
      expect(cleans("production", result, "skipped"), result).toBe(false);
    }
    expect(cleans("none", "skipped", "skipped")).toBe(false);
  });

  it("runs the deletion last, and it alone may delete, without failing a finished release", () => {
    const { cleanup } = wf.jobs;
    // Every job after the first upload may still need the files.
    expect(cleanup.needs).toEqual(
      expect.arrayContaining(
        jobs
          .filter(([, job]) => [job.needs].flat().some((n) => n?.startsWith("publish-")))
          .map(([name]) => name)
          .filter((name) => name !== "cleanup"),
      ),
    );
    for (const [name, job] of jobs) {
      expect([job.needs].flat(), name).not.toContain("cleanup");
      if (name !== "cleanup") expect(job.permissions?.actions, name).toBeUndefined();
    }
    expect(cleanup.permissions).toEqual({ actions: "write" });
    expect(cleanup["continue-on-error"]).toBe(true);
  });

  it("deletes this run's installers and nothing else, and says so when it can't", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "so-cleanup-"));
    const log = path.join(dir, "log");
    // Lists four artifacts, whatever run is asked for, and refuses id $REFUSE.
    writeFileSync(
      path.join(dir, "gh"),
      `#!/bin/sh
echo "$*" >> "${log}"
case "$*" in
  *DELETE*) case "$*" in *"/$REFUSE") exit 1 ;; esac ;;
  *) [ "$REFUSE" != list ] || exit 1
     printf '%s\\n' "1 desktop-release-2.4.0" "2 desktop-signed-2.4.0" "3 test-report" "4 desktop-macos-2.4.0" ;;
esac
`,
      { mode: 0o755 },
    );
    const clean = (refuse: string) => {
      writeFileSync(log, "");
      const res = spawnSync("bash", ["-e", "-c", stepsOf("cleanup")[0].run ?? ""], {
        encoding: "utf8",
        env: {
          PATH: `${dir}:${process.env.PATH}`,
          GITHUB_REPOSITORY: "o/r",
          GITHUB_RUN_ID: "77",
          VERSION: "2.4.0",
          REFUSE: refuse,
        },
      });
      return { ...res, calls: readFileSync(log, "utf8").trim().split("\n") };
    };
    try {
      const done = clean("none");
      expect(done.status, done.stderr).toBe(0);
      expect(done.calls[0]).toContain("repos/o/r/actions/runs/77/artifacts");
      expect(done.calls.slice(1)).toEqual(
        [1, 2, 4].map((id) => `api -X DELETE repos/o/r/actions/artifacts/${id}`),
      );
      const partly = clean("1");
      expect(partly.status).not.toBe(0);
      expect(partly.stdout).toContain("::error::could not delete desktop-release-2.4.0");
      expect(partly.calls).toHaveLength(4);
      const blind = clean("list");
      expect(blind.status).not.toBe(0);
      expect(blind.stdout).toContain("::error::Installers of 2.4.0 may still be downloadable");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
