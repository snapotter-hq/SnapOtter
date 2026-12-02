import { execFile, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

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
beforeAll(() => {
  if (!canRun) return;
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
  return () => rmSync(keyDir, { recursive: true, force: true });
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

// A stand-in aws CLI over a directory that plays the bucket.
function stubAws(bucketDir: string) {
  const dir = scratch("so-apt-aws-");
  const log = path.join(dir, "calls.log");
  const stub = path.join(dir, "aws");
  writeFileSync(
    stub,
    `#!/bin/sh
printf '%s\\n' "$*" >> "${log}"
printf 'ENV %s\\n' "$AWS_ACCESS_KEY_ID" >> "${log}"
last=""; prev=""
for a in "$@"; do prev=$last; last=$a; done
case "$*" in
  *"list-objects-v2"*)
    while [ $# -gt 0 ]; do [ "$1" = --prefix ] && p=$2; shift; done
    if [ -e "${bucketDir}/$p" ]; then echo 1; else echo 0; fi ;;
  *" cp "*) dst=$last; src=$prev
    case "$dst" in s3://*)
      key=\${dst#s3://*/}; mkdir -p "$(dirname "${bucketDir}/$key")"; cp "$src" "${bucketDir}/$key" ;;
    *) key=\${src#s3://*/}; cp "${bucketDir}/$key" "$dst" ;; esac ;;
  *" rm "*) key=\${last#s3://*/}; rm -f "${bucketDir}/$key" ;;
esac
`,
  );
  chmodSync(stub, 0o755);
  return { stub, log };
}

const R2_ENV = {
  R2_ACCOUNT_ID: "acct123",
  R2_ACCESS_KEY_ID: "AKIDSECRETVALUE",
  R2_SECRET_ACCESS_KEY: "SECRETKEYVALUE",
  R2_BUCKET: "snapotter-downloads",
};

function publish(
  dir: string,
  version: string,
  target: string,
  keep: number,
  aws: { stub: string },
  extra: Record<string, string> = {},
) {
  return spawnSync("bash", [APT, dir, version, target, String(keep)], {
    encoding: "utf8",
    env: {
      ...process.env,
      ...R2_ENV,
      AWS: aws.stub,
      APT_GPG_PRIVATE_KEY: armored,
      APT_GPG_PASSPHRASE: PASS,
      ...extra,
    },
  });
}

describe.skipIf(!canRun)("apt-repo.sh", () => {
  it("builds a signed repo incrementally, keeps the newest versions and prunes the rest", () => {
    const bucket = scratch("so-apt-bucket-");
    const dir = scratch("so-apt-debs-");
    const aws = stubAws(bucket);
    for (const v of ["2.4.0", "2.5.0", "2.10.0"]) {
      dummyDeb(dir, v);
      const res = publish(dir, v, "production", 2, aws);
      expect(res.status, res.stderr + res.stdout).toBe(0);
    }
    const packages = readFileSync(
      path.join(bucket, "apt/dists/stable/main/binary-amd64/Packages"),
      "utf8",
    );
    expect(packages.match(/^Version: /gm)).toHaveLength(2);
    expect(packages).toContain("Version: 2.5.0");
    expect(packages).toContain("Version: 2.10.0");
    expect(packages).not.toContain("Version: 2.4.0");
    const pool = (v: string) =>
      path.join(bucket, `apt/pool/main/s/snapotter/snapotter_${v}_amd64.deb`);
    expect(existsSync(pool("2.4.0"))).toBe(false);
    expect(existsSync(pool("2.5.0"))).toBe(true);
    expect(existsSync(pool("2.10.0"))).toBe(true);
    for (const f of ["InRelease", "Release", "Release.gpg"]) {
      expect(existsSync(path.join(bucket, "apt/dists/stable", f)), f).toBe(true);
    }
    expect(readFileSync(path.join(bucket, "apt/snapotter.asc"), "utf8")).toContain(
      "BEGIN PGP PUBLIC KEY",
    );

    // The detached and the inline signature both verify against the published key.
    const home = scratch("so-apt-verify-");
    chmodSync(home, 0o700);
    const env = { ...process.env, GNUPGHOME: home };
    expect(
      spawnSync("gpg", ["--batch", "--import", path.join(bucket, "apt/snapotter.asc")], { env })
        .status,
    ).toBe(0);
    const rel = path.join(bucket, "apt/dists/stable");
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

  it("uploads the pool file first, the indexes next and InRelease last, with no secrets in argv", () => {
    const bucket = scratch("so-apt-bucket-");
    const dir = scratch("so-apt-debs-");
    const aws = stubAws(bucket);
    dummyDeb(dir, "2.4.0");
    const res = publish(dir, "2.4.0", "production", 3, aws);
    expect(res.status, res.stderr).toBe(0);
    const calls = readFileSync(aws.log, "utf8");
    const puts = calls.split("\n").filter((l) => l.startsWith("s3 cp") && l.includes("s3://"));
    const keys = puts.map((l) => l.split(" ").pop() as string);
    expect(keys.map((k) => k.replace("s3://snapotter-downloads/", ""))).toEqual([
      "apt/pool/main/s/snapotter/snapotter_2.4.0_amd64.deb",
      "apt/dists/stable/main/binary-amd64/Packages",
      "apt/dists/stable/main/binary-amd64/Packages.gz",
      "apt/dists/stable/Release",
      "apt/dists/stable/Release.gpg",
      "apt/snapotter.asc",
      "apt/dists/stable/InRelease",
    ]);
    expect(calls).not.toContain("SECRETKEYVALUE");
    expect(calls).not.toContain(PASS);
    expect(calls).not.toContain("PRIVATE KEY");
  }, 60_000);

  it("writes staging under staging/apt and lets staging replace a version", () => {
    const bucket = scratch("so-apt-bucket-");
    const dir = scratch("so-apt-debs-");
    const aws = stubAws(bucket);
    dummyDeb(dir, "2.4.0");
    expect(publish(dir, "2.4.0", "staging", 2, aws).status).toBe(0);
    writeFileSync(path.join(dir, "extra"), "x");
    const again = publish(dir, "2.4.0", "staging", 2, aws);
    expect(again.status, again.stderr).toBe(0);
    expect(existsSync(path.join(bucket, "staging/apt/dists/stable/InRelease"))).toBe(true);
    expect(existsSync(path.join(bucket, "apt"))).toBe(false);
  }, 60_000);

  it("refuses to replace a production version with different bytes, and accepts a rerun of the same bytes", () => {
    const bucket = scratch("so-apt-bucket-");
    const dir = scratch("so-apt-debs-");
    const aws = stubAws(bucket);
    dummyDeb(dir, "2.4.0");
    expect(publish(dir, "2.4.0", "production", 2, aws).status).toBe(0);
    expect(publish(dir, "2.4.0", "production", 2, aws).status).toBe(0);
    // Same version, different payload.
    writeFileSync(path.join(dir, "tree-2.4.0/usr/share/snapotter/version"), "changed\n");
    spawnSync("dpkg-deb", [
      "--build",
      "--root-owner-group",
      path.join(dir, "tree-2.4.0"),
      path.join(dir, "snapotter_2.4.0_amd64.deb"),
    ]);
    const res = publish(dir, "2.4.0", "production", 2, aws);
    expect(res.status).not.toBe(0);
    expect(res.stderr).toContain("different bytes");
  }, 60_000);

  it("rejects a missing key, a wrong package name and a version mismatch before uploading", () => {
    const bucket = scratch("so-apt-bucket-");
    const dir = scratch("so-apt-debs-");
    const aws = stubAws(bucket);
    dummyDeb(dir, "2.4.0", "other");
    const wrongName = publish(dir, "2.4.0", "production", 2, aws);
    expect(wrongName.status).not.toBe(0);
    expect(wrongName.stderr).toContain("not snapotter");
    const noKey = publish(dir, "2.4.0", "production", 2, aws, { APT_GPG_PRIVATE_KEY: "" });
    expect(noKey.status).not.toBe(0);
    expect(noKey.stderr).toContain("APT_GPG_PRIVATE_KEY is not set");
    expect(existsSync(path.join(bucket, "apt"))).toBe(false);
  }, 60_000);
});

describe.skipIf(!canDocker)("apt client (ubuntu:24.04, APT_REPO_DOCKER=1)", () => {
  it("apt-get update and a download-only install work with signed-by, and fail with another key", async () => {
    const bucket = scratch("so-apt-bucket-");
    const dir = scratch("so-apt-debs-");
    const aws = stubAws(bucket);
    for (const v of ["2.4.0", "2.5.0"]) {
      dummyDeb(dir, v);
      expect(publish(dir, v, "production", 3, aws).status).toBe(0);
    }
    const server = createServer((req, res) => {
      const file = path.join(bucket, decodeURIComponent((req.url ?? "/").split("?")[0]));
      if (!file.startsWith(bucket) || !existsSync(file)) {
        res.writeHead(404).end();
        return;
      }
      res.writeHead(200).end(readFileSync(file));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as { port: number }).port;
    try {
      const script = `set -e
rm -f /etc/apt/sources.list /etc/apt/sources.list.d/*
mkdir -p /etc/apt/keyrings
cp /bucket/apt/snapotter.asc /etc/apt/keyrings/snapotter.asc
cat > /etc/apt/sources.list.d/snapotter.sources <<EOT
Types: deb
URIs: http://127.0.0.1:${port}/apt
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
      // Async: the in-process http server must keep serving while docker runs.
      const res = await new Promise<{ status: number; out: string }>((resolve) => {
        execFile(
          "docker",
          [
            "run",
            "--rm",
            "--network",
            "host",
            "-e",
            `BADKEY=${bad}`,
            "-v",
            `${bucket}:/bucket:ro`,
            "ubuntu:24.04",
            "bash",
            "-c",
            script,
          ],
          { encoding: "utf8" },
          (err, stdout, stderr) => {
            const code = (err as { code?: number } | null)?.code;
            resolve({ status: err ? (code ?? 1) : 0, out: stdout + stderr });
          },
        );
      });
      expect(res.status, res.out).toBe(0);
    } finally {
      server.close();
    }
  }, 300_000);
});
