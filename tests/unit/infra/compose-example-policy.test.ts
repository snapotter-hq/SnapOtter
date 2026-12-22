import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { dockerfileEnv } from "../../helpers/env-defaults.js";

const root = process.cwd();

/**
 * The last release's version. semantic-release writes it in the release
 * commit, a little before the publish gate moves the `latest` tag, and between
 * releases it lags main by everything merged since. That lag is the gap this
 * policy guards; the same reading is what release-version-policy relies on.
 */
const publishedVersion: string = JSON.parse(
  readFileSync(path.resolve(root, "package.json"), "utf8"),
).version;

/**
 * Strings a copy-paste example may name only once the image that understands
 * them has shipped. Each value is the first release that does.
 *
 * #1027: the least-privilege role split merged with every Compose example
 * rewritten to use it, but the published 2.2.0 image reads only DATABASE_URL,
 * never creates the runtime role, and looped on `Role "snapotter_app" does not
 * exist`. Public examples pin `snapotter/snapotter:latest`, so they have to
 * boot on whatever `latest` currently is, not on main.
 *
 * Opt-in per setting: anything that reaches the docs before its image ships
 * needs a row here, or the scan cannot see it.
 */
const IMAGE_DEPENDENT_MARKERS: Record<string, string> = {
  DATABASE_MIGRATION_URL: "2.3.0",
  POSTGRES_APP_USER: "2.3.0",
  POSTGRES_APP_PASSWORD: "2.3.0",
  snapotter_app: "2.3.0",
  // Added after 2.4.0; the 2.4.0 image either ignores these or fails boot.
  AI_PRELOAD_BUNDLES: "2.5.0",
  ANONYMOUS_ROLE: "2.5.0",
  AUDIT_LOG_MAX_LIMIT: "2.5.0",
  BATCH_RATE_LIMIT_PER_MIN: "2.5.0",
  CONTENT_AWARE_MAX_PIXELS: "2.5.0",
  CONTENT_AWARE_TIMEOUT_S_PER_MP: "2.5.0",
  DISABLE_AI_TOOLS: "2.5.0",
  DISABLED_TOOLS: "2.5.0",
  GS_TIMEOUT_S: "2.5.0",
  LIBRARY_ORPHAN_SWEEP_DRY_RUN: "2.5.0",
  LIBRARY_ORPHAN_SWEEP_GRACE_HOURS: "2.5.0",
  MAX_CHART_DATA_POINTS: "2.5.0",
  MAX_CONVERSION_INPUT_SIZE_MB: "2.5.0",
  MAX_LOGO_SIZE_KB: "2.5.0",
  MAX_OCR_PDF_PAGES: "2.5.0",
  MAX_WORKSPACE_PER_USER_GB: "2.5.0",
  OIDC_POST_LOGOUT_URL: "2.5.0",
  OIDC_RP_LOGOUT: "2.5.0",
  REVERSE_VIDEO_MAX_DURATION_S: "2.5.0",
  S3_SOURCE_ACCESS_KEY_ID: "2.5.0",
  S3_SOURCE_BUCKET: "2.5.0",
  S3_SOURCE_ENDPOINT: "2.5.0",
  S3_SOURCE_FORCE_PATH_STYLE: "2.5.0",
  S3_SOURCE_NAME: "2.5.0",
  S3_SOURCE_PREFIX: "2.5.0",
  S3_SOURCE_REGION: "2.5.0",
  S3_SOURCE_SECRET_ACCESS_KEY: "2.5.0",
  SSO_BREAK_GLASS_UNTIL: "2.5.0",
  STEM_MAX_DURATION_S: "2.5.0",
  WEBDAV_SOURCE_NAME: "2.5.0",
  WEBDAV_SOURCE_PASSWORD: "2.5.0",
  WEBDAV_SOURCE_URL: "2.5.0",
  WEBDAV_SOURCE_USERNAME: "2.5.0",
  WATCH_FOLDERS_ROOT: "2.5.0",
  "snapotter-features": "2.5.0",
  // Remote AI worker (#189, #6352): older images ignore the client settings and
  // boot the full app with embedded databases for SNAPOTTER_ROLE=ai-worker.
  AI_REMOTE_URL: "2.5.0",
  AI_REMOTE_TOKEN: "2.5.0",
  AI_REMOTE_CONNECT_TIMEOUT_MS: "2.5.0",
  AI_REMOTE_FALLBACK: "2.5.0",
  SNAPOTTER_ROLE: "2.5.0",
  "docker-compose-ai-worker": "2.5.0",
};

