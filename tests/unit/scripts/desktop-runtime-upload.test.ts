import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { type Bucket, startBuckets } from "../../helpers/desktop-bucket.js";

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

let buckets: Awaited<ReturnType<typeof startBuckets>>;
beforeAll(async () => {
  buckets = await startBuckets();
});
afterAll(() => buckets.stop());

function publish(dir: string, bucket: Bucket, env: Record<string, string> = {}) {
  return spawnSync("python3", ["-I", UPLOAD, dir], {
    encoding: "utf8",
    // HOME because a version manager's python3 shim looks itself up there.
    env: {
      PATH: process.env.PATH ?? "",
      HOME: process.env.HOME ?? "",
      ...bucket.env,
      ...env,
    },
  });
}

describe.skipIf(!hasPython)("upload-runtime.py to R2", () => {
  it("checks the version is absent, uploads artifacts first and the manifest last, all immutable", async () => {
    const { dir, manifest } = await versionDir();
    const bucket = buckets.create();
    const res = publish(dir, bucket);
    expect(res.status, res.stderr).toBe(0);
    const [listing, ...puts] = bucket.calls();
    expect(listing).toContain("s3api list-objects-v2");
    expect(listing).toContain("--endpoint-url https://acct123.r2.cloudflarestorage.com");
    expect(listing).toContain(`--prefix runtime/${RV}/`);
    for (const line of puts) {
      expect(line).toContain("--cache-control public, max-age=31536000, immutable");
    }
    expect(bucket.puts()).toEqual(
      [
        ...manifest.artifacts.map((artifact: { file: string }) => artifact.file),
        "runtime-manifest.json.sig",
        "runtime-manifest.json",
      ].map((name) => `runtime/${RV}/${name}`),
    );
  });

  it("passes the credentials as AWS_* variables, never argv", async () => {
    const { dir } = await versionDir();
    const bucket = buckets.create();
    expect(publish(dir, bucket).status).toBe(0);
    expect(bucket.calls().join("\n")).not.toContain("SECRETKEYVALUE");
    expect(bucket.callEnv()).toContain("AKIDSECRETVALUE SECRETKEYVALUE");
  });

  it("refuses to replace a version, and takes the same one again as finished", async () => {
    const { dir } = await versionDir();
    const bucket = buckets.create();
    expect(publish(dir, bucket).status).toBe(0);
    const before = bucket.puts();
    const again = publish(dir, bucket);
    expect(again.status, again.stderr).toBe(0);
    expect(again.stdout).toContain(`${RV} is already uploaded with this manifest`);
    const other = publish((await versionDir()).dir, bucket);
    expect(other.status).not.toBe(0);
    expect(other.stderr).toContain(`${RV} already exists`);
    expect(bucket.puts()).toEqual(before);
  });

  it("finishes an upload that stopped before its manifest", async () => {
    const { dir, manifest } = await versionDir();
    const bucket = buckets.create();
    const stored = path.join(bucket.dir, "runtime", RV);
    mkdirSync(stored, { recursive: true });
    writeFileSync(path.join(stored, manifest.artifacts[0].file), "half of another build");
    const res = publish(dir, bucket);
    expect(res.status, res.stderr).toBe(0);
    expect(readFileSync(path.join(stored, manifest.artifacts[0].file))).toEqual(
      readFileSync(path.join(dir, manifest.artifacts[0].file)),
    );
  });

  it("never publishes the manifest when an artifact doesn't come back the same", async () => {
    const { dir } = await versionDir();
    const bucket = buckets.create();
    const elsewhere = buckets.create();
    expect(publish((await versionDir()).dir, elsewhere).status).toBe(0);
    const res = publish(dir, bucket, {
      SNAPOTTER_RUNTIME_BASE: elsewhere.env.SNAPOTTER_RUNTIME_BASE,
    });
    expect(res.status).not.toBe(0);
    expect(res.stderr).toContain("serves other bytes than this build");
    expect(bucket.puts().join()).not.toContain("runtime-manifest.json");
  });

  it("refuses without credentials before calling aws", async () => {
    const { dir } = await versionDir();
    const bucket = buckets.create();
    const res = publish(dir, bucket, { R2_SECRET_ACCESS_KEY: "" });
    expect(res.status).not.toBe(0);
    expect(res.stderr).toContain("R2_SECRET_ACCESS_KEY is not set");
    expect(bucket.calls()).toEqual([]);
  });
});
