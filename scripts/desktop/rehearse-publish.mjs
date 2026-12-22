#!/usr/bin/env node
// Runs the real publish, apt, pull and runtime upload scripts, with the real
// aws CLI, gpg and apt, against a throwaway S3 server on this machine: first
// release, upgrades, runs that die halfway, reused and lower version numbers,
// and pulling a release. Keys and files are made here and deleted on exit, and
// nothing outside the scratch directory and 127.0.0.1 is touched.
//
//   node scripts/desktop/rehearse-publish.mjs
//
// Needs Linux x86_64 with aws, gpg, curl, dpkg-deb and apt-get, python3, and
// the signer installed (`npm ci --prefix docker/desktop/signer --ignore-scripts`).
// desktop-release.yml and desktop-runtime.yml run it on the publish jobs'
// runner before anything is built, desktop-build.yml on pull requests.
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { releaseFiles } from "./desktop-release.mjs";
import * as rm from "./runtime-manifest.mjs";

// A single Go binary that serves a directory over S3. MinIO, the usual pick,
// no longer publishes binaries or images.
const GATEWAY = {
  url: "https://github.com/versity/versitygw/releases/download/v1.12.0/versitygw_v1.12.0_Linux_x86_64.tar.gz",
  sha256: "15b44981a0e50e3c96eaa44c416b396a12122fe3f625e71f2db1c26cf36d508e",
};
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const tauri = path.join(root, "docker/desktop/signer/node_modules/.bin/tauri");
const { RUNNER_TEMP, AWS: awsCli = "aws" } = process.env;
const work = mkdtempSync(path.join(RUNNER_TEMP || tmpdir(), "so-rehearse-"));
let gateway;
process.on("exit", () => {
  gateway?.kill();
  spawnSync("gpgconf", ["--kill", "gpg-agent"], {
    env: { ...process.env, GNUPGHOME: `${work}/gpg` },
  });
  rmSync(work, { recursive: true, force: true });
});

function run(command, args, env = {}, input) {
  const res = spawnSync(command, args, {
    encoding: "utf8",
    cwd: root,
    input,
    env: { ...process.env, ...env },
    maxBuffer: 1 << 28,
  });
  if (res.error) throw res.error;
  return { status: res.status, out: `${res.stdout}${res.stderr}` };
}
function ok(res) {
  if (res.status !== 0) throw new Error(`exit ${res.status}\n${res.out}`);
  return res.out;
}
function refused(res, reason) {
  if (res.status === 0) throw new Error(`should have failed with "${reason}"\n${res.out}`);
  if (!res.out.includes(reason)) throw new Error(`failed, but not with "${reason}"\n${res.out}`);
}
function assert(condition, message) {
  if (!condition) throw new Error(message);
}
async function step(name, body) {
  const start = Date.now();
  try {
    await body();
  } catch (error) {
    console.error(`FAIL ${name}\n${error.stack}`);
    process.exit(1);
  }
  console.log(`ok   ${name} (${Math.round((Date.now() - start) / 1000)}s)`);
}

const access = "rehearsal";
const secret = randomBytes(16).toString("hex");
let port;
/** One bucket and everything the scripts need to publish to it. */
function bucketEnv(bucket) {
  return {
    AWS: path.join(work, "aws"),
    R2_ENDPOINT: `http://127.0.0.1:${port}`,
    R2_ACCOUNT_ID: "rehearsal",
    R2_ACCESS_KEY_ID: access,
    R2_SECRET_ACCESS_KEY: secret,
    R2_BUCKET: bucket,
    SNAPOTTER_DL_BASE: `http://127.0.0.1:${port}/${bucket}`,
    SNAPOTTER_RUNTIME_BASE: `http://127.0.0.1:${port}/${bucket}/runtime`,
    RELEASE_KEYS: path.join(work, "keys/release-keys.json"),
    TAURI_CLI: tauri,
    TAURI_SIGNING_PRIVATE_KEY: path.join(work, "keys/current.key"),
    TAURI_SIGNING_PRIVATE_KEY_PASSWORD: "",
    APT_GPG_PRIVATE_KEY: readFileSync(path.join(work, "keys/apt.asc"), "utf8"),
    APT_GPG_PASSPHRASE: "rehearsal",
  };
}

