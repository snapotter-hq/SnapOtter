#!/usr/bin/env node
// runtime-manifest.json: the signed index of one desktop runtime version. The
// desktop shell parses the same fields, so a change here is a schema change:
// bump SCHEMA and teach the shell first. The format is documented in the
// desktop runtime artifacts plan.
import { createHash } from "node:crypto";
import { createReadStream, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

export const SCHEMA = 1;
export const MANIFEST_FILE = "runtime-manifest.json";
export const PLATFORM_ROLES = Object.freeze({
  "linux-amd64": Object.freeze(["rootfs-tar"]),
  "macos-arm64": Object.freeze(["rootfs-ext4", "kernel", "initrd"]),
});
// Artifacts a platform may also carry. Each installs on its own in place of
// the platform's roles, for a shell that asks for it: Windows attaches the
// prebuilt rootfs-vhdx disk instead of unpacking the tar into its distro.
export const OPTIONAL_ROLES = Object.freeze({
  "linux-amd64": Object.freeze(["rootfs-vhdx"]),
  "macos-arm64": Object.freeze([]),
});
// Keys only the disk carries: its filesystem UUID, which the launcher finds
// the attached disk by, and the sha256 of the decompressed VHDX, which the
// shell checks before it attaches the file.
const DISK_KEYS = ["fs_uuid", "unpacked_sha256"];
const ROLE_SUFFIX = {
  "rootfs-tar": ".tar.zst",
  "rootfs-ext4": "-rootfs.img.zst",
  "rootfs-vhdx": "-rootfs.vhdx.zst",
  kernel: "-kernel.zst",
  initrd: "-initrd.zst",
};
const TOP_KEYS = [
  "schema",
  "runtime_version",
  "image_version",
  "image",
  "image_index_digest",
  "pg_major",
  "min_shell_version",
  "built_at",
  "source_revision",
  "artifacts",
];
const ARTIFACT_KEYS = [
  "platform",
  "role",
  "file",
  "size",
  "sha256",
  "unpacked_size",
  "installed_bytes",
  "image_digest",
];
// Own-property lookup: a platform named "constructor" must be unknown, not a TypeError.
const rolesFor = (platform) =>
  Object.hasOwn(PLATFORM_ROLES, platform)
    ? [...PLATFORM_ROLES[platform], ...OPTIONAL_ROLES[platform]]
    : undefined;
const isRealTime = (value) =>
  Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString() === value.replace("Z", ".000Z");
const IMAGE_REF = /^[a-z0-9][a-z0-9._/:@-]*$/;
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const RUNTIME_VERSION = /^((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*))-r([1-9]\d*)$/;
const DIGEST = /^sha256:[0-9a-f]{64}$/;
const SHA256 = /^[0-9a-f]{64}$/;
const GIT_SHA = /^[0-9a-f]{40}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const UTC_SECONDS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

export function runtimeVersion(imageVersion, revision) {
  if (!SEMVER.test(imageVersion)) {
    throw new Error(`image version must be MAJOR.MINOR.PATCH, got ${imageVersion}`);
  }
  if (!Number.isSafeInteger(revision) || revision < 1) {
    throw new Error(`revision must be a positive integer, got ${revision}`);
  }
  return `${imageVersion}-r${revision}`;
}

export function artifactFile(rv, platform, role) {
  if (!RUNTIME_VERSION.test(rv)) throw new Error(`not a runtime version: ${rv}`);
  if (!rolesFor(platform)?.includes(role)) {
    throw new Error(`${platform} has no ${role} artifact`);
  }
  return `snapotter-runtime-${rv}-${platform}${ROLE_SUFFIX[role]}`;
}

const isCount = (value) => Number.isSafeInteger(value) && value > 0;
const isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
const isString = (value, pattern) => typeof value === "string" && pattern.test(value);

function keyErrors(object, keys, where) {
  const errors = [];
  for (const key of Object.keys(object)) {
    if (!keys.includes(key)) errors.push(`${where}: unknown key ${key}`);
  }
  for (const key of keys) {
    if (!Object.hasOwn(object, key)) errors.push(`${where}: missing ${key}`);
  }
  return errors;
}

function artifactErrors(artifact, index, runtime, seen) {
  const where = `artifacts[${index}]`;
  if (!isObject(artifact)) return [`${where} is not an object`];
  const disk = artifact.role === "rootfs-vhdx";
  const errors = keyErrors(
    artifact,
    disk ? [...ARTIFACT_KEYS, ...DISK_KEYS] : ARTIFACT_KEYS,
    where,
  );
  const roles = rolesFor(artifact.platform);
  if (!roles) return [...errors, `${where}: unknown platform ${artifact.platform}`];
  if (!roles.includes(artifact.role)) {
    return [...errors, `${where}: ${artifact.platform} has no ${artifact.role} artifact`];
  }
  const key = `${artifact.platform}/${artifact.role}`;
  if (seen.has(key)) errors.push(`${where}: second ${key} artifact`);
  seen.set(key, artifact);
  if (runtime) {
    const expected = artifactFile(runtime, artifact.platform, artifact.role);
    if (artifact.file !== expected) errors.push(`${where}: file must be ${expected}`);
  }
  for (const field of ["size", "unpacked_size", "installed_bytes"]) {
    if (!isCount(artifact[field])) errors.push(`${where}: ${field} must be a positive integer`);
  }
  if (!isString(artifact.sha256, SHA256)) errors.push(`${where}: sha256 must be 64 lowercase hex`);
  if (!isString(artifact.image_digest, DIGEST)) {
    errors.push(`${where}: image_digest must be sha256:<64 hex>`);
  }
  if (disk && !isString(artifact.fs_uuid, UUID)) {
    errors.push(`${where}: fs_uuid must be a lowercase UUID`);
  }
  if (disk && !isString(artifact.unpacked_sha256, SHA256)) {
    errors.push(`${where}: unpacked_sha256 must be 64 lowercase hex`);
  }
  return errors;
}

export function validateManifest(manifest, { requireAllPlatforms = false } = {}) {
  if (!isObject(manifest)) return ["manifest is not an object"];
  const errors = keyErrors(manifest, TOP_KEYS, "manifest");
  if (manifest.schema !== SCHEMA) errors.push(`schema must be ${SCHEMA}`);
  const version = RUNTIME_VERSION.exec(
    typeof manifest.runtime_version === "string" ? manifest.runtime_version : "",
  );
  if (!version) errors.push("runtime_version must be MAJOR.MINOR.PATCH-rN");
  else if (version[1] !== manifest.image_version) {
    errors.push("runtime_version must start with image_version");
  }
  if (!isString(manifest.image_version, SEMVER))
    errors.push("image_version must be MAJOR.MINOR.PATCH");
  if (!isString(manifest.image, IMAGE_REF)) {
    errors.push("image must be a lowercase image reference");
  }
  if (!isString(manifest.image_index_digest, DIGEST)) {
    errors.push("image_index_digest must be sha256:<64 hex>");
  }
  if (!Number.isInteger(manifest.pg_major) || manifest.pg_major < 10 || manifest.pg_major > 99) {
    errors.push("pg_major must be an integer from 10 to 99");
  }
  if (!isString(manifest.min_shell_version, SEMVER)) {
    errors.push("min_shell_version must be MAJOR.MINOR.PATCH");
  }
  if (!isString(manifest.built_at, UTC_SECONDS) || !isRealTime(manifest.built_at))
    errors.push("built_at must be YYYY-MM-DDTHH:MM:SSZ");
  if (!isString(manifest.source_revision, GIT_SHA)) {
    errors.push("source_revision must be a 40-character git sha");
  }
  if (!Array.isArray(manifest.artifacts) || manifest.artifacts.length === 0) {
    errors.push("artifacts must be a non-empty array");
    return errors;
  }
  const seen = new Map();
  manifest.artifacts.forEach((artifact, index) => {
    errors.push(
      ...artifactErrors(artifact, index, version ? manifest.runtime_version : null, seen),
    );
  });
  for (const [platform, roles] of Object.entries(PLATFORM_ROLES)) {
    const required = roles.filter((role) => seen.has(`${platform}/${role}`));
    const present = rolesFor(platform).filter((role) => seen.has(`${platform}/${role}`));
    if (present.length > 0 && required.length < roles.length) {
      errors.push(`${platform} is incomplete: needs ${roles.join(", ")}`);
    }
    if (present.length === 0 && requireAllPlatforms) errors.push(`${platform} is missing`);
    const digests = new Set(present.map((role) => seen.get(`${platform}/${role}`).image_digest));
    if (digests.size > 1) errors.push(`${platform} artifacts come from different images`);
  }
  return errors;
}

const ORDER = Object.keys(PLATFORM_ROLES).flatMap((platform) =>
  rolesFor(platform).map((role) => `${platform}/${role}`),
);

export function buildManifest({
  parts,
  imageVersion,
  revision,
  image,
  imageIndexDigest,
  minShellVersion,
  builtAt,
  sourceRevision,
}) {
  const rv = runtimeVersion(imageVersion, revision);
  for (const part of parts) {
    if (part.runtime_version !== rv) {
      throw new Error(`parts-${part.platform}.json is for ${part.runtime_version}, not ${rv}`);
    }
  }
  const pgMajors = [...new Set(parts.map((part) => part.pg_major))];
  if (pgMajors.length !== 1) {
    throw new Error(`the platforms disagree on pg_major: ${pgMajors.join(", ")}`);
  }
  const rank = (artifact) => ORDER.indexOf(`${artifact.platform}/${artifact.role}`);
  const artifacts = parts.flatMap((part) => part.artifacts).sort((a, b) => rank(a) - rank(b));
  const manifest = {
    schema: SCHEMA,
    runtime_version: rv,
    image_version: imageVersion,
    image,
    image_index_digest: imageIndexDigest,
    pg_major: pgMajors[0],
    min_shell_version: minShellVersion,
    built_at: builtAt,
    source_revision: sourceRevision,
    artifacts,
  };
  const errors = validateManifest(manifest);
  if (errors.length > 0) throw new Error(errors.join("\n"));
  return manifest;
}

export const serializeManifest = (manifest) => `${JSON.stringify(manifest, null, 2)}\n`;

export async function sha256File(file) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

export async function artifactEntry(
  dir,
  rv,
  platform,
  role,
  unpackedSize,
  installedBytes,
  imageDigest,
  disk,
) {
  const file = artifactFile(rv, platform, role);
  const full = path.join(dir, file);
  const entry = {
    platform,
    role,
    file,
    size: statSync(full).size,
    sha256: await sha256File(full),
    unpacked_size: unpackedSize,
    installed_bytes: installedBytes,
    image_digest: imageDigest,
  };
  if (disk) {
    entry.fs_uuid = disk.fsUuid;
    entry.unpacked_sha256 = disk.unpackedSha256;
  }
  return entry;
}

export async function fileErrors(dir, manifest) {
  const errors = [];
  for (const artifact of manifest.artifacts) {
    if (typeof artifact.file !== "string" || path.basename(artifact.file) !== artifact.file) {
      errors.push(`${artifact.file} is not a bare file name`);
      continue;
    }
    const full = path.join(dir, artifact.file);
    let size;
    try {
      size = statSync(full).size;
    } catch {
      errors.push(`${artifact.file} is missing`);
      continue;
    }
    if (size !== artifact.size) {
      errors.push(`${artifact.file} is ${size} bytes, the manifest says ${artifact.size}`);
    } else if ((await sha256File(full)) !== artifact.sha256) {
      errors.push(`${artifact.file} does not match its sha256`);
    }
  }
  return errors;
}

const OPTIONS = {
  dir: { type: "string" },
  platform: { type: "string" },
  role: { type: "string" },
  "runtime-version": { type: "string" },
  "image-version": { type: "string" },
  revision: { type: "string" },
  image: { type: "string" },
  "index-digest": { type: "string" },
  "image-digest": { type: "string" },
  "pg-major": { type: "string" },
  "min-shell-version": { type: "string" },
  "source-revision": { type: "string" },
  "built-at": { type: "string" },
  entry: { type: "string", multiple: true },
  "require-all-platforms": { type: "boolean", default: false },
};

async function writePart(values, need) {
  const dir = need("dir");
  const platform = need("platform");
  const rv = need("runtime-version");
  const artifacts = [];
  for (const spec of values.entry ?? []) {
    // The disk's entry adds its filesystem UUID and decompressed sha256.
    const match = /^([a-z0-9-]+)=(\d+),(\d+)(?:,([0-9a-f-]+),([0-9a-f]+))?$/.exec(spec);
    if (!match) {
      throw new Error(
        `--entry must be role=unpacked_size,installed_bytes[,fs_uuid,unpacked_sha256], got ${spec}`,
      );
    }
    if ((match[1] === "rootfs-vhdx") !== (match[4] !== undefined)) {
      throw new Error(`only a rootfs-vhdx entry carries fs_uuid,unpacked_sha256, got ${spec}`);
    }
    artifacts.push(
      await artifactEntry(
        dir,
        rv,
        platform,
        match[1],
        Number(match[2]),
        Number(match[3]),
        need("image-digest"),
        match[4] && { fsUuid: match[4], unpackedSha256: match[5] },
      ),
    );
  }
  if (!rolesFor(platform)) throw new Error(`unknown platform ${platform}`);
  const want = [...PLATFORM_ROLES[platform]].sort();
  const got = artifacts
    .map((artifact) => artifact.role)
    .filter((role) => !OPTIONAL_ROLES[platform].includes(role))
    .sort();
  if (want.length === 0 || JSON.stringify(got) !== JSON.stringify(want)) {
    throw new Error(`${platform} needs entries for ${want.join(", ")}`);
  }
  const part = { platform, runtime_version: rv, pg_major: Number(need("pg-major")), artifacts };
  writeFileSync(path.join(dir, `parts-${platform}.json`), `${JSON.stringify(part, null, 2)}\n`);
  console.log(`parts-${platform}.json: ${artifacts.length} artifact(s)`);
}

async function writeManifest(values, need) {
  const dir = need("dir");
  const parts = readdirSync(dir)
    .filter((file) => /^parts-[a-z0-9-]+\.json$/.test(file))
    .sort()
    .map((file) => JSON.parse(readFileSync(path.join(dir, file), "utf8")));
  if (parts.length === 0) throw new Error(`no parts-*.json in ${dir}`);
  const manifest = buildManifest({
    parts,
    imageVersion: need("image-version"),
    revision: Number(need("revision")),
    image: need("image"),
    imageIndexDigest: need("index-digest"),
    minShellVersion: need("min-shell-version"),
    builtAt: values["built-at"] ?? new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
    sourceRevision: need("source-revision"),
  });
  if (path.basename(path.resolve(dir)) !== manifest.runtime_version) {
    throw new Error(`${dir} must be named ${manifest.runtime_version}`);
  }
  const errors = await fileErrors(dir, manifest);
  if (errors.length > 0) throw new Error(errors.join("\n"));
  writeFileSync(path.join(dir, MANIFEST_FILE), serializeManifest(manifest));
  console.log(
    `${MANIFEST_FILE}: ${manifest.runtime_version}, ${manifest.artifacts.length} artifacts`,
  );
}

async function checkManifest(values, need) {
  const dir = need("dir");
  const manifest = JSON.parse(readFileSync(path.join(dir, MANIFEST_FILE), "utf8"));
  const errors = validateManifest(manifest, {
    requireAllPlatforms: values["require-all-platforms"],
  });
  if (errors.length === 0) errors.push(...(await fileErrors(dir, manifest)));
  if (errors.length > 0) throw new Error(errors.join("\n"));
  console.log(`ok ${manifest.runtime_version}: ${manifest.artifacts.length} artifacts`);
}

async function main(argv) {
  const [command, ...rest] = argv;
  const { values } = parseArgs({ args: rest, options: OPTIONS });
  const need = (name) => {
    const value = values[name];
    if (value === undefined || value === "") throw new Error(`--${name} is required`);
    return value;
  };
  if (command === "name") {
    console.log(artifactFile(need("runtime-version"), need("platform"), need("role")));
  } else if (command === "part") {
    await writePart(values, need);
  } else if (command === "build") {
    await writeManifest(values, need);
  } else if (command === "check") {
    await checkManifest(values, need);
  } else {
    throw new Error("usage: runtime-manifest.mjs name|part|build|check [options]");
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
