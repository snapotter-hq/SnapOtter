#!/usr/bin/env node

import { existsSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SEMVER =
  /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?(\+[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?$/;
const STABLE_SEMVER = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/;

const RELEASES_TAG_URL_PREFIX = "https://github.com/snapotter-hq/SnapOtter/releases/tag/v";

/** Docker Hub rejects repository overviews whose UTF-8 byte length exceeds 25,000 bytes. */
export const DOCKERHUB_MAX_BYTES = 25_000;
export const DOCKERHUB_BANNER_FILE = ".dockerhub-banner.md";

export const DOCKERHUB_BANNER_LINE =
  /^> \*\*SnapOtter (\d+\.\d+) is out\.\*\* The `latest` tag points at `(\d+\.\d+\.\d+)`[^\r\n]*/gm;

const EXACT_TAG_ROW = /^\| `\d+\.\d+\.\d+` \| Exact version \|(?=\r?$)/gm;
const MINOR_TAG_ROW = /^\| `\d+\.\d+` \| Latest patch in the \d+\.\d+\.x line \|(?=\r?$)/gm;
const MAJOR_TAG_ROW = /^\| `\d+` \| Latest minor in the \d+\.x line \|(?=\r?$)/gm;

function assertValidSemver(version) {
  if (typeof version !== "string" || !SEMVER.test(version)) {
    throw new Error(`Invalid semantic version: ${version}`);
  }
}

export function isStableSemver(version) {
  return typeof version === "string" && STABLE_SEMVER.test(version);
}

function normalizeBannerProse(rawProse) {
  if (typeof rawProse !== "string") {
    throw new Error(`Staged ${DOCKERHUB_BANNER_FILE} prose must be a string`);
  }
  const normalized = rawProse
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/^\s*(?:>\s*)+/, "").trim())
    .filter(Boolean)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();

  if (!normalized) {
    throw new Error(`Staged ${DOCKERHUB_BANNER_FILE} is empty`);
  }
  if (
    /^(?:\*\*)?SnapOtter\s+\d+\.\d+\s+is\s+out\b/i.test(normalized) ||
    normalized.includes("The `latest` tag points at") ||
    /\[release notes\]\([^)]*releases\/tag\/v/i.test(normalized)
  ) {
    throw new Error(
      `Staged ${DOCKERHUB_BANNER_FILE} must contain only the release summary prose (omit the banner header and release-notes link; they are generated from the release version)`,
    );
  }

  return /[.!?]["')\]*]*$/.test(normalized) ? normalized : `${normalized}.`;
}

export function buildReleaseBanner(version, bannerProse) {
  assertValidSemver(version);
  const stableMatch = STABLE_SEMVER.exec(version);
  if (!stableMatch) {
    throw new Error(`Cannot build a Docker Hub release banner for non-stable version: ${version}`);
  }
  const [, major, minor] = stableMatch;
  const minorLine = `${major}.${minor}`;
  const prefix = `> **SnapOtter ${minorLine} is out.** The \`latest\` tag points at \`${version}\`.`;
  const suffix = `See the [release notes](${RELEASES_TAG_URL_PREFIX}${version}).`;

  if (bannerProse === undefined) {
    return `${prefix} ${suffix}`;
  }
  const prose = normalizeBannerProse(bannerProse);
  return `${prefix} ${prose} ${suffix}`;
}

function matchExactlyOnce(source, pattern, label) {
  const re = new RegExp(pattern.source, pattern.flags);
  const matches = [...source.matchAll(re)];
  if (matches.length === 0) {
    throw new Error(`DOCKERHUB.md is missing ${label}`);
  }
  if (matches.length > 1) {
    throw new Error(`DOCKERHUB.md contains duplicate ${label}`);
  }
  return matches[0];
}

function replaceExactlyOnce(source, pattern, replacement, label) {
  matchExactlyOnce(source, pattern, label);
  const re = new RegExp(pattern.source, pattern.flags);
  return source.replace(re, () => replacement);
}

export function updateDockerhubOverview(source, version, options = {}) {
  assertValidSemver(version);
  const stableMatch = STABLE_SEMVER.exec(version);
  if (!stableMatch) {
    return source;
  }

  const [, major, minor] = stableMatch;
  const minorLine = `${major}.${minor}`;
  const bannerMatch = matchExactlyOnce(source, DOCKERHUB_BANNER_LINE, "the release banner");
  const [currentBannerLine, currentMinor, currentExact] = bannerMatch;

  const bannerAlreadyMatchesVersion =
    currentMinor === minorLine &&
    currentExact === version &&
    currentBannerLine.includes(`${RELEASES_TAG_URL_PREFIX}${version})`);

  let next = source;
  if (options.bannerProse !== undefined) {
    const nextBanner = buildReleaseBanner(version, options.bannerProse);
    next = replaceExactlyOnce(next, DOCKERHUB_BANNER_LINE, nextBanner, "the release banner");
  } else if (!bannerAlreadyMatchesVersion) {
    const nextBanner = buildReleaseBanner(version);
    next = replaceExactlyOnce(next, DOCKERHUB_BANNER_LINE, nextBanner, "the release banner");
  }

  next = replaceExactlyOnce(
    next,
    EXACT_TAG_ROW,
    `| \`${version}\` | Exact version |`,
    "the exact version tag row",
  );
  next = replaceExactlyOnce(
    next,
    MINOR_TAG_ROW,
    `| \`${minorLine}\` | Latest patch in the ${minorLine}.x line |`,
    "the minor line tag row",
  );
  next = replaceExactlyOnce(
    next,
    MAJOR_TAG_ROW,
    `| \`${major}\` | Latest minor in the ${major}.x line |`,
    "the major line tag row",
  );

  const byteLength = Buffer.byteLength(next, "utf8");
  if (byteLength > DOCKERHUB_MAX_BYTES) {
    throw new Error(
      `DOCKERHUB.md exceeds Docker Hub's ${DOCKERHUB_MAX_BYTES}-byte full_description limit (${byteLength} bytes)`,
    );
  }

  return next;
}

export function syncDockerhubVersion(root, version) {
  assertValidSemver(version);
  if (!isStableSemver(version)) {
    return { updated: false, skipped: true, consumedBanner: false, byteLength: null };
  }

  const dockerhubPath = path.join(root, "DOCKERHUB.md");
  if (!existsSync(dockerhubPath)) {
    throw new Error(`DOCKERHUB.md not found at ${dockerhubPath}`);
  }

  const bannerPath = path.join(root, DOCKERHUB_BANNER_FILE);
  const hasBannerFile = existsSync(bannerPath);
  const bannerProse = hasBannerFile ? readFileSync(bannerPath, "utf8") : undefined;

  const source = readFileSync(dockerhubPath, "utf8");
  const next = updateDockerhubOverview(source, version, { bannerProse });
  const byteLength = Buffer.byteLength(next, "utf8");

  const updated = next !== source;
  if (updated) {
    writeFileSync(dockerhubPath, next, "utf8");
  }
  if (hasBannerFile) {
    rmSync(bannerPath);
  }

  return { updated, skipped: false, consumedBanner: hasBannerFile, byteLength };
}

function parseArgs(argv) {
  let version;
  let root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--root") {
      const value = argv[i + 1];
      if (!value) {
        throw new Error("Usage: sync-dockerhub-version.mjs <version> [--root path]");
      }
      root = path.resolve(value);
      i++;
    } else if (!version && !arg.startsWith("-")) {
      version = arg;
    } else {
      throw new Error("Usage: sync-dockerhub-version.mjs <version> [--root path]");
    }
  }
  if (!version) {
    throw new Error("Usage: sync-dockerhub-version.mjs <version> [--root path]");
  }
  return { version, root };
}

function main() {
  const { version, root } = parseArgs(process.argv.slice(2));

  const result = syncDockerhubVersion(root, version);
  if (result.skipped) {
    console.log(`Skipped DOCKERHUB.md sync for non-stable version ${version}`);
    return;
  }
  const suffix = result.consumedBanner ? ` (consumed ${DOCKERHUB_BANNER_FILE})` : "";
  console.log(
    `${result.updated ? "Updated" : "Verified"} DOCKERHUB.md -> ${version} (${result.byteLength} bytes)${suffix}`,
  );
}

if (
  process.argv[1] &&
  realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
)
  main();
