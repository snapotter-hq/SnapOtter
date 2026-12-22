#!/usr/bin/env node
// Release layout for the desktop installers on dl.snapotter.com (Cloudflare
// R2): the file names, SHA256SUMS, latest.json, the latest/ aliases and which
// old versions to prune. desktop-release.yml calls it; the unit tests pin it.
//
//   assemble --dir <dir> --version <ver> --target <staging|production>
//       [--commit <sha>] [--pub-date <iso>] [--latest <file>] [--runtime-manifest <file>]
//       writes <dir>/SHA256SUMS and <dir>/latest.json (or <file>) from the
//       files in <dir>; --commit records the source the build came from
//   aliases --version <ver>         prints "<file> latest/<alias>" lines
//   base-url --target <t>           where that target is served from
//   can-publish --version <ver> [--live <ver>]
//   prune --version <ver> --keep <n>
//   previous --version <ver>
//       read the bucket's desktop/ keys on stdin: may <ver> be published, which
//       versions to delete, and which release to go back to when <ver> is pulled
//   check-version --version <ver>   fails unless the app's three version fields match
//   verify --pubkey <key> [--pubkey <key>] [--app-version <ver>] <file>...
//       checks each <file>.sig (Tauri format), and with --app-version that the
//       signature is bound to that version (what the updater requires)
//
// latest.json carries two views of one release. `downloads` feeds the
// download page. `platforms` is the Tauri updater's static format, keyed
// {os}-{arch}-{installer} then {os}-{arch}, the order tauri-plugin-updater
// searches; it's written only when every updater bundle has a release
// signature, since the updater refuses an entry without one. Each entry's
// `size` and the optional `runtime` block are ours: the app shows them as the
// download size before an update, and the updater ignores them.
import { createHash } from "node:crypto";
import {
  createReadStream,
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { parsePublicKey, verifySignature } from "./verify-runtime.mjs";

export const DL_BASE = "https://dl.snapotter.com";
export const TARGETS = Object.freeze(["staging", "production"]);
const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/u;

// Owner decision 2026-11-16: no arch suffix while each OS has one build.
export function releaseFiles(version) {
  assertVersion(version);
  return Object.freeze({
    windows: `SnapOtter-Setup-${version}.exe`,
    macos: `SnapOtter-${version}.dmg`,
    appimage: `SnapOtter-${version}.AppImage`,
    deb: `snapotter_${version}_amd64.deb`,
    // The updater's macOS bundle; not a human download.
    macosUpdater: `SnapOtter_${version}_aarch64.app.tar.gz`,
  });
}

// Stable names for docs and READMEs (spec 2.2).
const ALIAS_NAMES = Object.freeze({
  windows: "SnapOtter-Setup.exe",
  macos: "SnapOtter.dmg",
  appimage: "SnapOtter.AppImage",
  deb: "snapotter_amd64.deb",
});

const UPDATER_TARGETS = Object.freeze([
  ["windows-x86_64-nsis", "windows"],
  ["windows-x86_64", "windows"],
  ["darwin-aarch64-app", "macosUpdater"],
  ["darwin-aarch64", "macosUpdater"],
  ["linux-x86_64-appimage", "appimage"],
  ["linux-x86_64-deb", "deb"],
  ["linux-x86_64", "appimage"],
]);
export const SIGNED_ROLES = Object.freeze(["windows", "macosUpdater", "appimage", "deb"]);

export function assertVersion(version) {
  if (typeof version !== "string" || !VERSION.test(version)) {
    throw new Error(`not a MAJOR.MINOR.PATCH version: ${version}`);
  }
}

export function assertTarget(target) {
  if (!TARGETS.includes(target)) throw new Error(`target must be one of ${TARGETS.join(", ")}`);
}

/** Key prefix in the bucket: staging gets its own tree, production the root. */
export function bucketPrefix(target) {
  assertTarget(target);
  return target === "staging" ? "staging/" : "";
}

// SNAPOTTER_DL_BASE points rehearse-publish.mjs at a local bucket; no workflow
// sets it.
export function baseUrl(target) {
  const { SNAPOTTER_DL_BASE } = process.env;
  return `${SNAPOTTER_DL_BASE || DL_BASE}/${bucketPrefix(target)}`.replace(/\/$/u, "");
}

export function versionDir(version) {
  assertVersion(version);
  return `desktop/${version}`;
}

export function aliases(version) {
  const files = releaseFiles(version);
  return Object.entries(ALIAS_NAMES).map(([role, alias]) => [files[role], `latest/${alias}`]);
}

export function compareVersions(a, b) {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] - pb[i];
  return 0;
}

