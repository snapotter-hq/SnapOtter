/**
 * Runs the release QA lanes against a running desktop app's built-in server.
 *
 *   QA_DESKTOP_SESSION_FILE=<session.json> QA_OUT_DIR=<dir> \
 *     ./apps/api/node_modules/.bin/tsx tests/qa/desktop-run.mts \
 *     [--base http://127.0.0.1:1349] [--api-args "--limit=10"] [--pw-args "smoke.qa.spec.ts"] \
 *     [lane ...]
 *
 * Run from the repo root. With no lanes it runs all of them. The session file
 * is the one a fleet build writes to SNAPOTTER_TEST_SESSION_FILE; QA_DESKTOP_TOKEN
 * works instead when only the token was copied over (the token never goes in
 * argv). --base defaults to the session file's port on 127.0.0.1; over an ssh
 * tunnel, forward the same port number. On Linux, QA_PG_URL (the embedded
 * Postgres on the host's loopback) turns on lifecycle's jobs-row checks.
 *
 * Writes <QA_OUT_DIR>/summary.json and summary.md: one row per lane with
 * pass, fail, error or skip, its exit code, duration, log and the lane's own
 * result files. A lane's verdict is its own exit status; nothing is
 * reinterpreted here.
 */

import { spawn } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  assertDesktopBaseUrl,
  DESKTOP_AUTH_OFF_TOKEN,
  desktopSession,
  installDesktopFetch,
} from "./lib/desktop-session.js";

const REPO = resolve(import.meta.dirname, "..", "..");
const TSX = join(REPO, "apps", "api", "node_modules", ".bin", "tsx");
const PLAYWRIGHT = join(REPO, "node_modules", ".bin", "playwright");
const PRELOAD = join(REPO, "tests", "qa", "lib", "desktop-preload.mts");

/* biome-ignore-start lint/suspicious/noUndeclaredEnvVars: QA harness runs outside Turbo. */
const OUT_DIR = process.env.QA_OUT_DIR;
const PG_URL = process.env.QA_PG_URL;
/* biome-ignore-end lint/suspicious/noUndeclaredEnvVars: QA harness runs outside Turbo. */

const API_MODES = [
  "canonical",
  "formats",
  "settings",
  "threeway",
  "invalid",
  "hostile",
  "generators",
  "multi",
  "archives",
  "controls",
] as const;

/** Lifecycle cases that read the jobs table, and the one that restarts the container. */
const LIFECYCLE_SQL_CASES = ["sync", "async", "cancel"];
const LIFECYCLE_ALL = [
  "sync",
  "async",
  "sse",
  "cancel",
  "duplicate",
  "pools",
  "batch",
  "pipeline",
  "pipeline-cross",
  "unknown-job",
];

/** Container-only QA tooling, listed so a summary says why it did not run. */
const NOT_ON_DESKTOP: Record<string, string> = {
  "lifecycle:restart":
    "docker restart of the app container; the desktop equivalent is the acceptance harness's crash and relaunch phases",
  "backup-restore-drill":
    "builds and destroys its own Compose stacks; a desktop app has no volumes or pg_dump path",
  "integrity-audit":
    "docker exec into the Postgres, Redis and app containers; no desktop equivalent outside the runtime",
  "seed-ai-models": "copies models into a container volume",
  "verify-ai / verify-ai-install-complete / verify-installed-ai-production / install-ai-bundles-ui":
    "AI bundle install lanes; run by hand after installing bundles in the app (ai-matrix covers what is installed)",
};

interface LaneResult {
  lane: string;
  result: "pass" | "fail" | "error" | "skip";
  exitCode: number | null;
  seconds: number;
  log?: string;
  artifacts?: string[];
  note?: string;
}

function parseArgs(argv: string[]) {
  const options: { base?: string; apiArgs: string[]; pwArgs: string[]; lanes: string[] } = {
    apiArgs: [],
    pwArgs: [],
    lanes: [],
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--base") options.base = argv[++i];
    else if (arg === "--api-args")
      options.apiArgs = (argv[++i] ?? "").split(/\s+/u).filter(Boolean);
    else if (arg === "--pw-args") options.pwArgs = (argv[++i] ?? "").split(/\s+/u).filter(Boolean);
    else if (arg.startsWith("--")) throw new Error(`unknown option ${arg}`);
    else options.lanes.push(arg);
  }
  return options;
}

