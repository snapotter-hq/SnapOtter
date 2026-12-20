import { readFileSync } from "node:fs";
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
  outputs?: Record<string, string>;
  env?: Record<string, string>;
  steps: Step[];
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
const allSteps = jobs.flatMap(([, job]) => job.steps);
const secretsIn = (value: unknown) =>
  [...JSON.stringify(value ?? "").matchAll(/secrets\.([A-Z0-9_]+)/gu)].map((m) => m[1]);
const step = (job: string, match: (s: Step) => boolean) => {
  const index = wf.jobs[job].steps.findIndex(match);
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

  it("puts the one uploading job behind the input and the publish-images approval", () => {
    const uploaders = jobs
      .filter(([, job]) => /r2-publish\.sh|s3:\/\/|\baws s3\b|rclone/u.test(JSON.stringify(job)))
      .map(([name]) => name);
    expect(uploaders).toEqual(["publish"]);
    const publish = wf.jobs.publish;
    expect(publish.if).toBe("inputs.upload != 'none'");
    expect(publish.environment).toBe("publish-images");
  });

  it("keeps the release key and the R2 token in the publish job alone", () => {
    for (const [name, job] of jobs) {
      const secrets = secretsIn(job);
      const publishing = secrets.filter((s) => /^(DESKTOP_SIGNING_|R2_)/u.test(s));
      if (name === "publish") {
        expect(publishing).toEqual(
          expect.arrayContaining([
            "DESKTOP_SIGNING_PRIVATE_KEY",
            "R2_ACCOUNT_ID",
            "R2_ACCESS_KEY_ID",
            "R2_SECRET_ACCESS_KEY",
          ]),
        );
      } else {
        expect(publishing, name).toEqual([]);
      }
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
    for (const name of ["prepare", "launcher", "linux", "assemble"]) {
      expect(secretsIn(wf.jobs[name]), name).toEqual([]);
      expect(wf.jobs[name].environment, name).toBeUndefined();
    }
  });

  // A dry run with no secrets must still build: every step that reads a
  // signing secret is either the gate that checks for it or runs only when
  // the gate says so, and the gate logs why it skipped.
  it("gates every signing step on its secrets and logs a skip", () => {
    for (const name of ["windows", "macos", "publish"]) {
      const job = wf.jobs[name];
      const gate = job.steps.find((s) => s.id === "gate");
      expect(gate, name).toBeDefined();
      expect(gate?.run, name).toMatch(/::notice::[^\n]*skipped/u);
      for (const s of job.steps) {
        if (s === gate || secretsIn(s).length === 0) continue;
        if (secretsIn(s).every((x) => x.startsWith("R2_"))) continue;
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
    const login = job.steps[step("windows", (s) => (s.uses ?? "").startsWith("azure/login@"))];
    expect(login.with).toMatchObject({ "allow-no-subscriptions": true });
    expect(text).not.toMatch(/AZURE_CLIENT_SECRET|client-secret|creds:/u);
    const tools =
      job.steps[step("windows", (s) => (s.run ?? "").includes("Azure.CodeSigning.Dlib.dll"))].run ??
      "";
    expect(tools).toMatch(/sha256sum -c/u);
    expect(tools).toContain("signCommand");
    expect(tools).toContain("windows-sign.ps1");
    const build = step("windows", (s) => (s.run ?? "").includes("tauri build --bundles nsis"));
    expect(job.steps[build].run).toContain('--config "$TAURI_SIGN_CONFIG"');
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
    expect(job.steps[remove].if).toMatch(/^always\(\) && steps\.gate\.outputs\.sign == 'true'$/u);
    expect(job.env?.DEFAULT_SIGNING_IDENTITY).toBe(
      "Developer ID Application: CHOCOLATE WAFERS GENERAL TRADING PTE. LTD. (6RJ37RU586)",
    );
  });

  it("tells the truth about what a test build embeds", () => {
    const kind = wf.jobs.prepare.steps.find((s) => s.id === "kind");
    expect(kind?.run).toContain(
      "so the shells embed no release keys, runtime base URL or updater endpoint.",
    );
    // Only the prepare job's release_build output can turn on the release
    // build flag, and production refuses a test build.
    const expr = "$" + "{{ needs.prepare.outputs.release_build == 'true' && '1' || '' }}";
    for (const name of ["windows", "macos", "linux"]) {
      expect(wf.jobs[name].env?.SNAPOTTER_RELEASE_BUILD, name).toBe(expr);
    }
    expect(kind?.run).toContain('echo "release_build=false" >> "$GITHUB_OUTPUT"');
    const guard = wf.jobs.publish.steps.find((s) => s.if === "inputs.upload == 'production'");
    expect(guard?.run).toContain('[ "$RELEASE_BUILD" != true ]');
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

  it("signs with the lockfile's signer and checks production before uploading", () => {
    const install = step("publish", (s) =>
      (s.run ?? "").includes("npm ci --prefix docker/desktop/signer --ignore-scripts"),
    );
    const guard = step("publish", (s) => s.if === "inputs.upload == 'production'");
    const sign = step("publish", (s) => (s.run ?? "").includes("sign-release.sh"));
    const upload = step("publish", (s) => (s.run ?? "").includes("r2-publish.sh"));
    expect([guard < install, install < sign, sign < upload]).toEqual([true, true, true]);
    const steps = wf.jobs.publish.steps;
    expect(steps[sign].env?.TAURI_CLI).toMatch(
      /docker\/desktop\/signer\/node_modules\/\.bin\/tauri$/u,
    );
    expect(steps[guard].run).toMatch(/RELEASE_BUILD.*WINDOWS_SIGNED.*MACOS_NOTARIZED/u);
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
    const apt = wf.jobs.linux.steps.find((s) => s.uses === "./.github/actions/apt-install");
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

  it("keeps inputs out of run scripts and artifacts for a day", () => {
    for (const s of allSteps) {
      expect(s.run ?? "", s.name).not.toMatch(/\$\{\{\s*(inputs|github\.event)\./u);
      if ((s.uses ?? "").startsWith("actions/upload-artifact@"))
        expect(s.with?.["retention-days"]).toBe(1);
    }
  });
});
