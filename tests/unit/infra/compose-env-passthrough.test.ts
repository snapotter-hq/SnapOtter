// biome-ignore-all lint/suspicious/noTemplateCurlyInString: Contract assertions intentionally match Compose interpolation syntax.
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { load } from "js-yaml";
import { afterEach, describe, expect, it, vi } from "vitest";
import { dockerfileEnv, zodSchema } from "../../helpers/env-defaults.js";

/**
 * The published Compose files list every variable explicitly under
 * `environment:` and use no `env_file:`, so a documented variable with no entry
 * there never enters the container: it stays on the host, whatever an admin
 * puts in `.env`. #1091: `.env.example` tells people to set SNAPOTTER_HW_ACCEL
 * and to point FFMPEG_PATH at their own ffmpeg build, and neither reached the
 * container from `docker compose up`.
 *
 * The engine-override block in `.env.example` is the source of the list here,
 * so a binary override documented there has to be passed through by both
 * published files. Every resolver behind these variables treats an empty
 * string as unset (the binary resolvers via `||`, `requestedFamily` in
 * encoders.ts via a falsy check), so `${NAME:-}` keeps the files inert when
 * the admin sets nothing.
 */

const root = resolve(import.meta.dirname, "../../..");

function read(relativePath: string): string {
  return readFileSync(resolve(root, relativePath), "utf8");
}

interface ComposeFile {
  services: Record<string, { environment?: string[] }>;
}

function composeEnv(relativePath: string, service: string): Map<string, string> {
  const parsed = load(read(relativePath)) as ComposeFile;
  const entries = parsed.services[service]?.environment ?? [];
  const map = new Map<string, string>();
  for (const entry of entries) {
    const eq = entry.indexOf("=");
    if (eq > 0) map.set(entry.slice(0, eq), entry.slice(eq + 1));
  }
  return map;
}

/** Variable names in the `# Engine binary overrides` block of `.env.example`. */
function documentedEngineOverrides(): string[] {
  const lines = read(".env.example").split(/\r?\n/);
  const start = lines.findIndex((line) => line.startsWith("# Engine binary overrides"));
  expect(start, ".env.example has an engine-override block").toBeGreaterThanOrEqual(0);
  const names: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (line.trim() === "") break;
    const match = line.match(/^#?\s*([A-Z][A-Z0-9_]*)=/);
    if (match) names.push(match[1]);
  }
  return names;
}

const PUBLISHED_COMPOSE_FILES = ["docker/docker-compose.yml", "docker/docker-compose-gpu.yml"];

/**
 * The floor of the derived list. The block may grow, but a reformat of
 * `.env.example` that the parser cannot read must fail here rather than
 * quietly shrink the contract.
 */
const KNOWN_ENGINE_OVERRIDES = [
  "FFMPEG_PATH",
  "FFPROBE_PATH",
  "QPDF_PATH",
  "SOFFICE_PATH",
  "PDFCPU_PATH",
  "GS_PATH",
  "PANDOC_PATH",
  "TESSERACT_PATH",
  "CAIRE_PATH",
  "SNAPOTTER_FONT_FILE",
  "SNAPOTTER_FONT_FAMILY",
  "SNAPOTTER_HW_ACCEL",
];

describe("published Compose files pass documented engine overrides through", () => {
  const overrides = documentedEngineOverrides();

  it("reads every known override from the engine-override block", () => {
    expect(overrides).toEqual(expect.arrayContaining(KNOWN_ENGINE_OVERRIDES));
  });

  for (const file of PUBLISHED_COMPOSE_FILES) {
    it(`${file} forwards every engine override from the host with an empty default`, () => {
      const env = composeEnv(file, "SnapOtter");
      const missing = overrides.filter((name) => env.get(name) !== `\${${name}:-}`);
      expect(missing, `${file} must carry NAME=\${NAME:-} for each of these`).toEqual([]);
    });
  }
});

/**
 * The block above catches a documented override nobody forwards. It cannot see
 * an override the code reads that nobody documented, which is how GS_PATH,
 * PANDOC_PATH, TESSERACT_PATH and CAIRE_PATH went unnoticed (#1311). Scan the
 * runtime sources for `*_PATH` env reads and require each one to be in the
 * block or named here with a reason it is not a spawnable binary.
 */
const NON_BINARY_PATH_VARS: Record<string, string> = {
  DOCS_PYTHON_VENV_PATH: "virtualenv directory for the docs build, not a binary",
  FEATURE_MANIFEST_PATH: "path to docker/feature-manifest.json, not a binary",
  FILES_STORAGE_PATH: "user-file storage directory, documented under File storage",
  PYTHON_VENV_PATH: "AI sidecar virtualenv directory, not a binary",
};