/**
 * The stored versions to delete so `keep` remain, newest first. The version
 * being published always stays, and names that aren't versions are never
 * touched (they aren't ours to prune).
 */
export function versionsToPrune(stored, keep, current) {
  assertVersion(current);
  if (!Number.isInteger(keep) || keep < 1)
    throw new Error("keep must be a whole number of at least 1");
  const versions = [...new Set(stored.filter((v) => VERSION.test(v)))]
    .sort(compareVersions)
    .reverse();
  const kept = new Set([current, ...versions.filter((v) => v !== current).slice(0, keep - 1)]);
  return versions.filter((v) => !kept.has(v));
}

/** Left in a version's directory when it's pulled (pull-release.sh). */
export const PULLED = "PULLED";

/**
 * What the bucket's desktop/ keys say about each version. `released` holds the
 * versions latest.json once pointed at: r2-publish.sh archives latest.json in
 * the version's directory right before the switch, so a version whose publish
 * stopped halfway isn't in it.
 */
export function storedReleases(keys) {
  const versions = new Set();
  const pulled = new Set();
  const released = new Set();
  for (const key of keys) {
    const [, version, file] = /^(?:staging\/)?desktop\/([^/]+)\/(.+)$/u.exec(key) ?? [];
    if (!version || !VERSION.test(version)) continue;
    versions.add(version);
    if (file === PULLED) pulled.add(version);
    if (file === "latest.json") released.add(version);
  }
  return { versions: [...versions], pulled, released };
}

/** Why `version` may not go to production, or null. Never backwards, never reused. */
export function publishRefusal({ version, live, keys }) {
  assertVersion(version);
  const { versions, pulled } = storedReleases(keys);
  if (pulled.has(version)) return `${version} was pulled; release a higher version`;
  const newest = [...versions, ...(live ? [live] : [])].sort(compareVersions).at(-1);
  if (newest && compareVersions(newest, version) > 0) {
    return `${newest} is already published and higher than ${version}; release a higher version`;
  }
  return null;
}

/** The release to offer again when `version` is pulled, or null. */
export function previousRelease(version, keys) {
  const { pulled, released } = storedReleases(keys);
  const older = [...released].filter((v) => !pulled.has(v) && compareVersions(v, version) < 0);
  return older.sort(compareVersions).at(-1) ?? null;
}

export function sha256Sums(entries) {
  return `${Object.keys(entries)
    .sort()
    .map((name) => `${entries[name].sha256}  ${name}`)
    .join("\n")}\n`;
}

// Which published runtime artifacts each OS downloads, by the app's name for
// the OS. Windows runs the Linux image in WSL and the Mac app in a VM.
const RUNTIME_DOWNLOADS = Object.freeze({
  windows: (a) => a.platform === "linux-amd64" && a.role === "rootfs-vhdx",
  linux: (a) => a.platform === "linux-amd64" && a.role === "rootfs-tar",
  macos: (a) => a.platform === "macos-arm64",
});

/** The runtime this release downloads on first start, from its manifest. */
export function runtimeSizes(manifest) {
  const sizes = {};
  for (const [os, wanted] of Object.entries(RUNTIME_DOWNLOADS)) {
    const size = manifest.artifacts.filter(wanted).reduce((sum, a) => sum + a.size, 0);
    if (!Number.isSafeInteger(size) || size <= 0)
      throw new Error(`runtime manifest has no download for ${os}`);
    sizes[os] = size;
  }
  return { version: manifest.runtime_version, sizes };
}

/**
 * entries: file name -> { size, sha256 } for every release file.
 * signatures: file name -> Tauri signature (.sig content) for the updater
 * bundles; all of SIGNED_ROLES or none.
 * runtime: what runtimeSizes returned, when it's known.
 */
