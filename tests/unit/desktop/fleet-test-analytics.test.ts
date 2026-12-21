// @vitest-environment node
import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "../../..");
const script = path.join(root, "scripts/desktop/fleet-test-analytics.mjs");
const committedBaked = path.join(root, "packages/shared/src/analytics/baked.ts");
const read = (relative: string) => readFileSync(path.join(root, relative), "utf8");

const tempDirs: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "snapotter-fleet-analytics-"));
  tempDirs.push(dir);
  return dir;
}

function cleanEnv(overrides: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const name of [
    "SNAPOTTER_TEST_ANALYTICS_KEY",
    "SNAPOTTER_TEST_ANALYTICS_HOST",
    "SNAPOTTER_RELEASE_BUILD",
  ]) {
    delete env[name];
  }
  for (const [name, value] of Object.entries(overrides)) {
    if (value === undefined) delete env[name];
    else env[name] = value;
  }
  return env;
}

function initRepo(files: Record<string, string>): string {
  const dir = tempDir();
  for (const [relative, content] of Object.entries(files)) {
    const file = path.join(dir, relative);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, content);
  }
  for (const args of [
    ["init", "-q"],
    ["add", "-A"],
    [
      "-c",
      "user.name=SnapOtter",
      "-c",
      "user.email=snapotter.hq@gmail.com",
      "commit",
      "-qm",
      "init",
    ],
  ]) {
    const result = spawnSync("git", args, { cwd: dir, encoding: "utf8" });
    expect(result.status, result.stderr).toBe(0);
  }
  return dir;
}