async function setUp() {
  const archive = path.join(work, "gateway.tar.gz");
  ok(run("curl", ["-fsSL", "--retry", "5", "-o", archive, GATEWAY.url]));
  const got = createHash("sha256").update(readFileSync(archive)).digest("hex");
  assert(got === GATEWAY.sha256, `versitygw has sha256 ${got}`);
  ok(run("tar", ["-xzf", archive, "-C", work, "--strip-components=1"]));

  mkdirSync(path.join(work, "keys"));
  const pub = {};
  for (const name of ["current", "next"]) {
    const key = path.join(work, `keys/${name}.key`);
    ok(run(tauri, ["signer", "generate", "--ci", "--force", "--write-keys", key], { CI: "true" }));
    pub[name] = readFileSync(`${key}.pub`, "utf8").trim();
  }
  writeFileSync(path.join(work, "keys/release-keys.json"), JSON.stringify(pub));
  mkdirSync(path.join(work, "gpg"), { mode: 0o700 });
  const gpg = (...args) =>
    ok(
      run("gpg", ["--batch", "--pinentry-mode", "loopback", "--passphrase", "rehearsal", ...args], {
        GNUPGHOME: path.join(work, "gpg"),
      }),
    );
  gpg("--quick-generate-key", "Rehearsal <rehearsal@example.invalid>", "ed25519", "sign", "never");
  gpg("--armor", "--output", path.join(work, "keys/apt.asc"), "--export-secret-keys");

  // The CLI the scripts call: the real one, except that it dies when asked to
  // write FAIL_AT, which is how a run that stops halfway looks.
  writeFileSync(
    path.join(work, "aws"),
    `#!/usr/bin/env bash
if [ -n "\${FAIL_AT:-}" ]; then
  for last; do :; done
  [ "$last" != "s3://$R2_BUCKET/$FAIL_AT" ] || { echo "rehearsal: dying at $FAIL_AT" >&2; exit 1; }
fi
exec "${awsCli}" "$@"
`,
    { mode: 0o755 },
  );

  port = await new Promise((resolve) => {
    const server = createServer().listen(0, "127.0.0.1", () => {
      const free = server.address().port;
      server.close(() => resolve(free));
    });
  });
  mkdirSync(path.join(work, "data"));
  gateway = spawn(
    path.join(work, "versitygw"),
    ["--port", `127.0.0.1:${port}`, "posix", path.join(work, "data")],
    {
      env: { ...process.env, ROOT_ACCESS_KEY: access, ROOT_SECRET_KEY: secret },
      stdio: "ignore",
    },
  );
  for (let i = 0; ; i++) {
    const up = await fetch(`http://127.0.0.1:${port}/`).catch(() => null);
    if (up) break;
    assert(i < 100 && gateway.exitCode === null, "versitygw did not start");
    await delay(100);
  }
}

function aws(...args) {
  return ok(
    run(awsCli, ["--endpoint-url", `http://127.0.0.1:${port}`, ...args], {
      AWS_ACCESS_KEY_ID: access,
      AWS_SECRET_ACCESS_KEY: secret,
      AWS_DEFAULT_REGION: "us-east-1",
      AWS_REQUEST_CHECKSUM_CALCULATION: "when_required",
    }),
  );
}

/** Readable by anyone, as R2 behind its public domain is. */
function makeBucket(name) {
  aws("s3api", "create-bucket", "--bucket", name);
  const allow = (Action, Resource) => ({ Effect: "Allow", Principal: "*", Action, Resource });
  const Statement = [
    allow("s3:GetObject", `arn:aws:s3:::${name}/*`),
    allow("s3:ListBucket", `arn:aws:s3:::${name}`),
  ];
  const Policy = JSON.stringify({ Version: "2012-10-17", Statement });
  aws("s3api", "put-bucket-policy", "--bucket", name, "--policy", Policy);
  return bucketEnv(name);
}

