import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { type Bucket, startBuckets } from "../../helpers/desktop-bucket.js";

const root = process.cwd();
const LIB = path.join(root, "scripts/desktop/desktop-release.mjs");
const SIGN = path.join(root, "scripts/desktop/sign-release.sh");
const PUBLISH = path.join(root, "scripts/desktop/r2-publish.sh");
const lib = await import(pathToFileURL(LIB).href);
const PULL = path.join(root, "scripts/desktop/pull-release.sh");
const VERSION = "2.4.0";
const COMMIT = "a".repeat(40);

const made: string[] = [];
function scratch(prefix: string) {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  made.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function releaseDir(version = VERSION) {
  const dir = scratch("so-desktop-pub-");
  for (const name of Object.values(lib.releaseFiles(version)) as string[]) {
    writeFileSync(path.join(dir, name), `bytes of ${name}`);
  }
  const res = spawnSync(
    process.execPath,
    [LIB, "assemble", "--dir", dir, "--version", version, "--target", "production"],
    {
      encoding: "utf8",
    },
  );
  expect(res.status, res.stderr).toBe(0);
  return dir;
}

// One throwaway key pair, shared by the tests and removed at the end.
let keys = "";
let buckets: Awaited<ReturnType<typeof startBuckets>>;
beforeAll(async () => {
  buckets = await startBuckets();
  keys = mkdtempSync(path.join(tmpdir(), "so-desktop-pub-keys-"));
  for (const name of ["current", "next"]) {
    const gen = spawnSync(
      "npx",
      [
        "--yes",
        "@tauri-apps/cli@2.12.4",
        "signer",
        "generate",
        "--ci",
        "--force",
        "--write-keys",
        path.join(keys, `${name}.key`),
      ],
      { encoding: "utf8", env: { ...process.env, CI: "true" } },
    );
    expect(gen.status, gen.stderr).toBe(0);
  }
  const pub = (name: string) => readFileSync(path.join(keys, `${name}.key.pub`), "utf8").trim();
  writeFileSync(
    path.join(keys, "release-keys.json"),
    JSON.stringify({ current: pub("current"), next: pub("next") }),
  );
  return () => {
    buckets.stop();
    rmSync(keys, { recursive: true, force: true });
  };
}, 180_000);

function signRelease(dir: string, version = VERSION) {
  return spawnSync("sh", [SIGN, dir, version, COMMIT], {
    encoding: "utf8",
    env: {
      ...process.env,
      TAURI_SIGNING_PRIVATE_KEY: path.join(keys, "next.key"),
      TAURI_SIGNING_PRIVATE_KEY_PASSWORD: "",
      RELEASE_KEYS: path.join(keys, "release-keys.json"),
    },
  });
}

// Signing takes seconds, so each version is signed once and copied.
const signedOnce = new Map<string, string>();
function signedRelease(version = VERSION) {
  let source = signedOnce.get(version);
  if (!source) {
    const built = releaseDir(version);
    const res = signRelease(built, version);
    expect(res.status, res.stderr).toBe(0);
    source = path.join(keys, `release-${version}`);
    cpSync(built, source, { recursive: true });
    signedOnce.set(version, source);
  }
  const dir = scratch("so-desktop-pub-");
  cpSync(source, dir, { recursive: true });
  return dir;
}

/** An older version as far as the bucket listing can tell. */
function claim(bucket: Bucket, version: string) {
  const dir = path.join(bucket.dir, "desktop", version);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "SHA256SUMS"), "");
}

/** The bucket's aws CLI, except that uploads go nowhere. */
function readOnly(bucket: Bucket) {
  const stub = path.join(scratch("so-desktop-aws-"), "aws");
  const { AWS } = bucket.env;
  writeFileSync(
    stub,
    `#!/bin/sh\nfor last; do :; done\ncase "$last" in s3://*) exit 0 ;; esac\nexec "${AWS}" "$@"\n`,
    { mode: 0o755 },
  );
  return stub;
}

function script(file: string, args: string[], bucket: Bucket, env: Record<string, string> = {}) {
  return spawnSync("bash", [file, ...args], {
    encoding: "utf8",
    env: {
      ...process.env,
      ...bucket.env,
      RELEASE_KEYS: path.join(keys, "release-keys.json"),
      ...env,
    },
  });
}
function publish(stage: string, dir: string, target: string, bucket: Bucket, version = VERSION) {
  return script(PUBLISH, [stage, dir, version, target], bucket);
}
function publishAll(dir: string, bucket: Bucket, version = VERSION) {
  for (const target of ["staging", "production"]) {
    for (const stage of ["files", "live"]) {
      const res = publish(stage, dir, target, bucket, version);
      expect(res.status, res.stderr).toBe(0);
    }
  }
}
const offered = (bucket: Bucket) =>
  JSON.parse(readFileSync(path.join(bucket.dir, "latest.json"), "utf8")).version;

