#!/usr/bin/env node
// Checks what dl.snapotter.com serves, from the outside and with no
// credentials, against the keys the shells embed. The publish jobs run it
// before anything links to a new file and again after the switch;
// desktop-live-check.yml runs `release` every day.
//
//   runtime [--version <shell version>]
//       the runtime this source pins is live, signed and installable by it
//   new-version --version <ver> [--tags <file>]
//       <ver> is higher than everything released so far and was never used
//   files   --dir <dir> --version <ver> --target <t>   desktop/<ver>/ is <dir>
//   aliases --dir <dir> --version <ver> --target <t>   latest/ is <dir>
//   latest  --dir <dir> --version <ver> --target <t>   latest.json is <dir>'s
//   pulled  --version <bad> --target <t> [--previous <ver>]
//   release --tags <file>
//       the newest desktop-v<ver> tag in <file> (`git ls-remote --tags`) is
//       what's offered, and every link, hash and signature in it holds
//
// RELEASE_KEYS overrides docker/desktop/release-keys.json, as in
// sign-release.sh. SNAPOTTER_DL_BASE and SNAPOTTER_RUNTIME_BASE point at a
// local bucket in rehearse-publish.mjs.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import {
  aliases,
  assertVersion,
  baseUrl,
  buildLatest,
  compareVersions,
  PULLED,
  releaseFiles,
  SIGNED_ROLES,
  signedVersion,
  versionDir,
} from "./desktop-release.mjs";
import { artifactFile } from "./runtime-manifest.mjs";
import { fetchManifest, parsePublicKey, verifySignature } from "./verify-runtime.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

function trustedKeys() {
  const { RELEASE_KEYS } = process.env;
  const file = RELEASE_KEYS || path.join(root, "docker/desktop/release-keys.json");
  const { current, next } = readJson(file);
  return [current, next].map(parsePublicKey);
}

/** The body, or null on 404. Anything else is retried, then thrown. */
async function get(url, method = "GET") {
  let failure;
  for (let attempt = 1; attempt <= 4; attempt++) {
    if (attempt > 1) await delay(attempt * 1000);
    try {
      const res = await fetch(url, {
        method,
        headers: { "Accept-Encoding": "identity", "Cache-Control": "no-cache" },
        signal: AbortSignal.timeout(10 * 60 * 1000),
      });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      if (method === "HEAD") return { size: Number(res.headers.get("content-length")) };
      return Buffer.from(await res.arrayBuffer());
    } catch (error) {
      failure = error;
    }
  }
  throw new Error(`${url}: ${failure.message}`);
}

async function need(url) {
  const body = await get(url);
  if (body === null) throw new Error(`${url}: HTTP 404`);
  return body;
}

function assertSame(url, got, want) {
  if (sha256(got) !== want) throw new Error(`${url} serves other bytes than the release`);
}

/** Polls until check() stops throwing: an edge may hold a file for its max-age. */
async function eventually(check, seconds = 150) {
  const end = Date.now() + seconds * 1000;
  for (;;) {
    try {
      return await check();
    } catch (error) {
      if (Date.now() >= end) throw error;
      await delay(3000);
    }
  }
}

export function parseSums(text) {
  return Object.fromEntries(
    text
      .trimEnd()
      .split("\n")
      .map((line) => {
        const [, hash, name] = /^([0-9a-f]{64}) {2}(\S+)$/u.exec(line) ?? [];
        if (!name) throw new Error(`not a SHA256SUMS line: ${line}`);
        return [name, hash];
      }),
  );
}

async function signedBy(url, keys, bytes) {
  const sig = (await need(`${url}.sig`)).toString("utf8");
  const { trustedComment } = verifySignature(bytes, sig, keys);
  const minisig = await need(`${url}.minisig`);
  if (!minisig.equals(Buffer.from(sig, "base64"))) {
    throw new Error(`${url}.minisig is not the decoded .sig`);
  }
  return { sig, trustedComment };
}