/** Stand-in installers, a real .deb among them, signed like a release. */
function build(version, env) {
  const dir = mkdtempSync(path.join(work, `release-${version}-`));
  const files = releaseFiles(version);
  for (const name of Object.values(files)) writeFileSync(path.join(dir, name), randomBytes(4096));
  // Over the CLI's 8 MB threshold, so one file goes up in parts.
  writeFileSync(path.join(dir, files.windows), randomBytes(9 << 20));
  const deb = path.join(dir, "deb");
  mkdirSync(path.join(deb, "DEBIAN"), { recursive: true });
  writeFileSync(path.join(deb, "build-id"), randomBytes(16).toString("hex"));
  writeFileSync(
    path.join(deb, "DEBIAN/control"),
    `Package: snapotter\nVersion: ${version}\nArchitecture: amd64\nMaintainer: Rehearsal <r@example.invalid>\nDescription: rehearsal\n`,
  );
  ok(run("dpkg-deb", ["--build", "--root-owner-group", deb, path.join(dir, files.deb)]));
  rmSync(deb, { recursive: true });
  ok(run("sh", ["scripts/desktop/sign-release.sh", dir, version, "a".repeat(40)], env));
  return dir;
}

const STAGES = ["files", "apt", "live"];
function stage(name, dir, version, target, env) {
  return name === "apt"
    ? run("bash", ["scripts/desktop/apt-repo.sh", dir, version, target], env)
    : run("bash", ["scripts/desktop/r2-publish.sh", name, dir, version, target], env);
}
function publish(dir, version, target, env) {
  return STAGES.map((name) => ok(stage(name, dir, version, target, env))).join("");
}
function pull(version, target, env) {
  return run("bash", ["scripts/desktop/pull-release.sh", version, target], env);
}
let tagFile = 0;
function tags(...versions) {
  const file = path.join(work, `tags-${tagFile++}`);
  writeFileSync(file, versions.map((v) => `${"0".repeat(40)}\trefs/tags/desktop-v${v}\n`).join(""));
  return file;
}
function check(args, env) {
  return run("node", ["scripts/desktop/live-check.mjs", ...args], env);
}
/** The daily check, plus a real apt client. */
function healthy(offered, tagged, env) {
  const out = ok(check(["release", "--tags", tags(...tagged)], env));
  assert(out.includes(`offered=${offered}\n`), `expected ${offered || "nothing"} offered\n${out}`);
  ok(run("bash", ["scripts/desktop/apt-check.sh", "production", offered], env));
}
async function get(env, key) {
  return fetch(`${env.SNAPOTTER_DL_BASE}/${key}`);
}
async function offered(env) {
  const res = await get(env, "latest.json");
  return res.status === 404 ? "" : (await res.json()).version;
}

async function buildRuntime(rv, env) {
  const dir = path.join(mkdtempSync(path.join(work, "runtime-")), rv);
  mkdirSync(dir);
  const [imageVersion, revision] = rv.split("-r");
  const digest = `sha256:${"d".repeat(64)}`;
  const parts = [];
  for (const [platform, roles] of Object.entries(rm.PLATFORM_ROLES)) {
    const artifacts = [];
    for (const role of roles) {
      writeFileSync(path.join(dir, rm.artifactFile(rv, platform, role)), randomBytes(2048));
      artifacts.push(await rm.artifactEntry(dir, rv, platform, role, 4096, 4096, digest));
    }
    parts.push({ platform, runtime_version: rv, pg_major: 17, artifacts });
  }
  const manifest = rm.buildManifest({
    parts,
    imageVersion,
    revision: Number(revision),
    image: "docker.io/snapotter/snapotter",
    imageIndexDigest: digest,
    minShellVersion: "0.1.0",
    builtAt: "2026-01-01T00:00:00Z",
    sourceRevision: "0".repeat(40),
  });
  writeFileSync(path.join(dir, "runtime-manifest.json"), rm.serializeManifest(manifest));
  ok(run("sh", ["docker/desktop/sign-manifest.sh", dir], env));
  return { dir, manifest };
}

await step("a local bucket and throwaway keys", setUp);
const env = makeBucket("downloads");
const runtimeVersion = JSON.parse(
  readFileSync(path.join(root, "apps/desktop/src-tauri/runtime-target.json"), "utf8"),
).runtime_version;