interface PatternMarker {
  label: string;
  pattern: RegExp;
  since: string;
}

/**
 * Existing variables that gained new enum modes after a release. Setting
 * AUTH_ENABLED=optional or AUTH_ENABLED=sso against the 2.4.0 image crashes on
 * startup because 2.4.0's Zod schema only accepts "true" and "false".
 */
const IMAGE_DEPENDENT_PATTERNS: PatternMarker[] = [
  {
    label: "AUTH_ENABLED=optional",
    pattern: /\bAUTH_ENABLED\s*[:=]\s*["']?(?:\$\{AUTH_ENABLED:-)?optional\b/,
    since: "2.5.0",
  },
  {
    label: "AUTH_ENABLED=sso",
    pattern: /\bAUTH_ENABLED\s*[:=]\s*["']?(?:\$\{AUTH_ENABLED:-)?sso\b/,
    since: "2.5.0",
  },
];

/** Tagged, digest-pinned, or bare: all of them resolve to a published image. */
const APP_IMAGE = /(?:ghcr\.io\/snapotter-hq|snapotter)\/snapotter(?![A-Za-z0-9_.-])/;
const FENCE = /^[ \t]*```[^\n]*\n([\s\S]*?)^[ \t]*```/gm;

/** Surfaces the scan must have found an example in, or it proved nothing. */
const SURFACES_WITH_EXAMPLES = ["README.md", "DOCKERHUB.md", "apps/docs/guide/deployment.md"];

/**
 * Variables .env.example documents for native source builds that the official
 * container image fixes internally (matching compose-env-passthrough.test.ts).
 */
const HOST_ONLY_ENV_VARS = new Set([
  "FILES_STORAGE_PATH",
  "HOST",
  "LOG_DIR",
  "PORT",
  "WORKSPACE_PATH",
]);

/** Container-level variables handled by the entrypoint or Node runtime. */
const CONTAINER_RUNTIME_VARS = new Set(["NODE_EXTRA_CA_CERTS", "PGID", "PUID", "TZ"]);

function parseVersion(version: string): number[] {
  const parts = version.split(".").map(Number);
  expect(parts, `not a release version: ${version}`).toHaveLength(3);
  for (const part of parts) expect(Number.isInteger(part), version).toBe(true);
  return parts;
}

function isPublished(since: string, published: string): boolean {
  const a = parseVersion(since);
  const b = parseVersion(published);
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] < b[i];
  }
  return true;
}

function markersInSnippet(text: string, line: number, published: string): string[] {
  const found: string[] = [];
  for (const [marker, since] of Object.entries(IMAGE_DEPENDENT_MARKERS)) {
    if (isPublished(since, published)) continue;
    if (text.includes(marker)) found.push(`line ${line}: ${marker} (needs ${since})`);
  }
  for (const { label, pattern, since } of IMAGE_DEPENDENT_PATTERNS) {
    if (isPublished(since, published)) continue;
    if (pattern.test(text)) found.push(`line ${line}: ${label} (needs ${since})`);
  }
  return found;
}

/** Fenced blocks that reference the app image, with the line the fence opens on. */
function appImageBlocks(markdown: string): Array<{ line: number; text: string }> {
  const blocks: Array<{ line: number; text: string }> = [];
  for (const match of markdown.matchAll(FENCE)) {
    if (!APP_IMAGE.test(match[1])) continue;
    blocks.push({ line: markdown.slice(0, match.index).split("\n").length, text: match[1] });
  }
  return blocks;
}