function allLanes(): string[] {
  return [
    ...API_MODES.map((mode) => `api-${mode}`),
    "lifecycle",
    "pipeline-api",
    "ai-matrix",
    "pw-qa",
    "pw-editor",
  ];
}

function runLogged(
  command: string,
  args: string[],
  env: NodeJS.ProcessEnv,
  logPath: string,
): Promise<number | null> {
  return new Promise((done) => {
    const log = createWriteStream(logPath);
    const child = spawn(command, args, { cwd: REPO, env, stdio: ["ignore", "pipe", "pipe"] });
    for (const stream of [child.stdout, child.stderr]) {
      stream.on("data", (chunk: Buffer) => {
        log.write(chunk);
        process.stdout.write(chunk);
      });
    }
    child.on("error", (error) => {
      log.write(`spawn failed: ${error.message}\n`);
      log.end(() => done(null));
    });
    child.on("close", (code) => log.end(() => done(code)));
  });
}

async function bundleStates(base: string): Promise<{ installed: string[]; error?: string }> {
  const response = await fetch(`${base}/api/v1/features`).catch((error: Error) => error);
  if (response instanceof Error) return { installed: [], error: response.message };
  if (!response.ok) return { installed: [], error: `GET /api/v1/features ${response.status}` };
  const body = (await response.json()) as { bundles?: { id: string; status: string }[] };
  return {
    installed: (body.bundles ?? []).filter((b) => b.status === "installed").map((b) => b.id),
  };
}