await step("runtime: an upload that dies halfway is invisible and can be repeated", async () => {
  const { dir, manifest } = await buildRuntime(runtimeVersion, env);
  const upload = (d, extra) =>
    run("python3", ["-I", "docker/desktop/upload-runtime.py", d], { ...env, ...extra });
  const second = `runtime/${runtimeVersion}/${manifest.artifacts[1].file}`;
  refused(upload(dir, { FAIL_AT: second }), "dying at");
  refused(check(["runtime"], env), "HTTP 404");
  ok(upload(dir));
  ok(check(["runtime"], env));
  assert(ok(upload(dir)).includes("already uploaded"), "the same runtime again should be a no-op");
  refused(upload((await buildRuntime(runtimeVersion, env)).dir), "bump the revision");
});

const v1 = build("2.4.0", env);
await step("nothing released: the daily check passes and any version is new", () => {
  ok(check(["release", "--tags", tags()], env));
  ok(check(["new-version", "--version", "2.4.0", "--tags", tags()], env));
});
await step("production refuses files staging doesn't serve", async () => {
  refused(stage("files", v1, "2.4.0", "production", env), "SHA256SUMS: HTTP 404");
  assert((await get(env, "desktop/2.4.0/SHA256SUMS")).status === 404, "it uploaded anyway");
});
await step("first release: staging, then the same files to production", async () => {
  publish(v1, "2.4.0", "staging", env);
  assert((await offered(env)) === "", "staging changed production");
  ok(run("bash", ["scripts/desktop/apt-check.sh", "staging", "2.4.0"], env));
  publish(v1, "2.4.0", "production", env);
  healthy("2.4.0", ["2.4.0"], env);
});
await step("cache headers and content types", async () => {
  const immutable = "public, max-age=31536000, immutable";
  for (const [key, cache, type] of [
    ["latest.json", "public, max-age=60", "application/json"],
    ["latest/SnapOtter.dmg", "public, max-age=300", "application/x-apple-diskimage"],
    [
      "latest/SnapOtter-Setup.exe",
      "public, max-age=300",
      "application/vnd.microsoft.portable-executable",
    ],
    [
      "desktop/2.4.0/SnapOtter-Setup-2.4.0.exe",
      immutable,
      "application/vnd.microsoft.portable-executable",
    ],
    ["staging/desktop/2.4.0/SnapOtter-2.4.0.dmg", "no-cache", "application/x-apple-diskimage"],
    ["apt/dists/stable/InRelease", "public, max-age=60", "text/plain; charset=utf-8"],
  ]) {
    const { headers } = await get(env, key);
    const got = `${headers.get("cache-control")} | ${headers.get("content-type")}`;
    assert(got === `${cache} | ${type}`, `${key}: ${got}`);
  }
});
await step("the same version again changes nothing; other files under it are refused", async () => {
  const before = await (await get(env, "latest.json")).text();
  publish(v1, "2.4.0", "production", env);
  assert((await (await get(env, "latest.json")).text()) === before, "latest.json changed");
  const rebuilt = build("2.4.0", env);
  refused(stage("files", rebuilt, "2.4.0", "production", env), "already used for other files");
  refused(stage("apt", rebuilt, "2.4.0", "production", env), "different bytes");
  publish(rebuilt, "2.4.0", "staging", env);
  healthy("2.4.0", ["2.4.0"], env);
});