export function buildLatest({
  version,
  target,
  pubDate,
  commit,
  entries,
  signatures = {},
  runtime,
}) {
  const files = releaseFiles(version);
  if (commit !== undefined && !/^[0-9a-f]{40}$/u.test(commit)) {
    throw new Error(`not a full commit sha: ${commit}`);
  }
  const base = baseUrl(target);
  const url = (name) => `${base}/${versionDir(version)}/${name}`;
  for (const name of Object.values(files)) {
    if (!entries[name]) throw new Error(`missing release file ${name}`);
  }
  const signed = SIGNED_ROLES.filter((role) => signatures[files[role]]);
  if (signed.length !== 0 && signed.length !== SIGNED_ROLES.length) {
    const missing = SIGNED_ROLES.filter((role) => !signatures[files[role]]).map((r) => files[r]);
    throw new Error(`some updater bundles are signed and some aren't: ${missing.join(", ")}`);
  }
  const download = (role) => ({
    file: files[role],
    url: url(files[role]),
    alias: `${base}/latest/${ALIAS_NAMES[role]}`,
    size: entries[files[role]].size,
    sha256: entries[files[role]].sha256,
  });
  const latest = {
    version,
    pub_date: pubDate,
    ...(commit ? { commit } : {}),
    notes: "",
    downloads: {
      windows: download("windows"),
      macos: download("macos"),
      appimage: download("appimage"),
      deb: download("deb"),
      sha256sums: url("SHA256SUMS"),
      sha256sums_minisig: url("SHA256SUMS.minisig"),
    },
  };
  if (signed.length === SIGNED_ROLES.length) {
    latest.platforms = Object.fromEntries(
      UPDATER_TARGETS.map(([key, role]) => [
        key,
        {
          url: url(files[role]),
          signature: signatures[files[role]].trim(),
          size: entries[files[role]].size,
        },
      ]),
    );
  }
  if (runtime) latest.runtime = runtime;
  return latest;
}

export async function sha256File(file) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

export async function assemble({
  dir,
  version,
  target,
  pubDate,
  commit,
  latestFile,
  runtimeManifest,
}) {
  const files = releaseFiles(version);
  const entries = {};
  const signatures = {};
  for (const name of Object.values(files)) {
    const file = path.join(dir, name);
    if (!existsSync(file)) throw new Error(`missing release file ${file}`);
    entries[name] = { size: statSync(file).size, sha256: await sha256File(file) };
  }
  for (const role of SIGNED_ROLES) {
    const sig = path.join(dir, `${files[role]}.sig`);
    if (existsSync(sig)) signatures[files[role]] = readFileSync(sig, "utf8");
  }
  // sign-release.sh assembles again without the manifest, so what the first
  // run learned from it is kept.
  const previous = path.join(dir, "latest.json");
  let runtime;
  if (runtimeManifest) runtime = runtimeSizes(JSON.parse(readFileSync(runtimeManifest, "utf8")));
  else if (existsSync(previous)) runtime = JSON.parse(readFileSync(previous, "utf8")).runtime;
  const latest = buildLatest({ version, target, pubDate, commit, entries, signatures, runtime });
  writeFileSync(path.join(dir, "SHA256SUMS"), sha256Sums(entries));
  const out = latestFile ?? path.join(dir, "latest.json");
  mkdirSync(path.dirname(out), { recursive: true });
  writeFileSync(out, `${JSON.stringify(latest, null, 2)}\n`);
  return { signed: Boolean(latest.platforms), files: Object.keys(entries).length };
}

export function appVersions(root) {
  const app = path.join(root, "apps/desktop");
  const tauri = JSON.parse(
    readFileSync(path.join(app, "src-tauri/tauri.conf.json"), "utf8"),
  ).version;
  const pkg = JSON.parse(readFileSync(path.join(app, "package.json"), "utf8")).version;
  const cargo = /^\[package\][^[]*?^version\s*=\s*"([^"]+)"/msu.exec(
    readFileSync(path.join(app, "src-tauri/Cargo.toml"), "utf8"),
  )?.[1];
  return { "tauri.conf.json": tauri, "package.json": pkg, "Cargo.toml": cargo };
}