function verdict(code: number | null): LaneResult["result"] {
  if (code === 0) return "pass";
  if (code === 1) return "fail";
  return "error";
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  const session = desktopSession();
  if (!session) throw new Error("set QA_DESKTOP_SESSION_FILE (or QA_DESKTOP_TOKEN)");
  const base = (options.base ?? (session.port ? `http://127.0.0.1:${session.port}` : "")).replace(
    /\/$/u,
    "",
  );
  if (!base) throw new Error("--base is required when the token came from QA_DESKTOP_TOKEN");
  assertDesktopBaseUrl(base, session);

  const outDir = resolve(OUT_DIR ?? join(REPO, "test-results", "desktop-qa"));
  mkdirSync(outDir, { recursive: true });

  // This process's own probes need the cookie too.
  installDesktopFetch(base, session);
  const health = await fetch(`${base}/api/v1/health`).catch(() => null);
  if (!health?.ok) throw new Error(`no healthy desktop server at ${base}`);
  const probe = await fetch(`${base}/api/v1/settings`);
  if (probe.status !== 200) {
    throw new Error(`the session cookie was refused (${probe.status}); is the token current?`);
  }

  const lanes = options.lanes.length > 0 ? options.lanes : allLanes();
  const known = new Set(allLanes());
  const unknown = lanes.filter((lane) => !known.has(lane));
  if (unknown.length)
    throw new Error(`unknown lane(s) ${unknown.join(", ")}; known: ${[...known].join(", ")}`);

  const runId = `desktop-${Date.now()}`;
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    QA_BASE_URL: base,
    QA_OUT_DIR: outDir,
    QA_USERNAME: process.env.QA_USERNAME ?? "admin",
    // The lanes refuse to start without a password; auth is off on desktop.
    QA_PASSWORD: process.env.QA_PASSWORD || DESKTOP_AUTH_OFF_TOKEN,
    PLAYWRIGHT_RUN_ID: runId,
  };
  const tsxArgs = (script: string, args: string[]) => [
    "--import",
    PRELOAD,
    join(REPO, "tests", "qa", script),
    ...args,
  ];

  const results: LaneResult[] = [];
  for (const lane of lanes) {
    const log = join(outDir, `${lane}.log`);
    const started = Date.now();
    let code: number | null;
    let note: string | undefined;
    let artifacts: string[] = [];

    if (lane.startsWith("api-")) {
      const mode = lane.slice(4);
      code = await runLogged(TSX, tsxArgs("api-sweep.mts", [mode, ...options.apiArgs]), env, log);
      artifacts = [`lane-${mode}.jsonl`, `lane-${mode}-summary.json`].map((f) => join(outDir, f));
      const summaryPath = join(outDir, `lane-${mode}-summary.json`);
      if (existsSync(summaryPath)) {
        const summary = JSON.parse(readFileSync(summaryPath, "utf8")) as {
          counts?: Record<string, number>;
        };
        note = Object.entries(summary.counts ?? {})
          .map(([k, v]) => `${k} ${v}`)
          .join(", ");
      }
    } else if (lane === "lifecycle") {
      const cases = PG_URL
        ? LIFECYCLE_ALL
        : LIFECYCLE_ALL.filter((c) => !LIFECYCLE_SQL_CASES.includes(c));
      code = await runLogged(TSX, tsxArgs("lifecycle-sweep.mts", cases), env, log);
      artifacts = [join(outDir, "lifecycle.json")];
      note = PG_URL
        ? "restart not run (container-only)"
        : `skipped ${LIFECYCLE_SQL_CASES.join(", ")} (need QA_PG_URL) and restart (container-only)`;
    } else if (lane === "pipeline-api") {
      code = await runLogged(TSX, tsxArgs("pipeline-api-test.mts", []), env, log);
      const written = join(REPO, "docs", "qa", "pipeline-api-results.json");
      if (existsSync(written)) {
        const copy = join(outDir, "pipeline-api-results.json");
        writeFileSync(copy, readFileSync(written));
        artifacts = [copy];
      }
    } else if (lane === "ai-matrix") {
      const bundles = await bundleStates(base);
      if (bundles.error) {
        code = 2;
        note = bundles.error;
        writeFileSync(log, `${bundles.error}\n`);
      } else {
        // Nothing installed means every AI tool must refuse; anything installed
        // must produce a verified output.
        const expect = bundles.installed.length === 0 ? "gated" : "installed";
        const out = join(outDir, "ai-matrix.jsonl");
        code = await runLogged(
          TSX,
          tsxArgs("verify-ai-tool-matrix.mts", []),
          { ...env, QA_EXPECT: expect, QA_OUT: out, QA_PROFILE: `desktop-${process.platform}` },
          log,
        );
        artifacts = [out];
        note = `QA_EXPECT=${expect}; installed: ${bundles.installed.join(", ") || "none"}`;
      }
    } else {
      const config =
        lane === "pw-qa" ? "playwright.qa.config.ts" : "playwright.editor-qa.config.ts";
      code = await runLogged(
        PLAYWRIGHT,
        ["test", "--config", join(REPO, "tests", "qa", config), ...options.pwArgs],
        env,
        log,
      );
      const scope = lane === "pw-qa" ? "production-qa" : "production-editor-qa";
      artifacts = [join(REPO, "test-results", "e2e-runs", runId, scope)];
    }

    results.push({
      lane,
      result: verdict(code),
      exitCode: code,
      seconds: Math.round((Date.now() - started) / 1000),
      log,
      artifacts,
      note,
    });
  }
  for (const [lane, why] of Object.entries(NOT_ON_DESKTOP)) {
    results.push({ lane, result: "skip", exitCode: null, seconds: 0, note: why });
  }

  writeFileSync(
    join(outDir, "summary.json"),
    `${JSON.stringify({ baseUrl: base, platform: process.platform, results }, null, 2)}\n`,
  );
  const rows = results.map(
    (r) => `| ${r.lane} | ${r.result} | ${r.exitCode ?? ""} | ${r.seconds} | ${r.note ?? ""} |`,
  );
  writeFileSync(
    join(outDir, "summary.md"),
    `# Desktop QA ${base}\n\n| lane | result | exit | s | note |\n|---|---|---|---|---|\n${rows.join("\n")}\n`,
  );
  console.log(`\n${rows.join("\n")}\nsummary: ${join(outDir, "summary.md")}`);
  process.exit(results.some((r) => r.result === "fail" || r.result === "error") ? 1 : 0);
}

main().catch((error) => {
  console.error("FATAL:", error instanceof Error ? error.message : error);
  process.exit(2);
});