function runScript(
  target: string,
  out: string,
  overrides: Record<string, string | undefined> = {},
  cwd = root,
) {
  return spawnSync(process.execPath, [target, out], {
    cwd,
    env: cleanEnv(overrides),
    encoding: "utf8",
  });
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("fleet test runtime analytics bake", () => {
  it("copies the committed baked-off config even when the working tree changed it", () => {
    const committed = readFileSync(committedBaked, "utf8");
    const repo = initRepo({
      "scripts/desktop/fleet-test-analytics.mjs": readFileSync(script, "utf8"),
      "packages/shared/src/analytics/baked.ts": committed,
    });
    writeFileSync(
      path.join(repo, "packages/shared/src/analytics/baked.ts"),
      "export const ANALYTICS_BAKED = { enabled: true } as const;\n",
    );
    const out = path.join(tempDir(), "baked.ts");
    const result = runScript(
      path.join(repo, "scripts/desktop/fleet-test-analytics.mjs"),
      out,
      {},
      repo,
    );
    expect(result.status, result.stderr).toBe(0);
    const baked = readFileSync(out, "utf8");
    expect(baked).toBe(committed);
    expect(baked).toContain("enabled: false");
  });

  it("bakes analytics on for a fleet-only local sink when key and host are set", () => {
    const out = path.join(tempDir(), "baked.ts");
    const result = runScript(script, out, {
      SNAPOTTER_TEST_ANALYTICS_KEY: "phc_fleet_test",
      SNAPOTTER_TEST_ANALYTICS_HOST: "http://127.0.0.1:8123/",
    });
    expect(result.status, result.stderr).toBe(0);
    const baked = readFileSync(out, "utf8");
    expect(baked).toContain("enabled: true");
    expect(baked).toContain('posthogApiKey: "phc_fleet_test"');
    expect(baked).toContain('posthogHost: "http://127.0.0.1:8123"');
    expect(baked).toContain("posthogSampleRate: 1.0");
    expect(baked).toContain('sentryDsn: ""');
    expect(baked).toContain('sentryDsnWeb: ""');
  });

  it("refuses a half-set pair instead of guessing a sink or key", () => {
    for (const overrides of [
      { SNAPOTTER_TEST_ANALYTICS_KEY: "phc_fleet_test" },
      { SNAPOTTER_TEST_ANALYTICS_HOST: "http://127.0.0.1:8123" },
    ]) {
      const out = path.join(tempDir(), "baked.ts");
      const result = runScript(script, out, overrides);
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain("SNAPOTTER_TEST_ANALYTICS_KEY");
      expect(result.stderr).toContain("SNAPOTTER_TEST_ANALYTICS_HOST");
      expect(existsSync(out)).toBe(false);
    }
  });

  it("rejects non-http(s) sinks and keys that are not simple identifiers", () => {
    for (const host of [
      "ftp://127.0.0.1:8123",
      "file:///tmp/sink",
      "http://127.0.0.1:8123/evil path",
      "http://127.0.0.1:8123/?next=x",
    ]) {
      const out = path.join(tempDir(), "baked.ts");
      const result = runScript(script, out, {
        SNAPOTTER_TEST_ANALYTICS_KEY: "phc_fleet_test",
        SNAPOTTER_TEST_ANALYTICS_HOST: host,
      });
      expect(result.status, host).not.toBe(0);
      expect(result.stderr).toContain("SNAPOTTER_TEST_ANALYTICS_HOST");
      expect(existsSync(out)).toBe(false);
    }
    for (const key of ["two words", "phc_bad\nline", "phc;rm"]) {
      const out = path.join(tempDir(), "baked.ts");
      const result = runScript(script, out, {
        SNAPOTTER_TEST_ANALYTICS_KEY: key,
        SNAPOTTER_TEST_ANALYTICS_HOST: "http://127.0.0.1:8123",
      });
      expect(result.status, key).not.toBe(0);
      expect(result.stderr).toContain("SNAPOTTER_TEST_ANALYTICS_KEY");
      expect(existsSync(out)).toBe(false);
    }
  });
});

describe("fleet test analytics release guards", () => {
  it("ignores the test variables in the production bake script", () => {
    const repo = initRepo({
      "scripts/bake-analytics.mjs": read("scripts/bake-analytics.mjs"),
      "packages/shared/src/analytics/baked.ts": readFileSync(committedBaked, "utf8"),
    });
    const result = spawnSync(
      process.execPath,
      [path.join(repo, "scripts/bake-analytics.mjs"), "on"],
      {
        cwd: repo,
        env: cleanEnv({
          SNAPOTTER_POSTHOG_PROJECT_ID: "phc_release_test",
          SNAPOTTER_SENTRY_DSN: "",
          SNAPOTTER_SENTRY_DSN_WEB: "",
          SNAPOTTER_TEST_ANALYTICS_KEY: "phc_fleet_test",
          SNAPOTTER_TEST_ANALYTICS_HOST: "http://127.0.0.1:8123",
        }),
        encoding: "utf8",
      },
    );
    expect(result.status, result.stderr).toBe(0);
    const baked = readFileSync(path.join(repo, "packages/shared/src/analytics/baked.ts"), "utf8");
    expect(baked).toContain("enabled: true");
    expect(baked).toContain('posthogApiKey: "phc_release_test"');
    expect(baked).toContain('posthogHost: "https://us.i.posthog.com"');
    expect(baked).not.toContain("phc_fleet_test");
    expect(baked).not.toContain("127.0.0.1");
  });

  it("keeps the override out of production code, release workflows and the desktop shell", () => {
    const allowed = new Set([
      "scripts/desktop/fleet-test-analytics.mjs",
      "docker/desktop/build-test-image.sh",
      "docker/desktop/fleet-build.sh",
      "docker/desktop/fleet-build-remote.sh",
    ]);
    const roots = [
      ".github/workflows/",
      "docker/",
      "scripts/",
      "apps/desktop/",
      "packages/shared/src/analytics/",
    ];
    const tracked = execFileSync("git", ["ls-files", "-z"], {
      cwd: root,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    })
      .split("\0")
      .filter(Boolean);
    const offenders: string[] = [];
    for (const file of tracked) {
      if (!roots.some((prefix) => file.startsWith(prefix)) || allowed.has(file)) continue;
      const buf = readFileSync(path.join(root, file));
      if (buf.includes(0)) continue;
      const text = buf.toString("utf8");
      if (text.includes("SNAPOTTER_TEST_ANALYTICS") || text.includes("fleet-test-analytics.mjs")) {
        offenders.push(file);
      }
    }
    expect(offenders).toEqual([]);

    const workflowCallers = tracked.filter(
      (file) =>
        file.startsWith(".github/workflows/") &&
        readFileSync(path.join(root, file), "utf8").includes("build-test-image.sh"),
    );
    expect(workflowCallers).toEqual([".github/workflows/desktop-build.yml"]);
  });

  it("wires the generated bake into both the test image runtime and web build", () => {
    const builder = read("docker/desktop/build-test-image.sh");
    expect(builder).toContain("node scripts/desktop/fleet-test-analytics.mjs");
    expect(builder).toContain('--build-context "test-analytics=$analytics_dir"');
    const sourceCopy =
      "COPY --from=test-analytics baked.ts ./packages/shared/src/analytics/baked.ts";
    expect(builder).toContain(sourceCopy);
    expect(builder).toContain(
      "COPY --from=test-analytics baked.ts /app/packages/shared/src/analytics/baked.ts",
    );
    const apiBuild = builder.indexOf("pnpm --filter @snapotter/api... build");
    expect(apiBuild).toBeGreaterThan(0);
    expect(builder.indexOf(sourceCopy)).toBeLessThan(apiBuild);
    expect(builder).toContain("/app/packages/shared/dist/analytics/baked.js");
    expect(builder).toContain('grep -Fq "enabled: false"');
    expect(builder).toContain("SNAPOTTER_RELEASE_BUILD");
  });

  it("refuses a release build before touching Docker", () => {
    const result = spawnSync(
      "bash",
      ["docker/desktop/build-test-image.sh", "amd64", "snapotter-desktop-test:test"],
      {
        cwd: root,
        env: { ...cleanEnv(), SNAPOTTER_RELEASE_BUILD: "1" },
        encoding: "utf8",
      },
    );
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("fleet tests only");
    expect(result.stdout).not.toContain("built ");
  });

  it("refuses a bad analytics override before touching Docker", () => {
    const result = spawnSync(
      "bash",
      ["docker/desktop/build-test-image.sh", "amd64", "snapotter-desktop-test:test"],
      {
        cwd: root,
        env: cleanEnv({
          SNAPOTTER_TEST_ANALYTICS_KEY: "phc_fleet_test",
          SNAPOTTER_TEST_ANALYTICS_HOST: "ftp://127.0.0.1:8123",
        }),
        encoding: "utf8",
      },
    );
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("SNAPOTTER_TEST_ANALYTICS_HOST");
    expect(result.stdout).not.toContain("built ");
  });

  it("validates and forwards the optional pair through the remote fleet builder", () => {
    const remote = readFileSync(path.join(root, "docker/desktop/fleet-build-remote.sh"), "utf8");
    const repo = initRepo({
      "docker/desktop/fleet-build-remote.sh": remote,
      "scripts/desktop/fleet-test-analytics.mjs": readFileSync(script, "utf8"),
      "packages/shared/src/analytics/baked.ts": readFileSync(committedBaked, "utf8"),
    });
    const bin = path.join(tempDir(), "bin");
    const logs = tempDir();
    mkdirSync(bin, { recursive: true });
    writeFileSync(
      path.join(bin, "ssh"),
      '#!/usr/bin/env bash\nprintf "%s\\n" "$*" >> "$SSH_LOG"\ncat >> "$SSH_STDIN_LOG" || true\n',
    );
    writeFileSync(
      path.join(bin, "scp"),
      '#!/usr/bin/env bash\nprintf "%s\\n" "$*" >> "$SCP_LOG"\n',
    );
    chmodSync(path.join(bin, "ssh"), 0o755);
    chmodSync(path.join(bin, "scp"), 0o755);
    const baseEnv = cleanEnv({
      PATH: `${bin}:${process.env.PATH ?? ""}`,
      SSH_LOG: path.join(logs, "ssh.log"),
      SSH_STDIN_LOG: path.join(logs, "ssh-stdin.log"),
      SCP_LOG: path.join(logs, "scp.log"),
    });
    const remoteScript = path.join(repo, "docker/desktop/fleet-build-remote.sh");
    const outRoot = path.join(tempDir(), "out");

    const rejected = spawnSync("bash", [remoteScript, "fleet-host", outRoot, "1"], {
      cwd: repo,
      env: {
        ...baseEnv,
        SNAPOTTER_TEST_ANALYTICS_KEY: "phc_fleet_test",
        SNAPOTTER_TEST_ANALYTICS_HOST: "ftp://127.0.0.1:8123",
      },
      encoding: "utf8",
    });
    expect(rejected.status).not.toBe(0);
    expect(rejected.stderr).toContain("SNAPOTTER_TEST_ANALYTICS_HOST");
    expect(existsSync(path.join(logs, "ssh.log"))).toBe(false);

    const accepted = spawnSync("bash", [remoteScript, "fleet-host", outRoot, "1"], {
      cwd: repo,
      env: {
        ...baseEnv,
        SNAPOTTER_TEST_ANALYTICS_KEY: "phc_fleet_test",
        SNAPOTTER_TEST_ANALYTICS_HOST: "http://127.0.0.1:8123",
      },
      encoding: "utf8",
    });
    expect(accepted.status, accepted.stderr).toBe(0);
    expect(accepted.stdout).toContain("building ");
    const sshLog = readFileSync(path.join(logs, "ssh.log"), "utf8");
    expect(sshLog).toContain("fleet-host");
    expect(sshLog).toContain("phc_fleet_test");
    expect(sshLog).toContain("http://127.0.0.1:8123");
    const stdinLog = readFileSync(path.join(logs, "ssh-stdin.log"), "utf8");
    expect(stdinLog).toContain('export SNAPOTTER_TEST_ANALYTICS_KEY="$analytics_key"');
    expect(stdinLog).toContain('export SNAPOTTER_TEST_ANALYTICS_HOST="$analytics_host"');
    expect(readFileSync(path.join(logs, "scp.log"), "utf8")).toContain("src.bundle");
  });
});