/** Every file of desktop/<version>/. Returns their sizes, hashes and signatures. */
async function checkVersionFiles({ version, target, keys, expectSums }) {
  const base = `${baseUrl(target)}/${versionDir(version)}`;
  const sumsBytes = await need(`${base}/SHA256SUMS`);
  if (expectSums && !sumsBytes.equals(expectSums)) {
    throw new Error(`${base}/SHA256SUMS is not this release's`);
  }
  await signedBy(`${base}/SHA256SUMS`, keys, sumsBytes);
  const sums = parseSums(sumsBytes.toString("utf8"));
  const files = releaseFiles(version);
  const names = Object.values(files);
  if (Object.keys(sums).sort().join() !== [...names].sort().join()) {
    throw new Error(`${base}/SHA256SUMS lists ${Object.keys(sums).join(", ")}`);
  }
  const entries = {};
  const signatures = {};
  for (const [role, name] of Object.entries(files)) {
    const url = `${base}/${name}`;
    const bytes = await need(url);
    assertSame(url, bytes, sums[name]);
    entries[name] = { size: bytes.length, sha256: sums[name] };
    if (SIGNED_ROLES.includes(role)) {
      const { sig, trustedComment } = await signedBy(url, keys, bytes);
      const bound = signedVersion(trustedComment);
      if (bound !== version) throw new Error(`${url} is signed for version ${bound ?? "(none)"}`);
      signatures[name] = sig;
    }
    console.log(`ok ${url}`);
  }
  return { entries, signatures };
}

async function checkAliases({ version, target, sums }) {
  for (const [file, alias] of aliases(version)) {
    const url = `${baseUrl(target)}/${alias}`;
    await eventually(async () => assertSame(url, await need(url), sums[file]), 330);
    console.log(`ok ${url}`);
  }
}

async function liveLatest(target, keys) {
  const url = `${baseUrl(target)}/latest.json`;
  const bytes = await get(url);
  if (bytes === null) return null;
  await signedBy(url, keys, bytes);
  return { url, bytes, latest: JSON.parse(bytes.toString("utf8")) };
}

/** latest.json, everything it links to and the aliases. */
async function checkOffered({ version, target, keys }) {
  const live = await liveLatest(target, keys);
  if (!live) throw new Error(`${baseUrl(target)}/latest.json: HTTP 404, expected ${version}`);
  const { latest, url } = live;
  if (latest.version !== version)
    throw new Error(`${url} offers ${latest.version}, not ${version}`);
  const { entries, signatures } = await checkVersionFiles({ version, target, keys });
  const expected = buildLatest({
    version,
    target,
    pubDate: latest.pub_date,
    commit: latest.commit,
    entries,
    signatures,
  });
  if (JSON.stringify(latest) !== JSON.stringify(expected)) {
    throw new Error(`${url} does not describe the files under ${versionDir(version)}/`);
  }
  console.log(`ok ${url}: ${version}`);
  const sums = Object.fromEntries(Object.entries(entries).map(([k, v]) => [k, v.sha256]));
  await checkAliases({ version, target, sums });
}

async function isPulled(version, target) {
  const marker = `${baseUrl(target)}/${versionDir(version)}/${PULLED}`;
  return (await get(marker, "HEAD")) !== null;
}

/** Versions in `git ls-remote --tags origin 'desktop-v*'`, lowest first. */
export function taggedVersions(text) {
  const found = [...text.matchAll(/refs\/tags\/desktop-v(\d+\.\d+\.\d+)$/gmu)].map((m) => m[1]);
  return found.sort(compareVersions);
}

export async function checkRuntime(shellVersion) {
  const rv = readJson(
    path.join(root, "apps/desktop/src-tauri/runtime-target.json"),
  ).runtime_version;
  const { SNAPOTTER_RUNTIME_BASE } = process.env;
  const base = (
    SNAPOTTER_RUNTIME_BASE ||
    readJson(path.join(root, "docker/desktop/runtime-hosting.json")).baseUrl
  ).replace(/\/+$/u, "");
  const { manifest } = await fetchManifest({ base, rv, keys: trustedKeys(), shell: shellVersion });
  for (const { platform, role, size } of manifest.artifacts) {
    const url = `${base}/${rv}/${artifactFile(rv, platform, role)}`;
    const head = await get(url, "HEAD");
    if (head === null) throw new Error(`${url}: HTTP 404`);
    if (head.size !== size) throw new Error(`${url} is ${head.size} bytes, not ${size}`);
    console.log(`ok ${url}`);
  }
}

