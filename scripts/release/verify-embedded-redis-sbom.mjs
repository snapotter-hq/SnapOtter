#!/usr/bin/env node
/**
 * Fail a release when its image SBOMs stop naming the embedded Redis pin.
 *
 * #734 replaced the packages.redis.io deb with a source build (the
 * redis-builder stage in docker/Dockerfile). syft still finds that binary: its
 * binary classifier reads the version out of /usr/local/bin/redis-server, so
 * both image SBOMs carry a `redis` component at `ARG REDIS_VERSION`
 * (`pkg:generic/redis@<version>` in CycloneDX, `versionInfo` and a purl
 * externalRef in SPDX). Nothing pinned that, though, so a syft bump, a
 * classifier change, or a moved binary could drop the component and every
 * release would still look complete (#5834).
 *
 * This script reads the pin with the same parser as the daily freshness check
 * and requires every SBOM it is given to name that exact version. The release
 * workflow runs it on both image SBOMs after syft writes them and before they
 * are uploaded or the manifest is created.
 *
 * Trivy is not covered here because it cannot be: its vulnerability scanner
 * only reads package databases and Go/Rust binaries, so a source-built C
 * binary in /usr/local/bin has no data source. The periodic "Embedded Redis
 * Freshness" workflow is the drift alarm for that gap; this check keeps the
 * SBOM side of the record honest.
 *
 * Usage:
 *   node scripts/release/verify-embedded-redis-sbom.mjs [options] <sbom.json>...
 *
 *   --dockerfile <path>  Dockerfile that holds ARG REDIS_VERSION (default docker/Dockerfile)
 *   --summary <path>     append a markdown line to this file (GITHUB_STEP_SUMMARY)
 */

import { appendFileSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseRedisPin } from "../check-embedded-redis-freshness.mjs";

export const EXPECTED_NAME = "redis";

/** The purl syft's binary classifier emits for the embedded server. */
export function expectedPurl(version) {
  return `pkg:generic/${EXPECTED_NAME}@${version}`;
}

function isRedisEntry(entry) {
  if (typeof entry?.name !== "string") return false;
  if (entry.type === "file") return false; // the /usr/local/bin file entry, not the package
  return entry.name.toLowerCase() === EXPECTED_NAME;
}

/**
 * Every `redis` component must carry the pinned version. An entry without a
 * version means the classifier stopped reading the binary and fell back to a
 * bare file record; an entry with another version means the SBOM and the pin
 * have drifted apart. Both are failures, not warnings.
 */
function assertVersions(entries, pin, format, source) {
  const redisEntries = entries.filter(isRedisEntry);
  if (redisEntries.length === 0) {
    throw new Error(
      `${source}: ${format} has no "${EXPECTED_NAME}" package, so the embedded Redis ${pin.version} is absent from the release SBOM.`,
    );
  }

  const versioned = redisEntries.filter(
    (entry) => typeof entry.version === "string" && entry.version,
  );
  const unversioned = redisEntries.filter((entry) => !versioned.includes(entry));
  if (unversioned.length > 0) {
    throw new Error(
      `${source}: ${format} carries ${unversioned.length} "${EXPECTED_NAME}" entr${
        unversioned.length === 1 ? "y" : "ies"
      } without a version, so the embedded Redis ${pin.version} cannot be proven present.`,
    );
  }

  const wrong = versioned.filter((entry) => entry.version !== pin.version);
  if (wrong.length > 0) {
    const found = [...new Set(wrong.map((entry) => entry.version))].join(", ");
    throw new Error(
      `${source}: ${format} pins embedded Redis at ${found}, but ${expectedPurl(pin.version)} is what docker/Dockerfile builds. Update the pin and the SBOM source in the same release.`,
    );
  }

  const match = versioned[0];
  return {
    name: match.name,
    version: match.version,
    purl: typeof match.purl === "string" ? match.purl : expectedPurl(pin.version),
  };
}

export function verifyCycloneDX(document, pin, source = "CycloneDX SBOM") {
  if (document?.bomFormat !== "CycloneDX") {
    throw new Error(
      `${source}: not a CycloneDX document (bomFormat=${document?.bomFormat ?? "missing"}).`,
    );
  }
  const components = Array.isArray(document.components) ? document.components : [];
  return assertVersions(components, pin, "CycloneDX", source);
}

export function verifySpdx(document, pin, source = "SPDX SBOM") {
  if (typeof document?.spdxVersion !== "string") {
    throw new Error(`${source}: not an SPDX document (spdxVersion missing).`);
  }
  const packages = Array.isArray(document.packages) ? document.packages : [];
  const entries = packages
    .filter((entry) => isRedisEntry(entry))
    .map((entry) => ({
      ...entry,
      version: entry.versionInfo,
      purl: entry.externalRefs?.find((ref) => ref.referenceType === "purl")?.referenceLocator,
    }));
  return assertVersions(entries, pin, "SPDX", source);
}

export function verifySbom(document, pin, source = "SBOM") {
  if (document?.bomFormat === "CycloneDX") return verifyCycloneDX(document, pin, source);
  if (typeof document?.spdxVersion === "string") return verifySpdx(document, pin, source);
  throw new Error(`${source}: unrecognised SBOM format, expected CycloneDX or SPDX JSON.`);
}

function parseArgs(argv) {
  const options = { dockerfile: "docker/Dockerfile", summary: "", files: [] };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--dockerfile") options.dockerfile = argv[++index];
    else if (arg === "--summary") options.summary = argv[++index];
    else if (arg.startsWith("--")) throw new Error(`Unexpected option: ${arg}`);
    else options.files.push(arg);
  }
  if (options.files.length === 0) {
    throw new Error(
      "Usage: verify-embedded-redis-sbom.mjs [--dockerfile f] [--summary f] <sbom.json>...",
    );
  }
  if (!options.dockerfile) throw new Error("--dockerfile needs a path");
  return options;
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  const pin = parseRedisPin(readFileSync(path.resolve(options.dockerfile), "utf8"));

  const checked = [];
  for (const file of options.files) {
    const source = path.basename(file);
    let document;
    try {
      document = JSON.parse(readFileSync(path.resolve(file), "utf8"));
    } catch (error) {
      throw new Error(
        `${source}: could not read SBOM JSON (${error instanceof Error ? error.message : error}).`,
      );
    }
    const match = verifySbom(document, pin, source);
    checked.push(match);
    console.log(`${source}: embedded Redis ${match.version} (${match.purl}) is present.`);
  }

  console.log(
    `Embedded Redis ${pin.version} is recorded in all ${checked.length} release SBOM(s). Trivy has no data source for a source-built C binary, so the daily freshness workflow is its drift alarm.`,
  );

  if (options.summary) {
    appendFileSync(
      options.summary,
      `- Embedded Redis ${pin.version} is present in ${checked.length} release SBOM(s). Trivy cannot score a source-built C binary; the scheduled Embedded Redis Freshness workflow is its drift alarm.\n`,
    );
  }
}

/** Realpath both sides: through a symlink the plain paths differ and main() would silently never run. */
function isMain() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMain()) {
  try {
    main();
  } catch (error) {
    console.error(`::error::${error instanceof Error ? error.message : error}`);
    process.exitCode = 1;
  }
}