describe("sign-release.sh", () => {
  it("signs the updater bundles, SHA256SUMS and both latest.json files, and checks them against the trusted keys", () => {
    const dir = releaseDir();
    const res = signRelease(dir);
    expect(res.status, res.stderr).toBe(0);
    const files = lib.releaseFiles(VERSION);
    for (const name of [
      files.windows,
      files.appimage,
      files.deb,
      files.macosUpdater,
      "SHA256SUMS",
      "staging/latest.json",
      "production/latest.json",
    ]) {
      expect(existsSync(path.join(dir, `${name}.sig`)), name).toBe(true);
      expect(readFileSync(path.join(dir, `${name}.minisig`), "utf8")).toMatch(
        /^untrusted comment: /,
      );
    }
    expect(existsSync(path.join(dir, `${files.macos}.sig`))).toBe(false);
    // The updater runs with requireSignedVersion: each bundle's signature
    // names the release version in its (signed) trusted comment.
    for (const name of [files.windows, files.appimage, files.deb, files.macosUpdater]) {
      const minisig = readFileSync(path.join(dir, `${name}.minisig`), "utf8");
      expect(minisig, name).toMatch(new RegExp(`^trusted comment: .*\tversion:${VERSION}$`, "m"));
    }
    const latest = (target: string) => readFileSync(path.join(dir, target, "latest.json"), "utf8");
    const production = JSON.parse(latest("production"));
    expect(production.commit).toBe(COMMIT);
    expect(production.platforms["windows-x86_64"].signature).toBe(
      readFileSync(path.join(dir, `${files.windows}.sig`), "utf8").trim(),
    );
    // What staging tests is what production serves, at another address.
    expect(latest("staging").replaceAll("snapotter.com/staging/", "snapotter.com/")).toBe(
      latest("production"),
    );
    // The unsigned one from the build is gone, so nothing can publish it.
    expect(existsSync(path.join(dir, "latest.json"))).toBe(false);
  }, 180_000);

  it("fails when the key isn't one the shells trust", () => {
    const dir = releaseDir();
    const other = scratch("so-desktop-pub-other-");
    writeFileSync(
      path.join(other, "release-keys.json"),
      readFileSync(path.join(keys, "release-keys.json"), "utf8").replace(
        /"next":"[^"]+"/,
        '"next":"x"',
      ),
    );
    const res = spawnSync("sh", [SIGN, dir, VERSION], {
      encoding: "utf8",
      env: {
        ...process.env,
        TAURI_SIGNING_PRIVATE_KEY: path.join(keys, "next.key"),
        TAURI_SIGNING_PRIVATE_KEY_PASSWORD: "",
        RELEASE_KEYS: path.join(other, "release-keys.json"),
      },
    });
    expect(res.status).not.toBe(0);
  }, 180_000);
});

