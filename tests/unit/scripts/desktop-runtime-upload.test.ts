import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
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
