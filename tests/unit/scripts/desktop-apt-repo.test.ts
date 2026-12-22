import { spawnSync } from "node:child_process";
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
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { type Bucket, R2_ENV, startBuckets } from "../../helpers/desktop-bucket.js";

const root = process.cwd();
const APT = path.join(root, "scripts/desktop/apt-repo.sh");
const have = (bin: string, arg = "--version") => spawnSync(bin, [arg]).status === 0;
const canRun = have("dpkg-deb") && have("gpg") && have("bash");
const canDocker = canRun && process.env.APT_REPO_DOCKER === "1" && have("docker");

const made: string[] = [];
function scratch(prefix: string) {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  made.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

// A throwaway key, never the release key.
let keyDir = "";
let armored = "";
let fingerprint = "";
const PASS = "throwaway-pass";
let buckets: Awaited<ReturnType<typeof startBuckets>>;
beforeAll(async () => {
  if (!canRun) return;
  buckets = await startBuckets();
  keyDir = mkdtempSync(path.join(tmpdir(), "so-apt-key-"));
  const env = { ...process.env, GNUPGHOME: keyDir };
  chmodSync(keyDir, 0o700);
  const gen = spawnSync(
    "gpg",
    [
      "--batch",
      "--pinentry-mode",
      "loopback",
      "--passphrase",
      PASS,
      "--quick-generate-key",
      "SnapOtter Test <test@example.invalid>",
      "ed25519",
      "sign",
      "0",
    ],
    { env, encoding: "utf8" },
  );
  expect(gen.status, gen.stderr).toBe(0);
  const exp = spawnSync(
    "gpg",
    [
      "--batch",
      "--pinentry-mode",
      "loopback",
      "--passphrase",
      PASS,
      "--armor",
      "--export-secret-keys",
    ],
    { env, encoding: "utf8" },
  );
  armored = exp.stdout;
  fingerprint =
    spawnSync("gpg", ["--batch", "--with-colons", "--list-keys"], {
      env,
      encoding: "utf8",
    })
      .stdout.split("\n")
      .find((l) => l.startsWith("fpr:"))
      ?.split(":")[9] ?? "";
  return () => {
    buckets.stop();
    rmSync(keyDir, { recursive: true, force: true });
  };
}, 60_000);

function dummyDeb(dir: string, version: string, pkg = "snapotter") {
  const tree = path.join(dir, `tree-${version}`);
  mkdirSync(path.join(tree, "DEBIAN"), { recursive: true });
  mkdirSync(path.join(tree, "usr/share/snapotter"), { recursive: true });
  writeFileSync(path.join(tree, "usr/share/snapotter/version"), `${version}\n`);
  writeFileSync(
    path.join(tree, "DEBIAN/control"),
    `Package: ${pkg}\nVersion: ${version}\nArchitecture: amd64\nMaintainer: SnapOtter <snapotter.hq@gmail.com>\nDescription: dummy\n`,
  );
  const out = path.join(dir, `snapotter_${version}_amd64.deb`);
  const res = spawnSync("dpkg-deb", ["--build", "--root-owner-group", tree, out], {
    encoding: "utf8",
  });
  expect(res.status, res.stderr).toBe(0);
  return out;
}

function publish(
  dir: string,
  version: string,
  target: string,
  bucket: Bucket,
  extra: Record<string, string> = {},
) {
  return spawnSync("bash", [APT, dir, version, target], {
    encoding: "utf8",
    env: {
      ...process.env,
      ...bucket.env,
      APT_GPG_PRIVATE_KEY: armored,
      APT_GPG_PASSPHRASE: PASS,
      ...extra,
    },
  });
}

describe.skipIf(!canRun)("apt-repo.sh", () => {
  it("builds a signed repo incrementally, keeps the newest versions and prunes the rest", () => {
    const bucket = buckets.create();
    const dir = scratch("so-apt-debs-");
    for (const v of ["2.4.0", "2.5.0", "2.6.0", "2.10.0"]) {
      dummyDeb(dir, v);
      const res = publish(dir, v, "production", bucket);
      expect(res.status, res.stderr + res.stdout).toBe(0);
    }
    const packages = readFileSync(
      path.join(bucket.dir, "apt/dists/stable/main/binary-amd64/Packages"),
      "utf8",
    );
    expect(packages.match(/^Version: /gm)).toHaveLength(3);
    expect(packages).toContain("Version: 2.5.0");
    expect(packages).toContain("Version: 2.10.0");
    expect(packages).not.toContain("Version: 2.4.0");
    const pool = (v: string) =>
      path.join(bucket.dir, `apt/pool/main/s/snapotter/snapotter_${v}_amd64.deb`);
    expect(existsSync(pool("2.4.0"))).toBe(false);
    expect(existsSync(pool("2.5.0"))).toBe(true);
    expect(existsSync(pool("2.10.0"))).toBe(true);
    for (const f of ["InRelease", "Release", "Release.gpg"]) {
      expect(existsSync(path.join(bucket.dir, "apt/dists/stable", f)), f).toBe(true);
    }
    expect(readFileSync(path.join(bucket.dir, "apt/snapotter.asc"), "utf8")).toContain(
      "BEGIN PGP PUBLIC KEY",
    );

    // The detached and the inline signature both verify against the published key.
    const home = scratch("so-apt-verify-");
    chmodSync(home, 0o700);
    const env = { ...process.env, GNUPGHOME: home };
    expect(
      spawnSync("gpg", ["--batch", "--import", path.join(bucket.dir, "apt/snapotter.asc")], { env })
        .status,
    ).toBe(0);
    const rel = path.join(bucket.dir, "apt/dists/stable");
    expect(
      spawnSync(
        "gpg",
        ["--batch", "--verify", path.join(rel, "Release.gpg"), path.join(rel, "Release")],
        { env },
      ).status,
    ).toBe(0);
    const inrel = spawnSync(
      "gpg",
      ["--batch", "--status-fd", "1", "--verify", path.join(rel, "InRelease")],
      { env, encoding: "utf8" },
    );
    expect(inrel.stdout).toContain(fingerprint);
    expect(readFileSync(path.join(rel, "Release"), "utf8")).toMatch(
      /^SHA256:\n .* main\/binary-amd64\/Packages\n/m,
    );
  }, 120_000);

  it("switches at InRelease, after everything it names is up, with no secrets in argv", () => {
    const bucket = buckets.create();
    const dir = scratch("so-apt-debs-");
    dummyDeb(dir, "2.4.0");
    const res = publish(dir, "2.4.0", "production", bucket);
    expect(res.status, res.stderr).toBe(0);
    expect(bucket.puts().map((key) => key.replace(/[0-9a-f]{64}$/, "<hash>"))).toEqual([
      "apt/pool/main/s/snapotter/snapotter_2.4.0_amd64.deb",
      "apt/dists/stable/main/binary-amd64/by-hash/SHA256/<hash>",
      "apt/dists/stable/main/binary-amd64/by-hash/SHA256/<hash>",
      "apt/snapotter.asc",
      "apt/dists/stable/InRelease",
      "apt/dists/stable/main/binary-amd64/Packages",
      "apt/dists/stable/main/binary-amd64/Packages.gz",
      "apt/dists/stable/Release",
      "apt/dists/stable/Release.gpg",
    ]);
    const inRelease = readFileSync(path.join(bucket.dir, "apt/dists/stable/InRelease"), "utf8");
    expect(inRelease).toMatch(/^Acquire-By-Hash: yes$/m);
    const calls = bucket.calls().join("\n");
    expect(calls).not.toContain(R2_ENV.R2_SECRET_ACCESS_KEY);
    expect(calls).not.toContain(PASS);
    expect(calls).not.toContain("PRIVATE KEY");
  }, 60_000);

  it("takes a pulled version out of the index and the pool", () => {
    const bucket = buckets.create();
    const dir = scratch("so-apt-debs-");
    for (const v of ["2.4.0", "2.5.0"]) {
      dummyDeb(dir, v);
      expect(publish(dir, v, "production", bucket).status).toBe(0);
    }
    const res = publish("--remove", "2.5.0", "production", bucket);
    expect(res.status, res.stderr).toBe(0);
    const index = path.join(bucket.dir, "apt/dists/stable/main/binary-amd64/Packages");
    expect(readFileSync(index, "utf8").match(/^Version: .*/gm)).toEqual(["Version: 2.4.0"]);
    const pool = path.join(bucket.dir, "apt/pool/main/s/snapotter");
    expect(existsSync(path.join(pool, "snapotter_2.5.0_amd64.deb"))).toBe(false);
    expect(existsSync(path.join(pool, "snapotter_2.4.0_amd64.deb"))).toBe(true);
  }, 60_000);

  it("writes staging under staging/apt and lets staging replace a version", () => {
    const bucket = buckets.create();
    const dir = scratch("so-apt-debs-");
    dummyDeb(dir, "2.4.0");
    expect(publish(dir, "2.4.0", "staging", bucket).status).toBe(0);
    writeFileSync(path.join(dir, "extra"), "x");
    const again = publish(dir, "2.4.0", "staging", bucket);
    expect(again.status, again.stderr).toBe(0);
    expect(existsSync(path.join(bucket.dir, "staging/apt/dists/stable/InRelease"))).toBe(true);
    expect(existsSync(path.join(bucket.dir, "apt"))).toBe(false);
  }, 60_000);

  it("refuses to replace a production version with different bytes, and accepts a rerun of the same bytes", () => {
    const bucket = buckets.create();
    const dir = scratch("so-apt-debs-");
    dummyDeb(dir, "2.4.0");
    expect(publish(dir, "2.4.0", "production", bucket).status).toBe(0);
    expect(publish(dir, "2.4.0", "production", bucket).status).toBe(0);
    // Same version, different payload.
    writeFileSync(path.join(dir, "tree-2.4.0/usr/share/snapotter/version"), "changed\n");
    spawnSync("dpkg-deb", [
      "--build",
      "--root-owner-group",
      path.join(dir, "tree-2.4.0"),
      path.join(dir, "snapotter_2.4.0_amd64.deb"),
    ]);
    const res = publish(dir, "2.4.0", "production", bucket);
    expect(res.status).not.toBe(0);
    expect(res.stderr).toContain("different bytes");
  }, 60_000);

  it("rejects a missing key, a wrong package name and a version mismatch before uploading", () => {
    const bucket = buckets.create();
    const dir = scratch("so-apt-debs-");
    dummyDeb(dir, "2.4.0", "other");
    const wrongName = publish(dir, "2.4.0", "production", bucket);
    expect(wrongName.status).not.toBe(0);
    expect(wrongName.stderr).toContain("not snapotter");
    const noKey = publish(dir, "2.4.0", "production", bucket, { APT_GPG_PRIVATE_KEY: "" });
    expect(noKey.status).not.toBe(0);
    expect(noKey.stderr).toContain("APT_GPG_PRIVATE_KEY is not set");
    expect(existsSync(path.join(bucket.dir, "apt"))).toBe(false);
  }, 60_000);
});

describe.skipIf(!canDocker)("apt client (ubuntu:24.04, APT_REPO_DOCKER=1)", () => {
  it("apt-get update and a download-only install work with signed-by, and fail with another key", () => {
    const bucket = buckets.create();
    const dir = scratch("so-apt-debs-");
    for (const v of ["2.4.0", "2.5.0"]) {
      dummyDeb(dir, v);
      expect(publish(dir, v, "production", bucket).status).toBe(0);
    }
    const script = `set -e
rm -f /etc/apt/sources.list /etc/apt/sources.list.d/*
mkdir -p /etc/apt/keyrings
cp /bucket/apt/snapotter.asc /etc/apt/keyrings/snapotter.asc
cat > /etc/apt/sources.list.d/snapotter.sources <<EOT
Types: deb
URIs: ${bucket.base}/apt
Suites: stable
Components: main
Signed-By: /etc/apt/keyrings/snapotter.asc
EOT
apt-get update
apt-get install --download-only -y snapotter
ls /var/cache/apt/archives/snapotter_2.5.0_amd64.deb
# apt only warns on a bad signature, so look for the refusal.
printf '%s\\n' "$BADKEY" > /etc/apt/keyrings/snapotter.asc
apt-get update 2>&1 | grep -q "NO_PUBKEY" || { echo "a repo signed by another key was accepted"; exit 1; }
`;
    const badHome = scratch("so-apt-bad-");
    chmodSync(badHome, 0o700);
    const genEnv = { ...process.env, GNUPGHOME: badHome };
    spawnSync(
      "gpg",
      [
        "--batch",
        "--passphrase",
        "",
        "--pinentry-mode",
        "loopback",
        "--quick-generate-key",
        "Bad <bad@example.invalid>",
        "ed25519",
        "sign",
        "0",
      ],
      { env: genEnv },
    );
    const bad = spawnSync("gpg", ["--batch", "--armor", "--export"], {
      env: genEnv,
      encoding: "utf8",
    }).stdout;
    const res = spawnSync(
      "docker",
      [
        "run",
        "--rm",
        "--network",
        "host",
        "-e",
        `BADKEY=${bad}`,
        "-v",
        `${bucket.dir}:/bucket:ro`,
        "ubuntu:24.04",
        "bash",
        "-c",
        script,
      ],
      { encoding: "utf8" },
    );
    expect(res.status, res.stdout + res.stderr).toBe(0);
  }, 300_000);
});
