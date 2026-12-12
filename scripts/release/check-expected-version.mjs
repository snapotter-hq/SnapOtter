#!/usr/bin/env node

// Refuses a dispatch whose expected_version differs from the version the
// commits produce. The release workflow runs this before semantic-release, so a
// mismatch fails while everything is still untagged.
import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import semanticRelease from "semantic-release";

const SEMVER =
  /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?(\+[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?$/;

export function assertExpectedVersion(expected, actual) {
  const normalized = expected.replace(/^v/, "");
  if (!SEMVER.test(normalized)) {
    throw new Error(`"${expected}" is not a semantic version.`);
  }
  if (normalized !== actual) {
    throw new Error(
      `Expected version ${normalized} but the commits produce ${actual}. Nothing was tagged.`,
    );
  }
  return normalized;
}

// The analyzer options have to match the real run exactly, so read them from
// .releaserc.json instead of repeating the preset here.
export function commitAnalyzerOptions(root = process.cwd()) {
  const releaseConfig = JSON.parse(readFileSync(path.join(root, ".releaserc.json"), "utf8"));
  const analyzer = releaseConfig.plugins.find(
    (plugin) =>
      (Array.isArray(plugin) ? plugin[0] : plugin) === "@semantic-release/commit-analyzer",
  );
  if (!analyzer) {
    throw new Error(".releaserc.json has no @semantic-release/commit-analyzer entry.");
  }
  return Array.isArray(analyzer) ? (analyzer[1] ?? {}) : {};
}

// Only the analyzer is loaded. Running the full config in dry-run would still
// call the exec and git prepare plugins, which commit and push the version bump.
async function computedVersion(root) {
  const result = await semanticRelease({
    cwd: root,
    dryRun: true,
    plugins: [["@semantic-release/commit-analyzer", commitAnalyzerOptions(root)]],
  });
  if (result) return { source: "semantic-release", version: result.nextRelease.version };

  // Mirrors the release job's fallback: no releasable commits means the latest
  // tag is what a re-triggered run would publish.
  const latestTag = execFileSync("git", ["describe", "--tags", "--abbrev=0"], {
    cwd: root,
    encoding: "utf8",
  }).trim();
  if (!latestTag) {
    throw new Error("semantic-release computed no release and the repository has no tags.");
  }
  return { source: "latest tag", version: latestTag.replace(/^v/, "") };
}

async function main() {
  const [expected] = process.argv.slice(2);
  if (!expected) {
    process.stderr.write("Usage: check-expected-version.mjs <EXPECTED_VERSION> [--root PATH]\n");
    process.exitCode = 2;
    return;
  }
  const rootFlag = process.argv.indexOf("--root");
  const root = rootFlag === -1 ? process.cwd() : path.resolve(process.argv[rootFlag + 1] ?? "");

  try {
    const computed = await computedVersion(root);
    if (computed.source === "latest tag") {
      process.stdout.write(`No new release; the latest tag is v${computed.version}.\n`);
    }
    const version = assertExpectedVersion(expected, computed.version);
    process.stdout.write(`Expected version ${version} matches the ${computed.source}.\n`);
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}

if (
  process.argv[1] &&
  realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
) {
  await main();
}
