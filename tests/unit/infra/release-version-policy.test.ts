import { execFileSync } from "node:child_process";
import {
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

    const [bannerMajor, bannerMinor, bannerPatch] = exact.split(".").map(Number);
    const [rootMajor, rootMinor, rootPatch] = rootPackage.version.split(".").map(Number);
    const ahead =
      bannerMajor > rootMajor ||
      (bannerMajor === rootMajor &&
        (bannerMinor > rootMinor || (bannerMinor === rootMinor && bannerPatch > rootPatch)));
    expect(ahead, `DOCKERHUB.md claims ${exact} but the repo is at ${rootPackage.version}`).toBe(
      false,
    );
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
