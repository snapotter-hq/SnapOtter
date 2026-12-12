#!/usr/bin/env node
/**
 * Fail a release when its image SBOMs stop naming the embedded Redis pin.
 *
 * #734 replaced the packages.redis.io deb with a source build (the
 * redis-builder stage in docker/Dockerfile), which removed the deb metadata and
 * left Trivy unable to score Redis. #5878 repackages those verified binaries
 * into a local deb, so syft reads `redis-server` from the dpkg database and
 * both image SBOMs carry it at the deb version (`ARG REDIS_DEB_EPOCH`, `ARG
 * REDIS_VERSION`, `ARG REDIS_DEB_REVISION`). Nothing pinned that record,
 * though, so a syft bump, a packaging change, or a missed install could drop
 * the component and every release would still look complete (#5834).
 *
 * This script reads the pin with the same parser as the daily freshness check,
 * derives the deb version from the packaging ARGs, and requires every SBOM it
 * is given to name that exact version. The release workflow runs it on both
 * image SBOMs after syft writes them and before they are uploaded or the
 * manifest is created.
 *
 * Trivy now matches the deb against Ubuntu's redis advisories (the runtime base
 * is Ubuntu 24.04). The periodic "Embedded Redis Freshness" workflow still
 * watches the upstream pin, because Dependabot never sees `ARG REDIS_VERSION`.
 *
 * Usage:
 *   node scripts/release/verify-embedded-redis-sbom.mjs [options] <sbom.json>...
 *
 *   --dockerfile <path>  Dockerfile that holds the Redis build and deb ARGs (default docker/Dockerfile)
 *   --summary <path>     append a markdown line to this file (GITHUB_STEP_SUMMARY)
 */

import { appendFileSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseRedisPin } from "../check-embedded-redis-freshness.mjs";

export const EXPECTED_NAME = "redis-server";

/**
 * The deb version the Dockerfile installs: `<epoch>:<upstream>-<revision>`.
 *
 * The epoch is not cosmetic. Trivy compares an installed package against the
 * distro's fixed versions, and Ubuntu's redis carries epoch 5. Without the
 * same epoch, `8.10.1-1` sorts below every `5:7.0.15-...` fix and the release
 * gate reports dozens of CVEs the source build already contains.
 */
export function expectedDebVersion(dockerfile, version) {
  const epoch = /^ARG REDIS_DEB_EPOCH=(\d+)\s*$/m.exec(dockerfile)?.[1];
  const revision = /^ARG REDIS_DEB_REVISION=(\S+)\s*$/m.exec(dockerfile)?.[1];

  if (!epoch) {
    throw new Error(
      'docker/Dockerfile no longer declares "ARG REDIS_DEB_EPOCH=<n>", so the installed deb version cannot be derived from the Redis pin.',
    );
  }
  if (!revision) {
    throw new Error(
      'docker/Dockerfile no longer declares "ARG REDIS_DEB_REVISION=<revision>", so the installed deb version cannot be derived from the Redis pin.',
    );
  }
  return `${epoch}:${version}-${revision}`;
}

/** The purl syft emits for the locally built deb on the Ubuntu 24.04 base. */
export function expectedPurl(version) {
  return `pkg:deb/ubuntu/${EXPECTED_NAME}@${encodeURIComponent(version)}?distro=ubuntu-24.04&upstream=redis`;
}

function isRedisEntry(entry) {
  if (typeof entry?.name !== "string") return false;
  if (entry.type === "file") return false; // the /usr/local/bin file entry, not the package
  return entry.name.toLowerCase() === EXPECTED_NAME;
}

/**
 * Every `redis-server` component must carry the installed deb version. An entry
 * without a version means the package database record lost its version; an
 * entry with another version means the SBOM and the packaging ARGs have drifted
 * apart. Both are failures, not warnings.
 */
function assertVersions(entries, pin, debVersion, format, source) {
  const redisEntries = entries.filter(isRedisEntry);
  if (redisEntries.length === 0) {
    throw new Error(
      `${source}: ${format} has no "${EXPECTED_NAME}" package, so the embedded Redis ${debVersion} is absent from the release SBOM.`,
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
      } without a version, so the embedded Redis ${debVersion} cannot be proven present.`,
    );
  }

  const wrong = versioned.filter((entry) => entry.version !== debVersion);
  if (wrong.length > 0) {
    const found = [...new Set(wrong.map((entry) => entry.version))].join(", ");
    throw new Error(
      `${source}: ${format} pins embedded Redis at ${found}, but ${expectedPurl(debVersion)} is what docker/Dockerfile builds from ${pin.version}. Update the pin and the SBOM source in the same release.`,
    );
  }

  const match = versioned[0];
  return {
    name: match.name,
    version: match.version,
    purl: typeof match.purl === "string" ? match.purl : expectedPurl(debVersion),
  };
}

export function verifyCycloneDX(document, pin, debVersion, source = "CycloneDX SBOM") {
  if (document?.bomFormat !== "CycloneDX") {
    throw new Error(
      `${source}: not a CycloneDX document (bomFormat=${document?.bomFormat ?? "missing"}).`,
    );
  }
  const components = Array.isArray(document.components) ? document.components : [];
  return assertVersions(components, pin, debVersion, "CycloneDX", source);
}

export function verifySpdx(document, pin, debVersion, source = "SPDX SBOM") {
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
  return assertVersions(entries, pin, debVersion, "SPDX", source);
}

export function verifySbom(document, pin, debVersion, source = "SBOM") {
  if (document?.bomFormat === "CycloneDX")
    return verifyCycloneDX(document, pin, debVersion, source);
  if (typeof document?.spdxVersion === "string")
    return verifySpdx(document, pin, debVersion, source);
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
  const dockerfile = readFileSync(path.resolve(options.dockerfile), "utf8");
  const pin = parseRedisPin(dockerfile);
  const debVersion = expectedDebVersion(dockerfile, pin.version);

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
    const match = verifySbom(document, pin, debVersion, source);
    checked.push(match);
    console.log(`${source}: embedded Redis ${match.version} (${match.purl}) is present.`);
  }

  console.log(
    `Embedded Redis ${pin.version} (deb ${debVersion}) is recorded in all ${checked.length} release SBOM(s). Trivy reads that dpkg record against the Ubuntu tracker; the daily freshness workflow still watches the upstream pin.`,
  );

  if (options.summary) {
    appendFileSync(
      options.summary,
      `- Embedded Redis ${pin.version} (deb ${debVersion}) is present in ${checked.length} release SBOM(s). Trivy reads the dpkg record against the Ubuntu tracker; the scheduled Embedded Redis Freshness workflow still watches the upstream pin.\n`,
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
