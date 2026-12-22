import { execFileSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { compareVersions } from "../../../scripts/desktop/desktop-release.mjs";
import { setDesktopVersion } from "../../../scripts/desktop/set-version.mjs";
import {
  DOCKERHUB_BANNER_FILE,
  DOCKERHUB_BANNER_LINE,
  DOCKERHUB_MAX_BYTES,
  syncDockerhubVersion,
  updateDockerhubOverview,
} from "../../../scripts/sync-dockerhub-version.mjs";
import {
  COMPOSE_LINK_VERSION,
  updateReleaseReferences,
} from "../../../scripts/sync-published-docs-version.mjs";

const root = process.cwd();
const rootPackage = JSON.parse(readFileSync(path.resolve(root, "package.json"), "utf8"));
const releaseVersionPolicyPath = path.resolve(root, "config/release-version-policy.json");

function releaseVersionPolicy(): {
  legacyBundleImageVersion: string;
  openapiVersion: string;
} {
  expect(existsSync(releaseVersionPolicyPath), "release version policy is missing").toBe(true);
  return JSON.parse(readFileSync(releaseVersionPolicyPath, "utf8"));
}

function workspaceManifests(): string[] {
  return ["apps", "packages"].flatMap((group) =>
    readdirSync(path.resolve(root, group))
      .map((name) => path.join(group, name, "package.json"))
      .filter((manifest) => existsSync(path.resolve(root, manifest))),
  );
}

function releasePages(): string[] {
  const pages = ["apps/docs/guide/getting-started.md", "apps/docs/guide/security.md"];
  for (const locale of readdirSync(path.resolve(root, "apps/docs"))) {
    for (const page of ["getting-started.md", "security.md"]) {
      const candidate = path.join("apps/docs", locale, "guide", page);
      if (existsSync(path.resolve(root, candidate))) pages.push(candidate);
    }
  }
  return pages;
}

describe("release version domains", () => {
  it("keeps every private workspace package on the root release version", () => {
    for (const manifest of workspaceManifests()) {
      const packageJson = JSON.parse(readFileSync(path.resolve(root, manifest), "utf8"));
      expect(packageJson.private, `${manifest} must remain private`).toBe(true);
      // A desktop-only release may be ahead; the desktop test below covers it.
      if (manifest === "apps/desktop/package.json") continue;
      expect(packageJson.version, `${manifest} must match the root release`).toBe(
        rootPackage.version,
      );
    }
  });

  it("makes the release sync script own every workspace manifest", () => {
    const syncScript = readFileSync(path.resolve(root, "scripts/sync-version.sh"), "utf8");

    for (const manifest of workspaceManifests()) {
      expect(syncScript, `${manifest} is missing from sync-version.sh`).toContain(`"${manifest}"`);
    }
  });

  it("commits every manifest changed by the release sync script", () => {
    const releaseConfig = JSON.parse(readFileSync(path.resolve(root, ".releaserc.json"), "utf8"));
    const gitPlugin = releaseConfig.plugins.find(
      (plugin: unknown) => Array.isArray(plugin) && plugin[0] === "@semantic-release/git",
    );
    expect(gitPlugin, "@semantic-release/git configuration is missing").toBeDefined();
    const assets = new Set<string>(gitPlugin[1].assets);

    for (const manifest of workspaceManifests()) {
      expect(assets.has(manifest), `${manifest} is missing from release commit assets`).toBe(true);
    }
  });

  it("keeps published release commands synchronized and commits their source pages", () => {
    const releaseConfig = JSON.parse(readFileSync(path.resolve(root, ".releaserc.json"), "utf8"));
    const gitPlugin = releaseConfig.plugins.find(
      (plugin: unknown) => Array.isArray(plugin) && plugin[0] === "@semantic-release/git",
    );
    const assets = new Set<string>(gitPlugin[1].assets);
    expect(assets).toContain("apps/docs/**/guide/getting-started.md");
    expect(assets).toContain("apps/docs/**/guide/security.md");

    const syncScript = readFileSync(path.resolve(root, "scripts/sync-version.sh"), "utf8");
    expect(syncScript).toContain('node "$ROOT/scripts/sync-published-docs-version.mjs" "$VERSION"');

    for (const page of releasePages()) {
      const source = readFileSync(path.resolve(root, page), "utf8");
      const versions = [
        ...(source.match(COMPOSE_LINK_VERSION) ?? []),
        ...[
          ...source.matchAll(
            /snapotter-v([0-9][0-9A-Za-z.+-]*?)-(?:release-subjects|image-linux-amd64-sbom)/g,
          ),
          ...source.matchAll(/snapotter\/snapotter:([0-9][0-9A-Za-z.+-]*)/g),
        ].map((match) => match[1]),
      ];
      expect(versions.length, `${page} must contain release-coupled examples`).toBeGreaterThan(0);
      expect(new Set(versions), `${page} has a stale release example`).toEqual(
        new Set([rootPackage.version]),
      );
    }
  });

  it("keeps every Compose link in the release pages in a shape the release sync rewrites", () => {
    // A link the release sync cannot rewrite (blob/main in #1035) pairs the pulled
    // latest image with settings the published release cannot honor.
    for (const page of releasePages()) {
      const source = readFileSync(path.resolve(root, page), "utf8");
      const links = [
        ...source.matchAll(/snapotter-hq\/snapotter\/[^\s)]*docker-compose[^\s)]*/gi),
      ].map((match) => match[0]);
      for (const link of links) {
        expect(
          updateReleaseReferences(link, "9.9.9"),
          `${page}: the release sync would leave ${link} stale; link the file at blob/v<version>`,
        ).toContain("9.9.9");
      }
    }
  });

  it("rewrites every published release-reference shape for the next version", () => {
    const fixtureRoot = mkdtempSync(path.join(tmpdir(), "snapotter-docs-version-"));
    const pages = ["guide/getting-started.md", "guide/security.md", "de/guide/security.md"].map(
      (page) => path.join(fixtureRoot, "apps/docs", page),
    );
    const fixture = [
      "https://raw.githubusercontent.com/snapotter-hq/SnapOtter/v1.9.0/docker/docker-compose.yml",
      "https://github.com/snapotter-hq/SnapOtter/blob/v1.9.0/docker/docker-compose.yml",
      "https://github.com/snapotter-hq/SnapOtter/blob/v1.9.0/docker/docker-compose-gpu.yml",
      "snapotter-v1.9.0-release-subjects.json",
      "snapotter-v1.9.0-image-linux-amd64-sbom.cdx.json",
      "snapotter-v1.9.0-image-linux-amd64-sbom.spdx.json",
      "snapotter/snapotter:1.9.0",
    ].join("\n");
    try {
      for (const page of pages) {
        mkdirSync(path.dirname(page), { recursive: true });
        writeFileSync(page, fixture);
      }
      const stdout = execFileSync(
        process.execPath,
        [
          path.resolve(root, "scripts/sync-published-docs-version.mjs"),
          "3.0.0-rc.1",
          "--root",
          fixtureRoot,
        ],
        { encoding: "utf8" },
      );
      expect(stdout).toContain("Updated 3 published documentation version file(s)");
      for (const page of pages) {
        const source = readFileSync(page, "utf8");
        expect(source).not.toContain("1.9.0");
        expect(source.match(/3\.0\.0-rc\.1/g)).toHaveLength(7);
      }
    } finally {
      rmSync(fixtureRoot, { force: true, recursive: true });
    }
  });

  it("keeps the desktop shell manifests on one version, never behind the root release", () => {
    const tauriDir = "apps/desktop/src-tauri";
    const read = (file: string) => readFileSync(path.resolve(root, tauriDir, file), "utf8");
    const conf = JSON.parse(read("tauri.conf.json"));
    expect(compareVersions(conf.version, rootPackage.version)).toBeGreaterThanOrEqual(0);
    expect(JSON.parse(read("../package.json")).version).toBe(conf.version);
    expect(read("Cargo.toml")).toMatch(
      new RegExp(`\\[package\\][^\\[]*\\nversion = "${conf.version}"`),
    );
    expect(read("Cargo.lock")).toContain(`name = "snapotter-desktop"\nversion = "${conf.version}"`);

    const syncScript = readFileSync(path.resolve(root, "scripts/sync-version.sh"), "utf8");
    const releaseConfig = JSON.parse(readFileSync(path.resolve(root, ".releaserc.json"), "utf8"));
    const gitPlugin = releaseConfig.plugins.find(
      (plugin: unknown) => Array.isArray(plugin) && plugin[0] === "@semantic-release/git",
    );
    for (const file of ["tauri.conf.json", "Cargo.toml", "Cargo.lock"]) {
      expect(syncScript, `${file} is missing from sync-version.sh`).toContain(file);
      expect(gitPlugin[1].assets).toContain(`${tauriDir}/${file}`);
    }
  });

  it("lets the desktop app get ahead for a fix, and a server release never lowers it", () => {
    const fixture = mkdtempSync(path.join(tmpdir(), "snapotter-desktop-version-"));
    try {
      const files = [
        "package.json",
        "src-tauri/tauri.conf.json",
        "src-tauri/Cargo.toml",
        "src-tauri/Cargo.lock",
      ].map((file) => path.join("apps/desktop", file));
      const before = files.map((file) => readFileSync(path.resolve(root, file), "utf8"));
      mkdirSync(path.join(fixture, "apps/desktop/src-tauri"), { recursive: true });
      files.forEach((file, i) => {
        writeFileSync(path.join(fixture, file), before[i]);
      });
      expect(setDesktopVersion(fixture, "90.1.2")).toBe("90.1.2");
      files.forEach((file, i) => {
        // One changed line each: no dependency's version moves.
        const was = before[i].split("\n");
        const changed = readFileSync(path.join(fixture, file), "utf8")
          .split("\n")
          .filter((line, n) => line !== was[n]);
        expect(changed, file).toEqual([expect.stringMatching(/version.*"90\.1\.2"/)]);
      });
      expect(setDesktopVersion(fixture, "90.1.1", { atLeast: true })).toBe("90.1.2");
      expect(setDesktopVersion(fixture, "90.2.0", { atLeast: true })).toBe("90.2.0");
    } finally {
      rmSync(fixture, { recursive: true, force: true });
    }
    const syncScript = readFileSync(path.resolve(root, "scripts/sync-version.sh"), "utf8");
    expect(syncScript).toContain('set-version.mjs" "$VERSION" --at-least');
  });

  it("ignores desktop tags when a server release falls back to the last tag", () => {
    const release = readFileSync(path.resolve(root, ".github/workflows/release.yml"), "utf8");
    for (const call of release.match(/git describe[^\n]*/g) ?? []) {
      expect(call).toContain("--match 'v[0-9]*'");
    }
  });

  it("rejects non-semver input before mutating release metadata", () => {
    const syncScript = readFileSync(path.resolve(root, "scripts/sync-version.sh"), "utf8");
    const validation = syncScript.indexOf('if [[ ! "$VERSION" =~');
    const firstMutation = syncScript.indexOf("PACKAGES=(");

    expect(validation, "sync-version.sh must validate semantic versions").toBeGreaterThan(0);
    expect(validation, "version validation must run before the mutation list").toBeLessThan(
      firstMutation,
    );
    expect(syncScript).toContain("Invalid semantic version");
  });

  it("keeps the OpenAPI version on the stable API-major domain", () => {
    const { openapiVersion } = releaseVersionPolicy();
    expect(openapiVersion).toMatch(/^[1-9]\d*\.0\.0$/);
    const specs = readdirSync(path.resolve(root, "apps/api/src"))
      .filter((name) => /^openapi(?:\.[A-Za-z-]+)?\.yaml$/.test(name))
      .sort();

    expect(specs).toHaveLength(21);
    for (const spec of specs) {
      const source = readFileSync(path.resolve(root, "apps/api/src", spec), "utf8");
      expect(source, `${spec} must publish API major ${openapiVersion}`).toMatch(
        new RegExp(`^  version: ${openapiVersion.replaceAll(".", "\\.")}$`, "m"),
      );
    }
  });

  it("documents the independent app, API-major, and legacy-bundle epochs", () => {
    const policy = releaseVersionPolicy();
    const developerGuide = readFileSync(path.resolve(root, "apps/docs/guide/developer.md"), "utf8");
    const manifest = JSON.parse(
      readFileSync(path.resolve(root, "docker/feature-manifest.json"), "utf8"),
    );

    expect(developerGuide).toContain("## Release version domains");
    expect(developerGuide).toContain("workspace packages and `APP_VERSION`");
    expect(developerGuide).toContain("OpenAPI `info.version`");
    expect(developerGuide).toContain("legacy feature-bundle storage epoch");
    expect(developerGuide).toContain("config/release-version-policy.json");
    expect(manifest.imageVersion).toBe(policy.legacyBundleImageVersion);
    expect(manifest.bundles.ocr.runtimeFormatVersion).toBe(3);
  });

  it("only points the release runbook at workflows that exist", () => {
    // RELEASE.md once told maintainers to dispatch attest.yml after the pipeline
    // absorbed it, so the post-release checklist sent them to a missing workflow.
    const runbook = readFileSync(path.resolve(root, "RELEASE.md"), "utf8");
    const named = new Set([...runbook.matchAll(/\b([a-z][a-z0-9-]*\.ya?ml)\b/g)].map((m) => m[1]));
    const workflows = new Set(readdirSync(path.resolve(root, ".github/workflows")));
    for (const file of named) {
      if (file.startsWith("docker-compose")) continue;
      expect(workflows.has(file), `RELEASE.md names ${file}, which is not a workflow`).toBe(true);
    }
  });

  it("keeps the Docker Hub release banner coherent and never ahead of the release", () => {
    const overview = readFileSync(path.resolve(root, "DOCKERHUB.md"), "utf8");
    const banner =
      /\*\*SnapOtter (\d+\.\d+) is out\.\*\* The `latest` tag points at `(\d+\.\d+\.\d+)`/.exec(
        overview,
      );
    expect(banner, "DOCKERHUB.md release banner is missing or reworded").not.toBeNull();
    const [, minorLine, exact] = banner as RegExpExecArray;

    expect(
      exact.startsWith(`${minorLine}.`),
      "banner minor line must match its exact version",
    ).toBe(true);
    expect(overview).toContain(`| \`${exact}\` | Exact version |`);
    expect(overview).toContain(`| \`${minorLine}\` | Latest patch in the ${minorLine}.x line |`);
    expect(overview).toContain(`releases/tag/v${exact})`);
    expect(
      Buffer.byteLength(overview, "utf8"),
      `DOCKERHUB.md exceeds Docker Hub's ${DOCKERHUB_MAX_BYTES}-byte limit`,
    ).toBeLessThanOrEqual(DOCKERHUB_MAX_BYTES);

    const [bannerMajor, bannerMinor, bannerPatch] = exact.split(".").map(Number);
    expect(overview).toContain(
      `| \`${bannerMajor}\` | Latest minor in the ${bannerMajor}.x line |`,
    );
    const [rootMajor, rootMinor, rootPatch] = rootPackage.version.split(".").map(Number);
    const ahead =
      bannerMajor > rootMajor ||
      (bannerMajor === rootMajor &&
        (bannerMinor > rootMinor || (bannerMinor === rootMinor && bannerPatch > rootPatch)));
    expect(ahead, `DOCKERHUB.md claims ${exact} but the repo is at ${rootPackage.version}`).toBe(
      false,
    );
  });

  it("syncs and commits DOCKERHUB.md during release preparation", () => {
    const releaseConfig = JSON.parse(readFileSync(path.resolve(root, ".releaserc.json"), "utf8"));
    const gitPlugin = releaseConfig.plugins.find(
      (plugin: unknown) => Array.isArray(plugin) && plugin[0] === "@semantic-release/git",
    );
    const assets = new Set<string>(gitPlugin[1].assets);
    expect(assets).toContain("DOCKERHUB.md");
    expect(assets).toContain(DOCKERHUB_BANNER_FILE);

    const syncScript = readFileSync(path.resolve(root, "scripts/sync-version.sh"), "utf8");
    expect(syncScript).toContain('node "$ROOT/scripts/sync-dockerhub-version.mjs" "$VERSION"');

    // Run the real sync-version.sh entrypoint against a temp repo slice to prove
    // DOCKERHUB.md is rewritten in the tagged release commit before tagging.
    const fixtureRoot = mkdtempSync(path.join(tmpdir(), "snapotter-sync-version-"));
    try {
      mkdirSync(path.join(fixtureRoot, "scripts/i18n/lib"), { recursive: true });
      for (const rel of [
        "scripts/sync-version.sh",
        "scripts/sync-published-docs-version.mjs",
        "scripts/sync-dockerhub-version.mjs",
        "scripts/manage-release-notes.mjs",
        "DOCKERHUB.md",
      ]) {
        copyFileSync(path.resolve(root, rel), path.join(fixtureRoot, rel));
      }
      chmodSync(path.join(fixtureRoot, "scripts/sync-version.sh"), 0o755);
      for (const file of readdirSync(path.resolve(root, "scripts/i18n/lib"))) {
        copyFileSync(
          path.resolve(root, "scripts/i18n/lib", file),
          path.join(fixtureRoot, "scripts/i18n/lib", file),
        );
      }

      const stdout = execFileSync(
        "bash",
        [path.join(fixtureRoot, "scripts/sync-version.sh"), "2.5.0"],
        {
          encoding: "utf8",
        },
      );
      expect(stdout).toContain("Updated DOCKERHUB.md -> 2.5.0");

      const updated = readFileSync(path.join(fixtureRoot, "DOCKERHUB.md"), "utf8");
      const bannerLine = updated.split("\n").find((line) => line.startsWith("> **SnapOtter"));
      expect(bannerLine).toBe(
        "> **SnapOtter 2.5 is out.** The `latest` tag points at `2.5.0`. See the [release notes](https://github.com/snapotter-hq/SnapOtter/releases/tag/v2.5.0).",
      );
      expect(updated).toContain("| `2.5.0` | Exact version |");
      expect(updated).toContain("| `2.5` | Latest patch in the 2.5.x line |");
      expect(updated).toContain("| `2` | Latest minor in the 2.x line |");
      expect(updated).not.toContain("GHSA-jh4x-x7c5-v6vh");
      expect(updated).toContain("Since 2.4.0 the `linux/arm64` image runs Ubuntu 24.04");
    } finally {
      rmSync(fixtureRoot, { force: true, recursive: true });
    }
  });

  it("rewrites DOCKERHUB.md across minor, major, and patch releases without carrying old prose", () => {
    const fixtureRoot = mkdtempSync(path.join(tmpdir(), "snapotter-dockerhub-version-"));
    const dockerhubPath = path.join(fixtureRoot, "DOCKERHUB.md");
    const scriptPath = path.resolve(root, "scripts/sync-dockerhub-version.mjs");
    try {
      copyFileSync(path.resolve(root, "DOCKERHUB.md"), dockerhubPath);

      const minorOut = execFileSync(
        process.execPath,
        [scriptPath, "2.5.0", "--root", fixtureRoot],
        { encoding: "utf8" },
      );
      expect(minorOut).toContain("Updated DOCKERHUB.md -> 2.5.0");
      const afterMinor = readFileSync(dockerhubPath, "utf8");
      expect(afterMinor).toContain(
        "> **SnapOtter 2.5 is out.** The `latest` tag points at `2.5.0`. See the [release notes](https://github.com/snapotter-hq/SnapOtter/releases/tag/v2.5.0).",
      );
      expect(afterMinor).not.toContain("GHSA-jh4x-x7c5-v6vh");
      expect(afterMinor).not.toContain("releases/tag/v2.4.0");
      expect(afterMinor).toContain("| `2.5.0` | Exact version |");
      expect(afterMinor).toContain("| `2.5` | Latest patch in the 2.5.x line |");
      expect(afterMinor).toContain("| `2` | Latest minor in the 2.x line |");
      expect(afterMinor).toContain("Since 2.4.0 the `linux/arm64` image");
      expect(afterMinor).toContain("## Upgrading from SnapOtter 1.x");

      // Stage custom prose for a major bump, then verify a subsequent patch bump drops it.
      writeFileSync(path.join(fixtureRoot, DOCKERHUB_BANNER_FILE), "It ships a brand-new engine.");
      execFileSync(process.execPath, [scriptPath, "3.0.0", "--root", fixtureRoot], {
        encoding: "utf8",
      });
      const afterMajor = readFileSync(dockerhubPath, "utf8");
      expect(afterMajor).toContain(
        "> **SnapOtter 3.0 is out.** The `latest` tag points at `3.0.0`. It ships a brand-new engine. See the [release notes](https://github.com/snapotter-hq/SnapOtter/releases/tag/v3.0.0).",
      );
      expect(afterMajor).toContain("| `3.0.0` | Exact version |");
      expect(afterMajor).toContain("| `3.0` | Latest patch in the 3.0.x line |");
      expect(afterMajor).toContain("| `3` | Latest minor in the 3.x line |");

      execFileSync(process.execPath, [scriptPath, "3.0.1", "--root", fixtureRoot], {
        encoding: "utf8",
      });
      const afterPatch = readFileSync(dockerhubPath, "utf8");
      expect(afterPatch).toContain(
        "> **SnapOtter 3.0 is out.** The `latest` tag points at `3.0.1`. See the [release notes](https://github.com/snapotter-hq/SnapOtter/releases/tag/v3.0.1).",
      );
      expect(afterPatch).not.toContain("brand-new engine");
      expect(afterPatch).toContain("| `3.0.1` | Exact version |");
      expect(afterPatch).toContain("| `3.0` | Latest patch in the 3.0.x line |");
      expect(afterPatch).toContain("| `3` | Latest minor in the 3.x line |");
    } finally {
      rmSync(fixtureRoot, { force: true, recursive: true });
    }
  });

  it("folds staged .dockerhub-banner.md prose safely, consumes it, and stays idempotent on retries", () => {
    const fixtureRoot = mkdtempSync(path.join(tmpdir(), "snapotter-dockerhub-banner-"));
    const dockerhubPath = path.join(fixtureRoot, "DOCKERHUB.md");
    const bannerPath = path.join(fixtureRoot, DOCKERHUB_BANNER_FILE);
    const scriptPath = path.resolve(root, "scripts/sync-dockerhub-version.mjs");
    try {
      const original = readFileSync(path.resolve(root, "DOCKERHUB.md"), "utf8");
      writeFileSync(dockerhubPath, original);

      // Re-running on the already-current release version preserves existing prose verbatim.
      const sameVersion = syncDockerhubVersion(fixtureRoot, rootPackage.version);
      expect(sameVersion.updated).toBe(false);
      expect(sameVersion.skipped).toBe(false);
      expect(readFileSync(dockerhubPath, "utf8")).toBe(original);

      // Multi-line CRLF prose with blockquote markers and regex-replacement metacharacters ($&, $1, $$).
      writeFileSync(
        bannerPath,
        [
          "> It adds SSO-only auth with `$&`, `$1`, and `$$` tokens,\r",
          "  \"double\" and 'single' quotes,   and Settings → AI improvements\r",
          "\r",
          "",
        ].join("\n"),
      );

      const firstOut = execFileSync(
        process.execPath,
        [scriptPath, "2.5.0", "--root", fixtureRoot],
        { encoding: "utf8" },
      );
      expect(firstOut).toContain(`Updated DOCKERHUB.md -> 2.5.0`);
      expect(firstOut).toContain(`(consumed ${DOCKERHUB_BANNER_FILE})`);
      expect(existsSync(bannerPath)).toBe(false);

      const afterFirst = readFileSync(dockerhubPath, "utf8");
      const bannerLine = afterFirst.split("\n").find((line) => line.startsWith("> **SnapOtter"));
      expect(bannerLine).toBe(
        "> **SnapOtter 2.5 is out.** The `latest` tag points at `2.5.0`. It adds SSO-only auth with `$&`, `$1`, and `$$` tokens, \"double\" and 'single' quotes, and Settings → AI improvements. See the [release notes](https://github.com/snapotter-hq/SnapOtter/releases/tag/v2.5.0).",
      );

      // A second run for the same version keeps the custom 2.5.0 banner intact.
      const secondOut = execFileSync(
        process.execPath,
        [scriptPath, "2.5.0", "--root", fixtureRoot],
        { encoding: "utf8" },
      );
      expect(secondOut).toContain("Verified DOCKERHUB.md -> 2.5.0");
      expect(readFileSync(dockerhubPath, "utf8")).toBe(afterFirst);
    } finally {
      rmSync(fixtureRoot, { force: true, recursive: true });
    }
  });

  it("skips DOCKERHUB.md and leaves staged banner prose intact for non-stable versions", () => {
    const fixtureRoot = mkdtempSync(path.join(tmpdir(), "snapotter-dockerhub-prerelease-"));
    const dockerhubPath = path.join(fixtureRoot, "DOCKERHUB.md");
    const bannerPath = path.join(fixtureRoot, DOCKERHUB_BANNER_FILE);
    const scriptPath = path.resolve(root, "scripts/sync-dockerhub-version.mjs");
    try {
      const original = readFileSync(path.resolve(root, "DOCKERHUB.md"), "utf8");
      const staged = "Highlights reserved for stable 2.5.0.";
      writeFileSync(dockerhubPath, original);
      writeFileSync(bannerPath, staged);

      const rcOut = execFileSync(
        process.execPath,
        [scriptPath, "2.5.0-rc.1", "--root", fixtureRoot],
        { encoding: "utf8" },
      );
      expect(rcOut).toContain("Skipped DOCKERHUB.md sync for non-stable version 2.5.0-rc.1");
      expect(readFileSync(dockerhubPath, "utf8")).toBe(original);
      expect(readFileSync(bannerPath, "utf8")).toBe(staged);

      const buildMeta = syncDockerhubVersion(fixtureRoot, "2.5.0+build.42");
      expect(buildMeta).toEqual({
        updated: false,
        skipped: true,
        consumedBanner: false,
        byteLength: null,
      });
      expect(readFileSync(dockerhubPath, "utf8")).toBe(original);
      expect(readFileSync(bannerPath, "utf8")).toBe(staged);
    } finally {
      rmSync(fixtureRoot, { force: true, recursive: true });
    }
  });

  it("enforces Docker Hub's 25,000-byte UTF-8 ceiling before writing or consuming the staged banner", () => {
    const fixtureRoot = mkdtempSync(path.join(tmpdir(), "snapotter-dockerhub-limit-"));
    const dockerhubPath = path.join(fixtureRoot, "DOCKERHUB.md");
    const bannerPath = path.join(fixtureRoot, DOCKERHUB_BANNER_FILE);
    try {
      const base = [
        "# SnapOtter",
        "",
        "> **SnapOtter 2.4 is out.** The `latest` tag points at `2.4.0`. Old prose. See the [release notes](https://github.com/snapotter-hq/SnapOtter/releases/tag/v2.4.0).",
        "",
        "| `2.4.0` | Exact version |",
        "| `2.4` | Latest patch in the 2.4.x line |",
        "| `2` | Latest minor in the 2.x line |",
        "",
      ].join("\n");

      const baselineOutput = updateDockerhubOverview(base, "2.5.0");
      const remainingAtExactLimit = DOCKERHUB_MAX_BYTES - Buffer.byteLength(baselineOutput, "utf8");
      // Pad with ASCII to reach exactly 25,000 UTF-8 bytes.
      const exactDoc = `${base}${"a".repeat(remainingAtExactLimit)}`;
      const exactRewritten = updateDockerhubOverview(exactDoc, "2.5.0");
      expect(Buffer.byteLength(exactRewritten, "utf8")).toBe(DOCKERHUB_MAX_BYTES);

      // Build an overview whose JS string `.length` is <= 25,000 but whose UTF-8
      // byte length is 25,001 by using 3-byte arrows (`→`), proving byteLength is enforced.
      const multiByteProse = `${"→".repeat(Math.ceil((remainingAtExactLimit + 1) / 3))}.`;
      writeFileSync(dockerhubPath, base);
      writeFileSync(bannerPath, multiByteProse);

      const candidateWithProse = base.replace(
        /^> \*\*SnapOtter[^\n]*/m,
        `> **SnapOtter 2.5 is out.** The \`latest\` tag points at \`2.5.0\`. ${multiByteProse} See the [release notes](https://github.com/snapotter-hq/SnapOtter/releases/tag/v2.5.0).`,
      );
      expect(candidateWithProse.length).toBeLessThan(DOCKERHUB_MAX_BYTES);
      expect(Buffer.byteLength(candidateWithProse, "utf8")).toBeGreaterThan(DOCKERHUB_MAX_BYTES);

      expect(() => syncDockerhubVersion(fixtureRoot, "2.5.0")).toThrow(
        /exceeds Docker Hub's 25000-byte/,
      );
      // Neither DOCKERHUB.md nor .dockerhub-banner.md may be mutated on failure.
      expect(readFileSync(dockerhubPath, "utf8")).toBe(base);
      expect(readFileSync(bannerPath, "utf8")).toBe(multiByteProse);
    } finally {
      rmSync(fixtureRoot, { force: true, recursive: true });
    }
  });

  it("fails fast on missing files, malformed markers, duplicate rows, and invalid staged banners", () => {
    const valid = [
      "> **SnapOtter 2.4 is out.** The `latest` tag points at `2.4.0`. See the [release notes](https://github.com/snapotter-hq/SnapOtter/releases/tag/v2.4.0).",
      "| `2.4.0` | Exact version |",
      "| `2.4` | Latest patch in the 2.4.x line |",
      "| `2` | Latest minor in the 2.x line |",
    ].join("\n");

    for (const badVersion of ["", "v2.5.0", "2.5", "02.5.0", "not-semver"]) {
      expect(() => updateDockerhubOverview(valid, badVersion)).toThrow(/Invalid semantic version/);
    }

    const emptyDir = mkdtempSync(path.join(tmpdir(), "snapotter-dockerhub-missing-"));
    try {
      expect(() => syncDockerhubVersion(emptyDir, "2.5.0")).toThrow(/DOCKERHUB\.md not found/);
    } finally {
      rmSync(emptyDir, { force: true, recursive: true });
    }

    expect(() =>
      updateDockerhubOverview(
        valid.replace("> **SnapOtter 2.4 is out.**", "> **SnapOtter**"),
        "2.5.0",
      ),
    ).toThrow(/missing the release banner/);
    expect(() => updateDockerhubOverview(`${valid}\n${valid.split("\n")[0]}`, "2.5.0")).toThrow(
      /duplicate the release banner/,
    );
    expect(() =>
      updateDockerhubOverview(valid.replace("| `2.4.0` | Exact version |", ""), "2.5.0"),
    ).toThrow(/missing the exact version tag row/);
    expect(() =>
      updateDockerhubOverview(`${valid}\n| \`2.3.0\` | Exact version |`, "2.5.0"),
    ).toThrow(/duplicate the exact version tag row/);
    expect(() =>
      updateDockerhubOverview(
        valid.replace("| `2.4` | Latest patch in the 2.4.x line |", ""),
        "2.5.0",
      ),
    ).toThrow(/missing the minor line tag row/);
    expect(() =>
      updateDockerhubOverview(valid.replace("| `2` | Latest minor in the 2.x line |", ""), "2.5.0"),
    ).toThrow(/missing the major line tag row/);
    expect(() =>
      updateDockerhubOverview(`${valid}\n| \`2.3\` | Latest patch in the 2.3.x line |`, "2.5.0"),
    ).toThrow(/duplicate the minor line tag row/);
    expect(() =>
      updateDockerhubOverview(`${valid}\n| \`1\` | Latest minor in the 1.x line |`, "2.5.0"),
    ).toThrow(/duplicate the major line tag row/);

    // CRLF preservation and immunity to external RegExp.lastIndex mutation.
    DOCKERHUB_BANNER_LINE.lastIndex = 999;
    const crlfDoc = valid.replaceAll("\n", "\r\n");
    const crlfUpdated = updateDockerhubOverview(crlfDoc, "2.5.0", {
      bannerProse: ">> Adds CRLF-safe updates!",
    });
    expect(crlfUpdated).toContain(
      "> **SnapOtter 2.5 is out.** The `latest` tag points at `2.5.0`. Adds CRLF-safe updates! See the [release notes](https://github.com/snapotter-hq/SnapOtter/releases/tag/v2.5.0).\r\n",
    );
    expect(crlfUpdated).toContain("| `2.5.0` | Exact version |\r\n");
    expect(crlfUpdated).toContain("| `2.5` | Latest patch in the 2.5.x line |\r\n");
    expect(crlfUpdated).toContain("| `2` | Latest minor in the 2.x line |");
    DOCKERHUB_BANNER_LINE.lastIndex = 0;

    for (const badProse of ["", "   \n\t\n", "> \n>> \n"]) {
      expect(() => updateDockerhubOverview(valid, "2.5.0", { bannerProse: badProse })).toThrow(
        /is empty/,
      );
    }
    for (const headerLeak of [
      "> **SnapOtter 2.5 is out.** It adds X.",
      "The `latest` tag points at `2.5.0`. It adds X.",
      "It adds X. See the [release notes](https://github.com/snapotter-hq/SnapOtter/releases/tag/v2.5.0).",
    ]) {
      expect(() => updateDockerhubOverview(valid, "2.5.0", { bannerProse: headerLeak })).toThrow(
        /only the release summary prose/,
      );
    }
  });

  it("checks an optional expected version before semantic-release tags anything", () => {
    const workflow = readFileSync(path.resolve(root, ".github/workflows/release.yml"), "utf8");
    const checkStep = workflow.indexOf("- name: Check expected release version");
    const realRelease = workflow.indexOf("- name: Run semantic-release");

    expect(workflow).toContain("expected_version:");
    expect(workflow).toContain("inputs.expected_version != ''");
    expect(checkStep, "the expected-version check step is missing").toBeGreaterThan(0);
    expect(checkStep, "the check must run before the real semantic-release").toBeLessThan(
      realRelease,
    );
    expect(workflow).toContain("node scripts/release/check-expected-version.mjs");
    expect(
      existsSync(path.resolve(root, "scripts/release/check-expected-version.mjs")),
      "the expected-version script is missing",
    ).toBe(true);
  });

  it("uses the conventionalcommits preset so feat! and fix! count as breaking", async () => {
    const releaseConfig = JSON.parse(readFileSync(path.resolve(root, ".releaserc.json"), "utf8"));
    const byName = (name: string) =>
      releaseConfig.plugins.find(
        (plugin: unknown) => (Array.isArray(plugin) ? plugin[0] : plugin) === name,
      );
    const analyzer = byName("@semantic-release/commit-analyzer");
    const notes = byName("@semantic-release/release-notes-generator");

    expect(analyzer?.[1]?.preset, "commit-analyzer must not fall back to angular").toBe(
      "conventionalcommits",
    );
    expect(notes?.[1]?.preset, "release-notes-generator must not fall back to angular").toBe(
      "conventionalcommits",
    );
    expect(
      JSON.parse(readFileSync(path.resolve(root, "package.json"), "utf8")).devDependencies,
      "the preset must be installed for semantic-release to load it",
    ).toHaveProperty("conventional-changelog-conventionalcommits");

    // Run the real analyzer with the real config. Angular treats feat! as no
    // release at all; conventionalcommits has to report a major bump.
    const { analyzeCommits } = createRequire(import.meta.url)(
      "@semantic-release/commit-analyzer",
    ) as {
      analyzeCommits: (
        pluginConfig: { preset?: string },
        context: {
          commits: Array<{ message: string; hash: string }>;
          cwd: string;
          logger: { log: () => void };
        },
      ) => Promise<string | null>;
    };
    const analyze = (message: string) =>
      analyzeCommits(analyzer[1], {
        commits: [{ message, hash: "a".repeat(40) }],
        cwd: root,
        logger: { log: () => {} },
      });

    expect(await analyze("feat!: drop node 20")).toBe("major");
    expect(await analyze("fix!: correct the endpoint")).toBe("major");
    expect(await analyze("feat: add a thing")).toBe("minor");
  });
});