/**
 * The version a Tauri signature is bound to (`tauri signer sign --app-version`):
 * the trusted comment's tab-separated `version:` field, or null. The shell's
 * updater runs with requireSignedVersion, so it refuses a bundle without it.
 */
export function signedVersion(trustedComment) {
  for (const field of trustedComment.split("\t")) {
    if (field.startsWith("version:")) return field.slice("version:".length);
  }
  return null;
}

/**
 * Checks <file>.sig for each file against the trusted Tauri public keys and,
 * with appVersion, that each signature is bound to that version.
 */
export function verifyFiles(files, pubkeys, appVersion) {
  const keys = pubkeys.map(parsePublicKey);
  return files.map((file) => {
    const { keyId, trustedComment } = verifySignature(
      readFileSync(file),
      readFileSync(`${file}.sig`, "utf8"),
      keys,
    );
    if (appVersion !== undefined) {
      const signed = signedVersion(trustedComment);
      if (signed !== appVersion) {
        throw new Error(
          `${path.basename(file)} is signed for version ${signed ?? "(none)"}, not ${appVersion}`,
        );
      }
    }
    return { file: path.basename(file), keyId };
  });
}

const stdinLines = () => readFileSync(0, "utf8").split(/\s+/u).filter(Boolean);

async function main(argv) {
  const [command, ...rest] = argv;
  const { values, positionals } = parseArgs({
    args: rest,
    allowPositionals: true,
    options: {
      pubkey: { type: "string", multiple: true },
      "app-version": { type: "string" },
      dir: { type: "string" },
      version: { type: "string" },
      target: { type: "string" },
      "pub-date": { type: "string" },
      commit: { type: "string" },
      latest: { type: "string" },
      live: { type: "string" },
      keep: { type: "string" },
      "runtime-manifest": { type: "string" },
      root: { type: "string" },
    },
  });
  switch (command) {
    case "assemble": {
      const pubDate = values["pub-date"] ?? new Date().toISOString().replace(/\.\d+Z$/u, "Z");
      const result = await assemble({
        dir: values.dir,
        version: values.version,
        target: values.target,
        pubDate,
        commit: values.commit,
        latestFile: values.latest,
        runtimeManifest: values["runtime-manifest"],
      });
      console.log(JSON.stringify(result));
      return 0;
    }
    case "aliases":
      for (const [file, alias] of aliases(values.version)) console.log(`${file} ${alias}`);
      return 0;
    case "base-url":
      console.log(baseUrl(values.target));
      return 0;
    case "prune": {
      // A pulled version keeps its files and its marker: the marker is what
      // stops the number from being used again.
      const { versions, pulled } = storedReleases(stdinLines());
      const stored = versions.filter((v) => !pulled.has(v));
      for (const v of versionsToPrune(stored, Number(values.keep), values.version)) console.log(v);
      return 0;
    }
    case "can-publish": {
      const refusal = publishRefusal({
        version: values.version,
        live: values.live || null,
        keys: stdinLines(),
      });
      if (refusal) throw new Error(refusal);
      return 0;
    }
    case "previous": {
      const previous = previousRelease(values.version, stdinLines());
      if (previous) console.log(previous);
      return 0;
    }
    case "check-version": {
      assertVersion(values.version);
      const found = appVersions(values.root ?? process.cwd());
      const wrong = Object.entries(found).filter(([, v]) => v !== values.version);
      for (const [file, v] of wrong) console.error(`${file} says ${v}, not ${values.version}`);
      return wrong.length === 0 ? 0 : 1;
    }
    case "verify": {
      if (!values.pubkey?.length || positionals.length === 0)
        throw new Error("verify needs --pubkey and files");
      for (const { file, keyId } of verifyFiles(positionals, values.pubkey, values["app-version"]))
        console.log(`${file}: signed by ${keyId}`);
      return 0;
    }
    default:
      console.error(
        "usage: desktop-release.mjs assemble|aliases|base-url|can-publish|prune|previous|check-version|verify ...",
      );
      return 2;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err) => {
      console.error(err.message);
      process.exit(1);
    },
  );
}
