import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

const root = process.cwd();
const LIB = path.join(root, "scripts/desktop/desktop-release.mjs");
const SIGN = path.join(root, "scripts/desktop/sign-release.sh");
const PUBLISH = path.join(root, "scripts/desktop/r2-publish.sh");
const lib = await import(pathToFileURL(LIB).href);
const VERSION = "2.4.0";

const made: string[] = [];
function scratch(prefix: string) {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  made.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function releaseDir() {
  const dir = scratch("so-desktop-pub-");
  for (const name of Object.values(lib.releaseFiles(VERSION)) as string[]) {
    writeFileSync(path.join(dir, name), `bytes of ${name}`);
  }
  const res = spawnSync(
    process.execPath,
    [LIB, "assemble", "--dir", dir, "--version", VERSION, "--target", "production"],
    {
      encoding: "utf8",
    },
  );
  expect(res.status, res.stderr).toBe(0);
  return dir;
}

// One throwaway key pair, shared by the tests and removed at the end.
let keys = "";
beforeAll(() => {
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
  return () => rmSync(keys, { recursive: true, force: true });
}, 180_000);

function signRelease(dir: string, target = "production") {
  return spawnSync("sh", [SIGN, dir, VERSION, target], {
    encoding: "utf8",
    env: {
      ...process.env,
      TAURI_SIGNING_PRIVATE_KEY: path.join(keys, "next.key"),
      TAURI_SIGNING_PRIVATE_KEY_PASSWORD: "",
      RELEASE_KEYS: path.join(keys, "release-keys.json"),
    },
  });
}

// A stand-in aws CLI: logs each call and answers the two listings.
function stubAws(existing: string, prefixes: string) {
  const dir = scratch("so-desktop-aws-");
  const log = path.join(dir, "calls.log");
  const stub = path.join(dir, "aws");
  writeFileSync(
    stub,
    `#!/bin/sh
printf '%s\\n' "$*" >> "${log}"
printf 'ENV %s %s\\n' "$AWS_ACCESS_KEY_ID" "$AWS_REQUEST_CHECKSUM_CALCULATION" >> "${log}"
case "$*" in
  *"--query KeyCount"*) echo "${existing}" ;;
  *"CommonPrefixes"*) printf '%s\\n' "${prefixes}" ;;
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

function publish(dir: string, target: string, aws: { stub: string }) {
  return spawnSync("bash", [PUBLISH, dir, VERSION, target, "2"], {
    encoding: "utf8",
    env: { ...process.env, ...R2_ENV, AWS: aws.stub },
  });
}

describe("sign-release.sh", () => {
  it("signs the updater bundles, SHA256SUMS and latest.json, and checks them against the trusted keys", () => {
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
      "latest.json",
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
    const latest = JSON.parse(readFileSync(path.join(dir, "latest.json"), "utf8"));
    expect(latest.platforms["windows-x86_64"].signature).toBe(
      readFileSync(path.join(dir, `${files.windows}.sig`), "utf8").trim(),
    );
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
    const res = spawnSync("sh", [SIGN, dir, VERSION, "production"], {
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
    const dir = releaseDir();
    expect(signRelease(dir).status).toBe(0);
    const aws = stubAws("0", "desktop/2.2.0/\tdesktop/2.3.0/\tdesktop/2.4.0/");
    const res = publish(dir, "production", aws);
    expect(res.status, res.stderr).toBe(0);
    const calls = readFileSync(aws.log, "utf8").split("\n");
    const commands = calls.filter((line) => line && !line.startsWith("ENV "));
    expect(calls.join("\n")).not.toMatch(/SECRETKEYVALUE/);
    expect(commands.join("\n")).not.toMatch(/AKIDSECRETVALUE/);
    expect(calls).toContain("ENV AKIDSECRETVALUE when_required");
    for (const line of commands) {
      expect(line).toContain("--endpoint-url https://acct123.r2.cloudflarestorage.com");
    }
    const index = (pattern: RegExp) => commands.findIndex((line) => pattern.test(line));
    const lastIndex = (pattern: RegExp) =>
      commands.map((line) => pattern.test(line)).lastIndexOf(true);
    const firstVersioned = index(/s3:\/\/snapotter-downloads\/desktop\/2\.4\.0\//);
    const lastVersioned = lastIndex(/s3:\/\/snapotter-downloads\/desktop\/2\.4\.0\/\S+$/);
    const firstAlias = index(/s3:\/\/snapotter-downloads\/latest\/SnapOtter-Setup\.exe$/);
    const latestJson = index(/ s3:\/\/snapotter-downloads\/latest\.json$/);
    const prune = index(/^s3 rm .*desktop\/2\.2\.0\/$/);
    expect([
      firstVersioned < lastVersioned,
      lastVersioned < firstAlias,
      firstAlias < latestJson,
      latestJson < prune,
    ]).toEqual([true, true, true, true]);
    expect(commands[latestJson - 1]).toMatch(/latest\.json\.(sig|minisig)$/);
    expect(commands.filter((line) => /^s3 rm /.test(line))).toHaveLength(1);
    expect(commands[firstVersioned]).toContain("immutable");
    expect(commands[latestJson]).toContain("max-age=60");
  }, 180_000);

  it("never replaces a published production version", () => {
    const dir = releaseDir();
    expect(signRelease(dir).status).toBe(0);
    const aws = stubAws("3", "");
    const res = publish(dir, "production", aws);
    expect(res.status).toBe(1);
    expect(res.stderr).toContain("desktop/2.4.0 is already published");
    expect(readFileSync(aws.log, "utf8")).not.toMatch(/^s3 cp /m);
  }, 180_000);

  it("refuses an unsigned production release but lets staging take one under staging/", () => {
    const dir = releaseDir();
    const refused = publish(dir, "production", stubAws("0", ""));
    expect(refused.status).toBe(1);
    expect(refused.stderr).toMatch(/production needs SnapOtter-Setup-2\.4\.0\.exe\.sig/);
    const aws = stubAws("0", "staging/desktop/2.4.0/");
    const staged = publish(dir, "staging", aws);
    expect(staged.status, staged.stderr).toBe(0);
    const commands = readFileSync(aws.log, "utf8")
      .split("\n")
      .filter((line) => /^s3 cp /.test(line));
    expect(commands.length).toBeGreaterThan(10);
    for (const line of commands) expect(line).toMatch(/s3:\/\/snapotter-downloads\/staging\//);
  });

  it("refuses to run without the R2 credentials", () => {
    const res = spawnSync("bash", [PUBLISH, releaseDir(), VERSION, "staging", "2"], {
      encoding: "utf8",
      env: { ...process.env, R2_ACCOUNT_ID: "", R2_BUCKET: "b" },
    });
    expect(res.status).toBe(1);
    expect(res.stderr).toContain("R2_ACCOUNT_ID is not set");
  });
});