describe("r2-publish.sh", () => {
  it("uploads the version, then the aliases, then latest.json, then prunes, with keys only in the environment", () => {
    const bucket = buckets.create();
    for (const old of ["2.1.0", "2.2.0", "2.3.0"]) claim(bucket, old);
    const dir = signedRelease();
    publishAll(dir, bucket);
    const calls = bucket.calls();
    expect(calls.join("\n")).not.toMatch(/SECRETKEYVALUE|AKIDSECRETVALUE/);
    expect(bucket.callEnv()).toMatch(/^AKIDSECRETVALUE SECRETKEYVALUE when_required$/m);
    for (const line of calls) {
      expect(line).toContain("--endpoint-url https://acct123.r2.cloudflarestorage.com");
    }
    const at = (key: string) => {
      const index = calls.findIndex((line) => line.endsWith(` s3://snapotter-downloads/${key}`));
      expect(index, key).toBeGreaterThan(-1);
      return index;
    };
    const versioned = bucket.puts().filter((key) => /^desktop\/2\.4\.0\/(?!latest)/.test(key));
    expect(versioned).toHaveLength(16);
    expect(versioned[0]).toBe("desktop/2.4.0/SHA256SUMS");
    const order = [
      ...versioned.map(at),
      at("latest/SnapOtter-Setup.exe"),
      at("latest/snapotter_amd64.deb"),
      at("desktop/2.4.0/latest.json"),
      at("latest.json.sig"),
      at("latest.json"),
      at("desktop/2.1.0/"),
    ];
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(calls[at("latest.json")]).toContain("max-age=60");
    expect(calls[at("latest/SnapOtter.dmg")]).toContain("max-age=300");
    expect(calls[at("desktop/2.4.0/SnapOtter-2.4.0.dmg")]).toContain("immutable");
    // Staging can replace a version, so nothing there may be held by a cache.
    expect(calls[at("staging/desktop/2.4.0/SnapOtter-2.4.0.dmg")]).toContain("no-cache");
    expect(calls.filter((line) => line.startsWith("s3 rm "))).toHaveLength(1);
    expect(existsSync(path.join(bucket.dir, "desktop/2.2.0"))).toBe(true);
  }, 180_000);

  it("never replaces a published production version, and takes the same files again", () => {
    const bucket = buckets.create();
    const dir = signedRelease();
    publishAll(dir, bucket);
    publishAll(dir, bucket);
    const other = releaseDir();
    writeFileSync(path.join(other, lib.releaseFiles(VERSION).macos), "a rebuild");
    expect(signRelease(other).status).toBe(0);
    const before = bucket.puts().length;
    const res = publish("files", other, "production", bucket);
    expect(res.status).toBe(1);
    expect(res.stderr).toContain("2.4.0 is already used for other files");
    expect(bucket.puts()).toHaveLength(before);
  }, 180_000);

  it("refuses production files that staging doesn't serve", () => {
    const bucket = buckets.create();
    const res = publish("files", signedRelease(), "production", bucket);
    expect(res.status).toBe(1);
    expect(res.stderr).toContain("/staging/desktop/2.4.0/SHA256SUMS: HTTP 404");
    expect(bucket.puts()).toEqual([]);
  }, 180_000);

  it("refuses an unsigned release for either target", () => {
    const dir = signedRelease();
    rmSync(path.join(dir, "SnapOtter-Setup-2.4.0.exe.sig"));
    for (const target of ["staging", "production"]) {
      const bucket = buckets.create();
      const refused = publish("files", dir, target, bucket);
      expect(refused.status).toBe(1);
      expect(refused.stderr).toContain(
        "SnapOtter-Setup-2.4.0.exe.sig is missing (sign-release.sh)",
      );
      expect(bucket.calls()).toEqual([]);
    }
  }, 180_000);

  it("leaves latest.json alone when the public URL serves something else", () => {
    const bucket = buckets.create();
    const dir = signedRelease();
    for (const target of ["staging", "production"]) {
      expect(publish("files", dir, target, bucket).status).toBe(0);
    }
    writeFileSync(path.join(bucket.dir, "desktop/2.4.0/SnapOtter-2.4.0.dmg"), "damaged");
    const args = ["files", dir, VERSION, "production"];
    const res = script(PUBLISH, args, bucket, { AWS: readOnly(bucket) });
    expect(res.status).not.toBe(0);
    expect(res.stderr).toContain("SnapOtter-2.4.0.dmg serves other bytes than the release");
    expect(existsSync(path.join(bucket.dir, "latest.json"))).toBe(false);
  }, 180_000);

  it("refuses to run without the R2 credentials", () => {
    const bucket = buckets.create();
    const args = ["files", signedRelease(), VERSION, "staging"];
    const res = script(PUBLISH, args, bucket, { R2_ACCOUNT_ID: "" });
    expect(res.status).toBe(1);
    expect(res.stderr).toContain("R2_ACCOUNT_ID is not set");
  }, 180_000);
});

describe("pull-release.sh", () => {
  // The apt half needs gpg and dpkg-deb and is rehearsed in CI, so this stops
  // at apt-repo.sh, which refuses to start without its key.
  const pull = (bucket: Bucket, version: string) =>
    script(PULL, [version, "production"], bucket, { APT_GPG_PRIVATE_KEY: "" });

  it("offers the previous release again and retires the number", () => {
    const bucket = buckets.create();
    publishAll(signedRelease("2.4.0"), bucket, "2.4.0");
    publishAll(signedRelease("2.5.0"), bucket, "2.5.0");
    expect(offered(bucket)).toBe("2.5.0");
    expect(pull(bucket, "2.5.0").stderr).toContain("APT_GPG_PRIVATE_KEY is not set");
    expect(offered(bucket)).toBe("2.4.0");
    expect(readFileSync(path.join(bucket.dir, "latest/SnapOtter.dmg"), "utf8")).toBe(
      "bytes of SnapOtter-2.4.0.dmg",
    );
    const again = publish("files", signedRelease("2.5.0"), "production", bucket, "2.5.0");
    expect(again.status).toBe(1);
    expect(again.stderr).toContain("2.5.0 was pulled; release a higher version");
  }, 180_000);

  it("offers nothing when there is no earlier release, and refuses a version that isn't there", () => {
    const bucket = buckets.create();
    publishAll(signedRelease(), bucket);
    expect(pull(bucket, "2.9.0").stderr).toContain("there is no desktop/2.9.0/ in the bucket");
    expect(offered(bucket)).toBe("2.4.0");
    pull(bucket, "2.4.0");
    expect(existsSync(path.join(bucket.dir, "latest.json"))).toBe(false);
    expect(existsSync(path.join(bucket.dir, "latest/SnapOtter.dmg"))).toBe(false);
  }, 180_000);
});
