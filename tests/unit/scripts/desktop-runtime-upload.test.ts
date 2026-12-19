import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const root = process.cwd();
const UPLOAD = path.join(root, "docker/desktop/upload-runtime.py");
const lib = await import(
  pathToFileURL(path.join(root, "scripts/desktop/runtime-manifest.mjs")).href
);
const hasPython = spawnSync("python3", ["--version"]).status === 0;
const RV = "2.4.0-r1";
const made: string[] = [];
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

async function versionDir(folder = RV) {
  const base = mkdtempSync(path.join(tmpdir(), "so-desktop-upload-"));
  made.push(base);
  const dir = path.join(base, folder);
  mkdirSync(dir);
  const parts = [];
  for (const [platform, roles] of Object.entries(lib.PLATFORM_ROLES) as [string, string[]][]) {
    const artifacts = [];
    for (const role of roles) {
      writeFileSync(path.join(dir, lib.artifactFile(RV, platform, role)), randomBytes(512));
      artifacts.push(
        await lib.artifactEntry(dir, RV, platform, role, 1024, 1024, `sha256:${"d".repeat(64)}`),
      );
    }
    parts.push({ platform, runtime_version: RV, pg_major: 17, artifacts });
  }
  const manifest = lib.buildManifest({
    parts,
    imageVersion: "2.4.0",
    revision: 1,
    image: "docker.io/snapotter/snapotter",
    imageIndexDigest: `sha256:${"e".repeat(64)}`,
    minShellVersion: "0.1.0",
    builtAt: "2026-11-12T03:00:00Z",
    sourceRevision: "0".repeat(40),
  });
  writeFileSync(path.join(dir, "runtime-manifest.json"), lib.serializeManifest(manifest));
  writeFileSync(path.join(dir, "runtime-manifest.json.sig"), "c2ln\n");
  writeFileSync(path.join(dir, "test-public-key.txt"), "not uploaded\n");
  return { dir, manifest };
}

function check(dir: string) {
  return spawnSync("python3", ["-I", UPLOAD, "--check-only", dir], { encoding: "utf8" });
}

describe.skipIf(!hasPython)("upload-runtime.py --check-only", () => {
  it("accepts a directory that matches its manifest and lists only what ships", async () => {
    const { dir } = await versionDir();
    const res = check(dir);
    expect(res.status, res.stderr).toBe(0);
    expect(res.stdout).toContain("upload set ok: 2.4.0-r1, 6 files");
    expect(res.stdout).not.toContain("test-public-key.txt");
  });

  it("refuses a missing artifact", async () => {
    const { dir, manifest } = await versionDir();
    rmSync(path.join(dir, manifest.artifacts[2].file));
    const res = check(dir);
    expect(res.status).not.toBe(0);
    expect(res.stderr).toContain(`missing ${manifest.artifacts[2].file}`);
  });

  it("refuses an artifact whose bytes changed after the manifest was built", async () => {
    const { dir, manifest } = await versionDir();
    writeFileSync(path.join(dir, manifest.artifacts[0].file), randomBytes(512));
    const res = check(dir);
    expect(res.status).not.toBe(0);
    expect(res.stderr).toContain(`${manifest.artifacts[0].file} does not match the manifest`);
  });

  it("refuses a manifest without its signature", async () => {
    const { dir } = await versionDir();
    rmSync(path.join(dir, "runtime-manifest.json.sig"));
    const res = check(dir);
    expect(res.status).not.toBe(0);
    expect(res.stderr).toContain("missing runtime-manifest.json.sig");
  });

  it("refuses a manifest that belongs to another directory", async () => {
    const { dir } = await versionDir("2.4.0-r9");
    const res = check(dir);
    expect(res.status).not.toBe(0);
    expect(res.stderr).toContain("the manifest is for 2.4.0-r1, not 2.4.0-r9");
  });
});

// A stand-in aws CLI: logs each call and answers the existence listing.
function stubAws(keyCount: string) {
  const base = mkdtempSync(path.join(tmpdir(), "so-desktop-aws-"));
  made.push(base);
  const log = path.join(base, "calls.log");
  const stub = path.join(base, "aws");
  writeFileSync(
    stub,
    `#!/bin/sh
printf '%s\\n' "$*" >> "${log}"
printf 'KEY=%s SECRET=%s\\n' "$AWS_ACCESS_KEY_ID" "$AWS_SECRET_ACCESS_KEY" >> "${log}.env"
case "$2" in list-objects-v2) echo ${keyCount} ;; esac
`,
  );
  chmodSync(stub, 0o755);
  return { stub, log };
}

function publish(dir: string, stub: string, env: Record<string, string> = {}) {
  return spawnSync("python3", ["-I", UPLOAD, dir], {
    encoding: "utf8",
    env: {
      PATH: process.env.PATH ?? "",
      AWS: stub,
      R2_ACCOUNT_ID: "acct",
      R2_ACCESS_KEY_ID: "key-id",
      R2_SECRET_ACCESS_KEY: "secret-value",
      R2_BUCKET: "bucket",
      ...env,
    },
  });
}

const calls = (log: string) => readFileSync(log, "utf8").trim().split("\n");

describe.skipIf(!hasPython)("upload-runtime.py to R2", () => {
  it("checks the version is absent, uploads artifacts first and the manifest last, all immutable", async () => {
    const { dir, manifest } = await versionDir();
    const { stub, log } = stubAws("0");
    const res = publish(dir, stub);
    expect(res.status, res.stderr).toBe(0);
    const lines = calls(log);
    expect(lines[0]).toContain("s3api list-objects-v2");
    expect(lines[0]).toContain("--endpoint-url https://acct.r2.cloudflarestorage.com");
    expect(lines[0]).toContain(`--prefix runtime/${RV}/`);
    const puts = lines.slice(1);
    expect(puts).toHaveLength(manifest.artifacts.length + 2);
    for (const line of puts) {
      expect(line).toContain("s3 cp");
      expect(line).toContain("--cache-control public, max-age=31536000, immutable");
    }
    expect(puts.at(-2)).toContain(`s3://bucket/runtime/${RV}/runtime-manifest.json.sig`);
    expect(puts.at(-1)).toContain(`s3://bucket/runtime/${RV}/runtime-manifest.json`);
    expect(puts.at(-1)).not.toContain(".sig");
    expect(puts[0]).toContain(`s3://bucket/runtime/${RV}/${manifest.artifacts[0].file}`);
  });

  it("passes the credentials as AWS_* variables, never argv", async () => {
    const { dir } = await versionDir();
    const { stub, log } = stubAws("0");
    expect(publish(dir, stub).status).toBe(0);
    expect(readFileSync(log, "utf8")).not.toContain("secret-value");
    expect(readFileSync(`${log}.env`, "utf8")).toContain("KEY=key-id SECRET=secret-value");
  });

  it("refuses to replace a version that already exists and uploads nothing", async () => {
    const { dir } = await versionDir();
    const { stub, log } = stubAws("1");
    const res = publish(dir, stub);
    expect(res.status).not.toBe(0);
    expect(res.stderr).toContain(`${RV} already exists`);
    expect(calls(log)).toHaveLength(1);
  });

  it("refuses without credentials before calling aws", async () => {
    const { dir } = await versionDir();
    const { stub, log } = stubAws("0");
    const res = publish(dir, stub, { R2_SECRET_ACCESS_KEY: "" });
    expect(res.status).not.toBe(0);
    expect(res.stderr).toContain("R2_SECRET_ACCESS_KEY is not set");
    expect(() => readFileSync(log)).toThrow();
  });
});