function sourceFilesUnder(absoluteDir: string): string[] {
  return readdirSync(absoluteDir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".ts"))
    .map((entry) => join(entry.parentPath, entry.name));
}

function pathEnvNamesIn(absoluteFile: string): string[] {
  const text = readFileSync(absoluteFile, "utf8");
  const names = new Set<string>();
  const patterns = [
    /process\.env\.([A-Z][A-Z0-9_]*_PATH)\b/g,
    /process\.env\[["']([A-Z][A-Z0-9_]*_PATH)["']\]/g,
    /resolveBin\(\s*["']([A-Z][A-Z0-9_]*_PATH)["']/g,
  ];
  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) names.add(match[1]);
  }
  return [...names];
}

/** The `packages/<name>/src` trees plus `apps/api/src`, the runtime sources. */
function runtimeSourceDirs(): string[] {
  const packagesDir = resolve(root, "packages");
  const packageDirs = readdirSync(packagesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name !== "node_modules")
    .map((entry) => resolve(packagesDir, entry.name, "src"));
  return [...packageDirs, resolve(root, "apps/api/src")];
}

describe("every path env the runtime reads is documented or allowlisted", () => {
  it("reports no undocumented *_PATH reads", () => {
    const documented = new Set(
      documentedEngineOverrides().filter((name) => name.endsWith("_PATH")),
    );
    const allowlisted = new Set(Object.keys(NON_BINARY_PATH_VARS));
    const offenders: string[] = [];
    for (const dir of runtimeSourceDirs()) {
      let files: string[];
      try {
        files = sourceFilesUnder(dir);
      } catch {
        continue;
      }
      for (const file of files) {
        for (const name of pathEnvNamesIn(file)) {
          if (!documented.has(name) && !allowlisted.has(name)) {
            offenders.push(`${name} (${file.slice(root.length + 1)})`);
          }
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});

/**
 * The empty default above is only inert because the resolvers treat "" as
 * unset. Pin that for every override the Compose files forward, so a resolver
 * that starts honouring "" as a real value cannot turn the default into a
 * broken binary path or an unknown encoder family.
 */
describe("engine resolvers treat an empty override as unset", () => {
  const saved = new Map<string, string | undefined>();

  afterEach(() => {
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    saved.clear();
    vi.resetModules();
  });

  function setVar(name: string, value: string): void {
    if (!saved.has(name)) saved.set(name, process.env[name]);
    process.env[name] = value;
  }

  function setEmpty(name: string): void {
    setVar(name, "");
  }

  it("media-engine falls back to $PATH lookup for FFMPEG_PATH and FFPROBE_PATH", async () => {
    setEmpty("FFMPEG_PATH");
    setEmpty("FFPROBE_PATH");
    vi.resetModules();
    const { resolveFfmpeg, resolveFfprobe } = await import(
      "../../../packages/media-engine/src/binaries.js"
    );
    expect(resolveFfmpeg()).not.toBe("");
    expect(resolveFfprobe()).not.toBe("");
  });

  it("doc-engine falls back to $PATH lookup for QPDF_PATH, SOFFICE_PATH and PDFCPU_PATH", async () => {
    setEmpty("QPDF_PATH");
    setEmpty("SOFFICE_PATH");
    setEmpty("PDFCPU_PATH");
    vi.resetModules();
    const { resolveQpdf, resolveSoffice, resolvePdfcpu } = await import(
      "../../../packages/doc-engine/src/binaries.js"
    );
    expect(resolveQpdf()).not.toBe("");
    expect(resolveSoffice()).not.toBe("");
    expect(resolvePdfcpu()).not.toBe("");
  });

  it("GS_PATH and the font variables fall back when empty (#4316)", async () => {
    setEmpty("GS_PATH");
    setEmpty("SNAPOTTER_FONT_FILE");
    setVar("SNAPOTTER_FONT_FAMILY", "");
    vi.resetModules();
    const { resolveGs } = await import("../../../packages/doc-engine/src/binaries.js");
    expect(resolveGs()).not.toBe("");
    // An empty family next to a set file must not reach ffmpeg as "".
    setVar("SNAPOTTER_FONT_FILE", "/nonexistent/sentinel.ttf");
    const { resolveFontFile } = await import("../../../packages/media-engine/src/fonts.js");
    expect(resolveFontFile()).toEqual({ file: "/nonexistent/sentinel.ttf", family: "Sans" });
  });

  it("media-engine reports no requested family for an empty SNAPOTTER_HW_ACCEL", async () => {
    setEmpty("SNAPOTTER_HW_ACCEL");
    vi.resetModules();
    const { hwAccelStatus } = await import("../../../packages/media-engine/src/encoders.js");
    expect(hwAccelStatus().requested).toBeNull();
  });

  /**
   * The other half of the pass-through: a value the admin sets in `.env` has
   * to win over the $PATH lookup. Sentinel paths never spawn anything because
   * the resolvers short-circuit on the override, so this holds on CI shards
   * without the binaries too.
   */
  it("media-engine prefers a set FFMPEG_PATH and FFPROBE_PATH over $PATH", async () => {
    setVar("FFMPEG_PATH", "/nonexistent/sentinel-ffmpeg");
    setVar("FFPROBE_PATH", "/nonexistent/sentinel-ffprobe");
    vi.resetModules();
    const { resolveFfmpeg, resolveFfprobe } = await import(
      "../../../packages/media-engine/src/binaries.js"
    );
    expect(resolveFfmpeg()).toBe("/nonexistent/sentinel-ffmpeg");
    expect(resolveFfprobe()).toBe("/nonexistent/sentinel-ffprobe");
  });

  it("doc-engine prefers a set QPDF_PATH, SOFFICE_PATH and PDFCPU_PATH over $PATH", async () => {
    setVar("QPDF_PATH", "/nonexistent/sentinel-qpdf");
    setVar("SOFFICE_PATH", "/nonexistent/sentinel-soffice");
    setVar("PDFCPU_PATH", "/nonexistent/sentinel-pdfcpu");
    vi.resetModules();
    const { resolveQpdf, resolveSoffice, resolvePdfcpu } = await import(
      "../../../packages/doc-engine/src/binaries.js"
    );
    expect(resolveQpdf()).toBe("/nonexistent/sentinel-qpdf");
    expect(resolveSoffice()).toBe("/nonexistent/sentinel-soffice");
    expect(resolvePdfcpu()).toBe("/nonexistent/sentinel-pdfcpu");
  });

  it("media-engine reports the family a set SNAPOTTER_HW_ACCEL names", async () => {
    setVar("SNAPOTTER_HW_ACCEL", "nvenc");
    vi.resetModules();
    const encoders = await import("../../../packages/media-engine/src/encoders.js");
    // An empty inventory keeps the status call from probing a real ffmpeg.
    encoders.setEncoderInventoryForTests(new Set());
    const status = encoders.hwAccelStatus();
    expect(status.requested).toBe("nvenc");
    expect(status.recognized).toBe(true);
  });
});

/**
 * The engine block is only one part of `.env.example`. Every other documented
 * variable was still host-only: `MAX_PDF_PAGES`, `SNAPOTTER_TELEMETRY`, the
 * `OTEL_*` set, `SYNC_WAIT_MS` and the rest never entered the container from
 * `docker compose up` (#1306). The list below is derived from the whole file,
 * so a documented variable is either forwarded by both published files or
 * named here with the reason it cannot be.
 */
const NOT_FORWARDED: Record<string, string> = {
  AI_REMOTE_MAX_OCR_QUEUE:
    "worker-only; read by remote_server.py in docker-compose-ai-worker.yml, not the app container",
  HOST: "the image binds every interface, and narrowing it breaks the published port mapping",
  LOG_DIR: "the image fixes /data/logs inside the /data volume",
  FILES_STORAGE_PATH: "the image fixes /data/files inside the /data volume",
  PORT: "the image and its healthcheck fix 1349",
  WORKSPACE_PATH: "the image fixes /tmp/workspace, which the workspace volume mounts",
};

/**
 * Vars `.env.example` documents that neither the image nor the schema declares
 * a default for. An empty value is not a placeholder here: the reader treats it
 * as unset and falls back to the code's own default. That is the only safe
 * value for a kill switch that defaults to on, and for the OTLP endpoint whose
 * non-empty default would switch tracing on for every deployment.
 */
const OUTSIDE_SCHEMA_DEFAULTS = new Map<string, string>([
  ["AI_SIDECAR_IDLE_TIMEOUT", "600"],
  ["ANALYTICS_ENABLED", ""],
  ["OTEL_EXPORTER_OTLP_ENDPOINT", ""],
  ["OTEL_EXPORTER_OTLP_HEADERS", ""],
  ["OTEL_EXPORTER_OTLP_PROTOCOL", "http/protobuf"],
  ["OTEL_SERVICE_NAME", "snapotter-api"],
  ["OTEL_TRACES_EXPORTER", "otlp"],
  ["OTEL_TRACES_SAMPLER", "parentbased_always_on"],
  ["SENTRY_TRACES_SAMPLE_RATE", ""],
  ["SNAPOTTER_ALLOW_MODEL_DOWNLOAD", "0"],
  ["SNAPOTTER_ANALYTICS", ""],
  ["SNAPOTTER_ENV", ""],
  ["SNAPOTTER_POSTHOG_PROXY", ""],
  ["SNAPOTTER_SENTRY_DIAGNOSTIC", ""],
  ["SNAPOTTER_SENTRY_DSN_OVERRIDE", ""],
  ["SNAPOTTER_TELEMETRY", ""],
]);

/**
 * Connection strings the Compose files build from the POSTGRES_* and REDIS_*
 * values so the container always points at its own datastores, whatever the
 * host's `.env` says. They are deliberately not a copy of the schema default.
 */
const COMPUTED_VALUES = new Set(["DATABASE_URL", "DATABASE_MIGRATION_URL", "REDIS_URL"]);

/** Every `NAME=` line `.env.example` documents, commented or not. */
function documentedEnvNames(): string[] {
  const names: string[] = [];
  for (const line of read(".env.example").split(/\r?\n/)) {
    const match = line.match(/^#?\s*([A-Z][A-Z0-9_]*)=/);
    if (match) names.push(match[1]);
  }
  return names;
}

describe("published Compose files forward every documented runtime variable", () => {
  const documented = documentedEnvNames();
  const schema = zodSchema(root);
  const image = dockerfileEnv(root);

  /** The value the image or the schema produces when the admin sets nothing. */
  function expectedDefault(name: string): string | undefined {
    return image.get(name) ?? schema.get(name)?.default ?? OUTSIDE_SCHEMA_DEFAULTS.get(name);
  }

  it("parsed .env.example", () => {
    expect(documented.length).toBeGreaterThanOrEqual(90);
    expect(documented).toEqual(
      expect.arrayContaining([
        "BASE_PATH",
        "MAX_PDF_PAGES",
        "MAX_UPLOAD_SIZE_MB",
        "OTEL_EXPORTER_OTLP_ENDPOINT",
        "SNAPOTTER_TELEMETRY",
        "SYNC_WAIT_MS",
      ]),
    );
  });

  for (const file of PUBLISHED_COMPOSE_FILES) {
    it(`${file} forwards every documented variable, or lists why not`, () => {
      const env = composeEnv(file, "SnapOtter");
      const missing = documented.filter((name) => !env.has(name) && !(name in NOT_FORWARDED));
      expect(
        missing,
        `${file} must carry NAME=... for each of these, or explain it in NOT_FORWARDED`,
      ).toEqual([]);
    });
  }

  it("the not-forwarded list stays honest", () => {
    for (const file of PUBLISHED_COMPOSE_FILES) {
      const env = composeEnv(file, "SnapOtter");
      const wired = Object.keys(NOT_FORWARDED).filter((name) => env.has(name));
      expect(wired, `${file} now forwards these; drop them from NOT_FORWARDED`).toEqual([]);
    }
    const stale = Object.keys(NOT_FORWARDED).filter((name) => !documented.includes(name));
    expect(stale, "these are no longer documented; drop them from NOT_FORWARDED").toEqual([]);
    for (const [name, reason] of Object.entries(NOT_FORWARDED)) {
      expect(reason.trim(), `${name} needs a reason`).not.toBe("");
    }
  });

  for (const file of PUBLISHED_COMPOSE_FILES) {
    it(`${file} mirrors the real default for every forwarded variable`, () => {
      const env = composeEnv(file, "SnapOtter");
      // The engine overrides are pinned to an empty default by the spec above.
      const engineOverrides = new Set(documentedEngineOverrides());
      const unpinned: string[] = [];
      const wrong: string[] = [];
      for (const name of documented) {
        if (name in NOT_FORWARDED || engineOverrides.has(name)) continue;
        const value = env.get(name);
        if (value === undefined) continue; // the forwarding test above names it
        if (COMPUTED_VALUES.has(name)) {
          if (!value.includes("${")) wrong.push(`${name}: ${value} is not computed from the stack`);
          continue;
        }
        const expected = expectedDefault(name);
        if (expected === undefined) {
          unpinned.push(name);
          continue;
        }
        // Either the literal image/schema value or the host override with that
        // value as its fallback; both produce the same environment unset.
        if (value !== expected && value !== `\${${name}:-${expected}}`) {
          wrong.push(`${name}: ${value} does not default to ${JSON.stringify(expected)}`);
        }
      }
      expect(unpinned, "add these to OUTSIDE_SCHEMA_DEFAULTS with their code default").toEqual([]);
      expect(wrong, `${file} defaults drifted from the image and the schema`).toEqual([]);
    });
  }
});