async function checkNewVersion(version, tags) {
  assertVersion(version);
  const live = await get(`${baseUrl("production")}/latest.json`);
  const known = taggedVersions(tags);
  if (live) known.push(JSON.parse(live.toString("utf8")).version);
  const newest = known.sort(compareVersions).at(-1);
  if (newest && compareVersions(version, newest) <= 0) {
    throw new Error(`${newest} is already released; ${version} has to be higher`);
  }
  if (await isPulled(version, "production"))
    throw new Error(`${version} was pulled; use a higher one`);
  const dir = `${baseUrl("production")}/${versionDir(version)}`;
  if ((await get(`${dir}/SHA256SUMS`, "HEAD")) !== null) {
    throw new Error(
      `${version} is already used by a run that didn't finish. Re-run that run's failed jobs, or release a higher version.`,
    );
  }
  console.log(`${version} is new (newest so far: ${newest ?? "none"})`);
}

async function checkPulled({ version, target, previous, keys }) {
  await eventually(async () => {
    const live = await liveLatest(target, keys);
    const offered = live?.latest.version ?? "";
    if (offered !== previous) throw new Error(`latest.json offers "${offered}", not "${previous}"`);
  });
  if (previous) await checkOffered({ version: previous, target, keys });
  if (!previous) {
    for (const [, alias] of aliases(version)) {
      const url = `${baseUrl(target)}/${alias}`;
      await eventually(async () => {
        if ((await get(url, "HEAD")) !== null) throw new Error(`${url} is still there`);
      }, 330);
    }
  }
}

async function checkRelease(tags, keys) {
  const target = "production";
  const newest = taggedVersions(tags).at(-1);
  const live = await liveLatest(target, keys);
  if (!newest) {
    if (live)
      throw new Error(`${live.url} offers ${live.latest.version}, which has no desktop-v tag`);
    console.log("::notice::No desktop release yet, so there are no installers to check.");
    return "";
  }
  if (await isPulled(newest, target)) {
    if (live?.latest.version === newest)
      throw new Error(`${newest} was pulled but is still offered`);
    console.log(
      `::warning::${newest} was pulled. People who installed it wait for a higher version.`,
    );
    if (live) await checkOffered({ version: live.latest.version, target, keys });
    return live?.latest.version ?? "";
  }
  await checkOffered({ version: newest, target, keys });
  return newest;
}

async function main(argv) {
  const [command, ...rest] = argv;
  const { values } = parseArgs({
    args: rest,
    options: {
      dir: { type: "string" },
      version: { type: "string" },
      target: { type: "string" },
      tags: { type: "string" },
      previous: { type: "string" },
    },
  });
  const { dir, version, target } = values;
  const tags = () => readFileSync(values.tags, "utf8");
  const local = (name) => readFileSync(path.join(dir, name));
  switch (command) {
    case "runtime":
      return checkRuntime(version);
    case "new-version":
      return checkNewVersion(version, tags());
    case "files": {
      const options = { version, target, keys: trustedKeys(), expectSums: local("SHA256SUMS") };
      await checkVersionFiles(options);
      return;
    }
    case "aliases":
      return checkAliases({
        version,
        target,
        sums: parseSums(local("SHA256SUMS").toString("utf8")),
      });
    case "latest": {
      const want = local(`${target}/latest.json`);
      const keys = trustedKeys();
      await eventually(async () => {
        const live = await liveLatest(target, keys);
        if (!live?.bytes.equals(want)) throw new Error("latest.json is not this release's yet");
      });
      console.log(`ok ${baseUrl(target)}/latest.json`);
      return;
    }
    case "pulled":
      return checkPulled({ version, target, previous: values.previous ?? "", keys: trustedKeys() });
    case "release": {
      await checkRuntime();
      const offered = await checkRelease(tags(), trustedKeys());
      // For apt-check.sh, the next step.
      console.log(`offered=${offered}`);
      return;
    }
    default:
      throw new Error(
        "usage: live-check.mjs runtime|new-version|files|aliases|latest|pulled|release ...",
      );
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(`live-check: ${error.message}`);
    process.exitCode = 1;
  });
}