/**
 * Every app-image block that names a marker the published image does not
 * understand, as `line: marker` strings.
 */
function unpublishedMarkers(markdown: string, published: string): string[] {
  const found: string[] = [];
  for (const { line, text } of appImageBlocks(markdown)) {
    found.push(...markersInSnippet(text, line, published));
  }
  return found;
}

function knownContainerEnvVars(): Set<string> {
  const envExample = readFileSync(path.resolve(root, ".env.example"), "utf8");
  const known = new Set<string>(CONTAINER_RUNTIME_VARS);
  for (const match of envExample.matchAll(/^#?\s*([A-Z][A-Z0-9_]*)=/gm)) {
    if (!HOST_ONLY_ENV_VARS.has(match[1])) known.add(match[1]);
  }
  for (const name of dockerfileEnv(root).keys()) {
    if (!HOST_ONLY_ENV_VARS.has(name)) known.add(name);
  }
  return known;
}

const KNOWN_CONTAINER_ENV_VARS = knownContainerEnvVars();

/** Extract `-e` and `--env` variable names passed to `docker run` blocks. */
function dockerRunEnvFlags(block: string): string[] {
  if (!/\bdocker\s+run\b/.test(block)) return [];
  const names: string[] = [];
  const flagPattern =
    /(?:^|\s)(?:-e|--env)(?:=|\s+)["']?([A-Za-z_][A-Za-z0-9_]*)(?==|["'\s\\]|$)/gm;
  for (const match of block.matchAll(flagPattern)) {
    names.push(match[1]);
  }
  return names;
}

function isImageTagPublished(tag: string, published: string): boolean {
  if (tag === "latest") return true;
  if (!/^\d+(?:\.\d+){0,2}$/.test(tag)) return false;
  const parts = tag.split(".").map(Number);
  const pub = parseVersion(published);
  for (let i = 0; i < parts.length; i++) {
    if (parts[i] !== pub[i]) return parts[i] < pub[i];
  }
  return true;
}

/**
 * README.md renders straight from main on GitHub and GHCR, even though
 * docs.snapotter.com and Docker Hub deploy from published release tags (#1034).
 * Every code block, inline flag, image tag, and Compose link in README.md must
 * therefore work against the currently published image.
 */
function readmeMainBranchHazards(
  markdown: string,
  published: string,
  validEnvVars: ReadonlySet<string> = KNOWN_CONTAINER_ENV_VARS,
): string[] {
  const issues = new Set<string>();

  for (const match of markdown.matchAll(FENCE)) {
    const line = markdown.slice(0, match.index).split("\n").length;
    const text = match[1];
    for (const hit of markersInSnippet(text, line, published)) issues.add(hit);
    if (APP_IMAGE.test(text)) {
      for (const envName of dockerRunEnvFlags(text)) {
        if (!validEnvVars.has(envName)) {
          issues.add(`line ${line}: unknown or non-container docker run env ${envName}`);
        }
      }
    }
  }

  const withoutFences = markdown.replace(FENCE, (full) => "\n".repeat(full.split("\n").length - 1));
  for (const match of withoutFences.matchAll(/`([^`\n]+)`/g)) {
    const line = withoutFences.slice(0, match.index).split("\n").length;
    for (const hit of markersInSnippet(match[1], line, published)) issues.add(hit);
  }

  const imageTagPattern = /(?:ghcr\.io\/snapotter-hq|snapotter)\/snapotter:([A-Za-z0-9_.-]+)/g;
  for (const match of markdown.matchAll(imageTagPattern)) {
    const tag = match[1];
    const line = markdown.slice(0, match.index).split("\n").length;
    if (!isImageTagPublished(tag, published)) {
      issues.add(`line ${line}: unpublished image tag ${tag} (published: ${published})`);
    }
  }

  const composeUrlPattern =
    /(?:raw\.githubusercontent\.com\/snapotter-hq\/SnapOtter\/([^/\s)]+)|github\.com\/snapotter-hq\/SnapOtter\/blob\/([^/\s)]+))\/docker\/docker-compose[^\s)]*/gi;
  for (const match of markdown.matchAll(composeUrlPattern)) {
    const ref = match[1] ?? match[2];
    const line = markdown.slice(0, match.index).split("\n").length;
    const tagMatch = /^v(\d+\.\d+\.\d+)$/.exec(ref);
    if (!tagMatch) {
      issues.add(`line ${line}: unpinned Compose link ref "${ref}" (pin to v${published})`);
    } else if (!isPublished(tagMatch[1], published)) {
      issues.add(`line ${line}: unpublished Compose link ref "${ref}" (published: v${published})`);
    }
  }

  return [...issues];
}

function markdownFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
      out.push(...markdownFiles(abs));
    } else if (entry.name.endsWith(".md")) {
      out.push(abs);
    }
  }
  return out;
}

/** README, the Docker Hub overview, and the docs site in every locale. */
function publicSurfaces(): string[] {
  return [
    path.resolve(root, "README.md"),
    path.resolve(root, "DOCKERHUB.md"),
    ...markdownFiles(path.resolve(root, "apps/docs")),
  ].sort();
}

function composeExample(image: string): string {
  return [
    "Save this as `compose.yaml`:",
    "",
    "```yaml",
    "services:",
    "  snapotter:",
    `    image: ${image}`,
    "    environment:",
    "      DATABASE_URL: postgres://snapotter_app:snapotter_app@postgres:5432/snapotter",
    "      DATABASE_MIGRATION_URL: postgres://snapotter:snapotter@postgres:5432/snapotter",
    "```",
  ].join("\n");
}

describe("compose example policy", () => {
  it("flags an example that names a setting the published image lacks", () => {
    const example = composeExample("snapotter/snapotter:latest");

    expect(unpublishedMarkers(example, "2.2.0")).toEqual([
      "line 3: DATABASE_MIGRATION_URL (needs 2.3.0)",
      "line 3: snapotter_app (needs 2.3.0)",
    ]);
    expect(unpublishedMarkers(example, "2.3.0")).toEqual([]);
    expect(unpublishedMarkers(example, "2.10.0")).toEqual([]);
  });

  it("flags docker run and Compose blocks that use post-2.4.0 env vars or auth modes", () => {
    const dockerRun = [
      "```bash",
      "docker run -d -e AUTH_ENABLED=optional -e AI_PRELOAD_BUNDLES=all snapotter/snapotter:latest",
      "```",
    ].join("\n");

    expect(unpublishedMarkers(dockerRun, "2.4.0")).toEqual([
      "line 1: AI_PRELOAD_BUNDLES (needs 2.5.0)",
      "line 1: AUTH_ENABLED=optional (needs 2.5.0)",
    ]);
    expect(unpublishedMarkers(dockerRun, "2.5.0")).toEqual([]);

    const ssoCompose = [
      "```yaml",
      "services:",
      "  snapotter:",
      "    image: ghcr.io/snapotter-hq/snapotter:latest",
      "    environment:",
      '      AUTH_ENABLED: "sso"',
      "      SSO_BREAK_GLASS_UNTIL: 2026-12-31T00:00:00Z",
      "```",
    ].join("\n");

    expect(unpublishedMarkers(ssoCompose, "2.4.0")).toEqual([
      "line 1: SSO_BREAK_GLASS_UNTIL (needs 2.5.0)",
      "line 1: AUTH_ENABLED=sso (needs 2.5.0)",
    ]);
    expect(unpublishedMarkers(ssoCompose, "2.5.0")).toEqual([]);
  });

  it("treats the GHCR mirror as the same image", () => {
    const example = composeExample("ghcr.io/snapotter-hq/snapotter:latest");

    expect(unpublishedMarkers(example, "2.2.0")).toHaveLength(2);
  });

  it("ignores blocks that do not reference the app image", () => {
    const managed = [
      "```bash",
      "DATABASE_URL=postgres://snapotter_app:secret@db.example.com:5432/snapotter",
      "DATABASE_MIGRATION_URL=postgres://snapotter:owner@db.example.com:5432/snapotter",
      "```",
    ].join("\n");

    expect(unpublishedMarkers(managed, "2.2.0")).toEqual([]);
  });

  it("keeps every public Compose example bootable on the published image", () => {
    const problems: string[] = [];
    const examples = new Map<string, number>();
    for (const file of publicSurfaces()) {
      const markdown = readFileSync(file, "utf8");
      const rel = path.relative(root, file);
      examples.set(rel, appImageBlocks(markdown).length);
      for (const hit of unpublishedMarkers(markdown, publishedVersion)) {
        problems.push(`${rel} ${hit}`);
      }
    }

    for (const surface of SURFACES_WITH_EXAMPLES) {
      expect(
        examples.get(surface),
        `${surface} has no example referencing the app image`,
      ).toBeGreaterThan(0);
    }
    expect(
      problems,
      `these examples reference the app image (published: ${publishedVersion}) but use settings only a newer image understands`,
    ).toEqual([]);
  });
});

describe("README main-branch container policy (#1034)", () => {
  it("catches unreleased settings in companion fences and inline code even without the image name", () => {
    const readme = [
      "```bash",
      "docker run -d --name SnapOtter -p 1349:1349 snapotter/snapotter:latest",
      "```",
      "",
      "Preload bundles with `AI_PRELOAD_BUNDLES=all` or run:",
      "",
      "```bash",
      "docker exec SnapOtter snapotter-features preload all",
      "```",
    ].join("\n");

    expect(readmeMainBranchHazards(readme, "2.4.0")).toEqual([
      "line 7: snapotter-features (needs 2.5.0)",
      "line 5: AI_PRELOAD_BUNDLES (needs 2.5.0)",
    ]);
    expect(readmeMainBranchHazards(readme, "2.5.0")).toEqual([]);
  });

  it("rejects unknown or host-only env flags on docker run examples, including bare passthroughs", () => {
    const readme = [
      "```bash",
      "docker run -d -e AUTH_ENABLED --env PORT -e MADE_UP_FLAG=1 snapotter/snapotter:latest",
      "```",
    ].join("\n");

    expect(readmeMainBranchHazards(readme, "2.4.0")).toEqual([
      "line 1: unknown or non-container docker run env PORT",
      "line 1: unknown or non-container docker run env MADE_UP_FLAG",
    ]);
  });

  it("rejects unpublished image tags and unpinned main Compose links", () => {
    const readme = [
      "Pull `snapotter/snapotter:2.5.0` or `ghcr.io/snapotter-hq/snapotter:2.4`.",
      "Curl https://raw.githubusercontent.com/snapotter-hq/SnapOtter/main/docker/docker-compose.yml",
      "or https://github.com/snapotter-hq/SnapOtter/blob/v2.5.0/docker/docker-compose-gpu.yml",
      "or https://github.com/snapotter-hq/SnapOtter/blob/v2.4.0/docker/docker-compose.yml.",
    ].join("\n");

    expect(readmeMainBranchHazards(readme, "2.4.0")).toEqual([
      "line 1: unpublished image tag 2.5.0 (published: 2.4.0)",
      'line 2: unpinned Compose link ref "main" (pin to v2.4.0)',
      'line 3: unpublished Compose link ref "v2.5.0" (published: v2.4.0)',
    ]);
  });

  it("keeps README.md compatible with the currently published container image", () => {
    const readme = readFileSync(path.resolve(root, "README.md"), "utf8");
    expect(KNOWN_CONTAINER_ENV_VARS.size).toBeGreaterThan(50);
    expect(readmeMainBranchHazards(readme, publishedVersion)).toEqual([]);
  });
});