const v2 = build("2.5.0", env);
await step("2.5.0 dies at every kind of step; 2.4.0 stays offered until the last one", async () => {
  publish(v2, "2.5.0", "staging", env);
  const deaths = [
    ["files", "desktop/2.5.0/SHA256SUMS"],
    ["files", "desktop/2.5.0/SnapOtter-2.5.0.dmg"],
    ["apt", "apt/pool/main/s/snapotter/snapotter_2.5.0_amd64.deb"],
    ["apt", "apt/dists/stable/InRelease"],
    ["apt", "apt/dists/stable/main/binary-amd64/Packages"],
    ["live", "latest/SnapOtter.dmg"],
    ["live", "desktop/2.5.0/latest.json"],
    ["live", "latest.json"],
  ];
  for (const [name, key] of deaths) {
    refused(stage(name, v2, "2.5.0", "production", { ...env, FAIL_AT: key }), "dying at");
    assert((await offered(env)) === "2.4.0", `${key}: latest.json moved`);
    ok(check(["files", "--dir", v1, "--version", "2.4.0", "--target", "production"], env));
    // apt switches at InRelease, to a .deb that's already checked.
    const apt = name === "live" || key.endsWith("/Packages") ? "2.5.0" : "2.4.0";
    ok(run("bash", ["scripts/desktop/apt-check.sh", "production", apt], env));
    const next = deaths[deaths.findIndex((d) => d[1] === key) + 1];
    if (next?.[0] !== name) ok(stage(name, v2, "2.5.0", "production", env));
  }
  healthy("2.5.0", ["2.4.0", "2.5.0"], env);
});
await step("a lower or used version is refused before the build and at the bucket", () => {
  const newer = (version) =>
    check(["new-version", "--version", version, "--tags", tags("2.5.0")], env);
  refused(newer("2.5.0"), "already released");
  refused(newer("2.4.9"), "already released");
  ok(newer("2.6.0"));
  const lower = build("2.4.9", env);
  publish(lower, "2.4.9", "staging", env);
  refused(stage("files", lower, "2.4.9", "production", env), "2.5.0 is already published");
});
await step("older releases are pruned, the runtime isn't", async () => {
  for (const version of ["2.6.0", "2.7.0"]) {
    const dir = build(version, env);
    publish(dir, version, "staging", env);
    publish(dir, version, "production", env);
  }
  healthy("2.7.0", ["2.7.0"], env);
  const status = async (key) => (await get(env, key)).status;
  assert((await status("desktop/2.4.0/SHA256SUMS")) === 404, "2.4.0 is still there");
  assert((await status("desktop/2.5.0/SHA256SUMS")) === 200, "2.5.0 is gone");
  const pool = "apt/pool/main/s/snapotter/snapotter";
  assert((await status(`${pool}_2.4.0_amd64.deb`)) === 404, "apt still has 2.4.0");
  assert((await status(`${pool}_2.5.0_amd64.deb`)) === 200, "apt lost 2.5.0");
  ok(check(["runtime"], env));
});
await step("pulling 2.7.0 goes back to 2.6.0, also when the pull itself dies halfway", async () => {
  refused(pull("2.7.0", "production", { ...env, FAIL_AT: "latest/SnapOtter.dmg" }), "dying at");
  assert((await offered(env)) === "2.6.0", "latest.json did not move first");
  ok(pull("2.7.0", "production", env));
  healthy("2.6.0", ["2.6.0", "2.7.0"], env);
  ok(pull("2.7.0", "production", env));
  healthy("2.6.0", ["2.6.0", "2.7.0"], env);
});
await step("a pulled number stays used; a higher one replaces it", () => {
  const again = build("2.7.0", env);
  publish(again, "2.7.0", "staging", env);
  refused(stage("files", again, "2.7.0", "production", env), "2.7.0 was pulled");
  refused(check(["new-version", "--version", "2.7.0", "--tags", tags()], env), "2.7.0 was pulled");
  const fix = build("2.7.1", env);
  publish(fix, "2.7.1", "staging", env);
  publish(fix, "2.7.1", "production", env);
  healthy("2.7.1", ["2.7.0", "2.7.1"], env);
});
await step("the daily check notices damage", () => {
  const broken = path.join(work, "broken");
  writeFileSync(broken, "not an installer");
  aws("s3", "cp", "--only-show-errors", broken, "s3://downloads/desktop/2.7.1/SnapOtter-2.7.1.dmg");
  refused(check(["release", "--tags", tags("2.7.1")], env), "serves other bytes");
  refused(check(["release", "--tags", tags("2.8.0")], env), "not 2.8.0");
});
await step("pulling the only release offers nothing", async () => {
  const only = makeBucket("first");
  cpSync(path.join(work, "data/downloads/runtime"), path.join(work, "data/first/runtime"), {
    recursive: true,
  });
  publish(v1, "2.4.0", "staging", only);
  publish(v1, "2.4.0", "production", only);
  ok(pull("2.4.0", "production", only));
  assert((await offered(only)) === "", "latest.json is still there");
  assert((await get(only, "latest/SnapOtter.dmg")).status === 404, "the aliases are still there");
  ok(pull("2.4.0", "production", only));
  ok(check(["release", "--tags", tags("2.4.0")], only));
});
console.log("the publish path works");
process.exit(0);
