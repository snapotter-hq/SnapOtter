import { spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// Exercises the REAL docker/embedded-lib.sh (sourced, not mirrored) so the test
// cannot drift from what ships in the image. Mirrors entrypoint-permissions.test.ts.
const here = dirname(fileURLToPath(import.meta.url));
const LIB = resolve(here, "../../../docker/embedded-lib.sh");

// Run `snippet` with env after sourcing the lib; capture status + output.
function runLib(
  snippet: string,
  env: Record<string, string> = {},
): { status: number; stdout: string; stderr: string } {
  const res = spawnSync("/bin/sh", ["-c", `. "${LIB}"\n${snippet}`], {
    encoding: "utf-8",
    env: { PATH: process.env.PATH ?? "", ...env },
    // spawnSync blocks the worker, so vitest's own timeout cannot reach it. A
    // regression that reintroduces an unbounded wait (#962) would hang the run
    // rather than fail it; this turns that into a distinct, fast failure.
    timeout: 15_000,
    killSignal: "SIGKILL",
  });
  if (res.error) {
    return {
      status: 124,
      stdout: (res.stdout ?? "").trim(),
      stderr: `${res.stderr ?? ""}\nrunLib: ${res.error.message}`,
    };
  }
  return { status: res.status ?? 1, stdout: (res.stdout ?? "").trim(), stderr: res.stderr ?? "" };
}

describe("embedded-lib.sh decide_run_mode", () => {
  it("embedded when both URLs unset and EMBEDDED unset", () => {
    const r = runLib("decide_run_mode");
    expect(r.status).toBe(0);
    expect(r.stdout).toBe("embedded");
  });

  // The coupled switch this issue removed: DATABASE_URL alone now means an
  // external Postgres with the in-container Redis, which is the shape Azure
  // Container Apps needs (#1104, #730).
  it("embedded when only DATABASE_URL is set, so Redis still runs here", () => {
    const r = runLib("decide_run_mode", { DATABASE_URL: "postgres://x@db/y" });
    expect(r.status).toBe(0);
    expect(r.stdout).toBe("embedded");
  });

  it("embedded when only REDIS_URL is set, so Postgres still runs here", () => {
    const r = runLib("decide_run_mode", { REDIS_URL: "redis://r" });
    expect(r.status).toBe(0);
    expect(r.stdout).toBe("embedded");
  });

  it("external when both URLs are set", () => {
    const r = runLib("decide_run_mode", {
      DATABASE_URL: "postgres://x@db/y",
      REDIS_URL: "redis://r",
    });
    expect(r.status).toBe(0);
    expect(r.stdout).toBe("external");
  });

  it.each([
    ["no URLs", {}],
    ["one URL", { DATABASE_URL: "postgres://x@db/y" }],
    ["both URLs", { DATABASE_URL: "postgres://x@db/y", REDIS_URL: "redis://r" }],
  ])("external when EMBEDDED=0 even with %s", (_label, env) => {
    // The verification images run a command with no database at all, so this
    // must stay a plain "external" rather than a fatal config error.
    const r = runLib("decide_run_mode", { ...env, EMBEDDED: "0" });
    expect(r.status).toBe(0);
    expect(r.stdout).toBe("external");
  });
});

describe("embedded-lib.sh AI worker run mode (#6352)", () => {
  const workerCommand =
    "/data/ai/venv/bin/python3 /app/packages/ai/python/remote_server.py --host 0.0.0.0 --port 13590";

  it("is ai-worker for SNAPOTTER_ROLE=ai-worker, even with no database URLs", () => {
    const r = runLib("decide_run_mode", { SNAPOTTER_ROLE: "ai-worker" });
    expect(r.status).toBe(0);
    expect(r.stdout).toBe("ai-worker");
  });

  it("is ai-worker for an explicit remote_server.py command", () => {
    const r = runLib(`decide_run_mode ${workerCommand}`);
    expect(r.status).toBe(0);
    expect(r.stdout).toBe("ai-worker");
  });

  it("stays embedded for the image's own command", () => {
    const r = runLib("decide_run_mode node --enable-source-maps dist/index.js");
    expect(r.stdout).toBe("embedded");
  });

  it("refuses an unknown role instead of booting the full app", () => {
    const r = runLib("decide_run_mode", { SNAPOTTER_ROLE: "gpu-worker" });
    expect(r.status).toBe(1);
    expect(r.stdout).toBe("");
    expect(r.stderr).toContain("SNAPOTTER_ROLE=gpu-worker is not a known role");
  });

  it("swaps only the image's default command for the worker", () => {
    expect(runLib("ai_worker_is_default_command").status).toBe(0);
    expect(
      runLib("ai_worker_is_default_command node --conditions=snapotter-prod dist/index.js").status,
    ).toBe(0);
    expect(runLib("ai_worker_is_default_command sh").status).toBe(1);
    expect(runLib(`ai_worker_is_default_command ${workerCommand}`).status).toBe(1);
  });

  it.each([
    ["the --host argument", `${workerCommand}`, {}, "0.0.0.0"],
    ["--host=", "python3 remote_server.py --host=10.0.0.5", {}, "10.0.0.5"],
    [
      "AI_REMOTE_HOST",
      "python3 remote_server.py",
      { AI_REMOTE_HOST: "192.168.1.9" },
      "192.168.1.9",
    ],
    ["the script default", "python3 remote_server.py", {}, "127.0.0.1"],
  ])("reads the bind address from %s", (_label, command, env, expected) => {
    expect(runLib(`ai_worker_bind_host ${command}`, env).stdout).toBe(expected);
  });

  it.each([
    ["the --port argument", `${workerCommand}`, {}, "13590"],
    ["--port=", "python3 remote_server.py --port=9000", {}, "9000"],
    ["AI_REMOTE_PORT", "python3 remote_server.py", { AI_REMOTE_PORT: "9100" }, "9100"],
    ["the script default", "python3 remote_server.py", {}, "13590"],
    [
      "--port over AI_REMOTE_PORT",
      "python3 remote_server.py --port 9000",
      { AI_REMOTE_PORT: "9100" },
      "9000",
    ],
  ])("reads the bind port from %s", (_label, command, env, expected) => {
    expect(runLib(`ai_worker_bind_port ${command}`, env).stdout).toBe(expected);
  });

  it("fails cleanly when a reachable bind has no token", () => {
    const r = runLib(`ai_worker_check_token ${workerCommand}`, { AI_REMOTE_TOKEN: "  " });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("AI_REMOTE_TOKEN is empty");
    expect(r.stderr).toContain("AI_REMOTE_TOKEN_FILE");
  });

  it("accepts a reachable bind with a token, and a loopback bind without one", () => {
    expect(
      runLib(`ai_worker_check_token ${workerCommand}`, { AI_REMOTE_TOKEN: "s3cret" }).status,
    ).toBe(0);
    for (const host of ["127.0.0.1", "localhost", "::1", "[::1]", "LOCALHOST"]) {
      expect(runLib(`ai_worker_check_token remote_server.py --host ${host}`).status, host).toBe(0);
    }
  });

  it("runs the preload only when AI_PRELOAD_BUNDLES is set, and returns its status", () => {
    expect(runLib("ai_worker_preload false").status).toBe(0);
    expect(
      runLib("ai_worker_preload false", { AI_PRELOAD_BUNDLES: "upscale-enhance" }).status,
    ).toBe(1);
    expect(runLib("ai_worker_preload true", { AI_PRELOAD_BUNDLES: "all" }).status).toBe(0);
  });

  it("forwards a stop signal to the preload and does not report success", () => {
    // The child ignores nothing: it exits 0 on TERM, which must still not let
    // the entrypoint go on to start the server during a docker stop.
    const r = runLib(
      [
        "dir=$(mktemp -d)",
        'mkfifo "$dir/ready"',
        // The child opens the FIFO only after its trap is set, and the open
        // blocks until the signaller reads it, so TERM cannot arrive early.
        "printf '%s\\n' \"trap 'exit 0' TERM\" 'echo ready > \"$1\"' 'while :; do sleep 0.1; done' > \"$dir/child\"",
        '( read -r _ < "$dir/ready"; kill -TERM $$ ) &',
        'ai_worker_preload sh "$dir/child" "$dir/ready"',
        'echo "status=$?"',
        'rm -rf "$dir"',
      ].join("\n"),
      { AI_PRELOAD_BUNDLES: "upscale-enhance" },
    );
    expect(r.stdout).toBe("status=143");
  });
});

describe("embedded-lib.sh AI worker state and health check (#6436)", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "ai-worker-state-"));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  const state = () => join(dir, "ai-worker");

  it("uses a state file under /run", () => {
    expect(runLib('printf "%s" "$AI_WORKER_STATE_FILE"').stdout).toBe("/run/snapotter-ai-worker");
  });

  it("records the worker mode and bound port, and reads the port back", () => {
    expect(runLib(`ai_worker_state_write "${state()}" 9000`).status).toBe(0);
    expect(readFileSync(state(), "utf8")).toBe("ai-worker 9000\n");
    const r = runLib(`read_ai_worker_state "${state()}"`);
    expect(r.status).toBe(0);
    expect(r.stdout).toBe("9000");
  });

  it("refuses a missing or malformed worker record", () => {
    expect(runLib(`read_ai_worker_state "${state()}"`).status).toBe(1);
    writeFileSync(state(), "ai-worker not-a-port\n");
    expect(runLib(`read_ai_worker_state "${state()}"`).status).toBe(1);
    writeFileSync(state(), "app 1349\n");
    expect(runLib(`read_ai_worker_state "${state()}"`).status).toBe(1);
  });

  it("warns but does not fail the boot when the record cannot be written", () => {
    const r = runLib(`ai_worker_state_write "${join(dir, "missing", "ai-worker")}" 9000`);
    expect(r.status).toBe(0);
    expect(r.stderr).toContain("WARNING: could not record the AI worker port");
  });

  const healthCases: Array<[string, string | null, Record<string, string>, string]> = [
    ["a recorded worker", "ai-worker 9000\n", {}, "http://localhost:9000/livez"],
    [
      "the worker role and AI_REMOTE_PORT when no record exists",
      null,
      { SNAPOTTER_ROLE: "ai-worker", AI_REMOTE_PORT: "9100" },
      "http://localhost:9100/livez",
    ],
    [
      "the default worker port when no record or env port exists",
      null,
      { SNAPOTTER_ROLE: "ai-worker" },
      "http://localhost:13590/livez",
    ],
    ["the default app URL", null, {}, "http://localhost:1349/api/v1/health"],
    [
      "the app PORT when no record exists",
      null,
      { PORT: "4321" },
      "http://localhost:4321/api/v1/health",
    ],
    [
      "the env fallback when the record is malformed",
      "garbage\n",
      { SNAPOTTER_ROLE: "ai-worker", AI_REMOTE_PORT: "9100" },
      "http://localhost:9100/livez",
    ],
  ];

  it.each(healthCases)("builds the health check URL for %s", (_label, content, env, expected) => {
    if (content !== null) writeFileSync(state(), content);
    const r = runLib(`AI_WORKER_STATE_FILE="${state()}"\nai_worker_healthcheck_url`, env);
    expect(r.status).toBe(0);
    expect(r.stdout).toBe(expected);
  });
});

describe("embedded-lib.sh embedded_services_from_urls", () => {
  it.each([
    ["both", {}, "postgres redis"],
    ["external Postgres", { DATABASE_URL: "postgres://x@db/y" }, "redis"],
    ["external Redis", { REDIS_URL: "redis://r" }, "postgres"],
    ["both external", { DATABASE_URL: "postgres://x@db/y", REDIS_URL: "redis://r" }, ""],
  ])("reads %s from the URLs", (_label, env, expected) => {
    expect(runLib("embedded_services_from_urls", env).stdout).toBe(expected);
  });

  it("names the services for the boot banner", () => {
    expect(runLib("embedded_service_names 'postgres redis'").stdout).toBe("Postgres + Redis");
    expect(runLib("embedded_service_names redis").stdout).toBe("Redis");
    expect(runLib("embedded_service_names ''").stdout).toBe("nothing");
  });
});

describe("embedded-lib.sh embedded_apply_service_flags", () => {
  const flags = (env: Record<string, string> = {}, arg = "") =>
    runLib(
      `embedded_apply_service_flags ${arg}\nprintf '%s|%s' "$EMBEDDED_POSTGRES" "$EMBEDDED_REDIS"`,
      env,
    );

  it("derives both flags from the URLs when called without a service list", () => {
    expect(flags().stdout).toBe("1|1");
    expect(flags({ DATABASE_URL: "postgres://x@db/y" }).stdout).toBe("0|1");
    expect(flags({ REDIS_URL: "redis://r" }).stdout).toBe("1|0");
    expect(flags({ DATABASE_URL: "postgres://x@db/y", REDIS_URL: "redis://r" }).stdout).toBe("0|0");
  });

  it("takes an explicit list, which is what a docker exec shell hands it", () => {
    // The caller's own environment has no URLs at all, so only the argument can
    // say that Postgres is external.
    expect(flags({}, "redis").stdout).toBe("0|1");
    expect(flags({}, "postgres").stdout).toBe("1|0");
    expect(flags({}, "''").stdout).toBe("0|0");
  });
});

describe("embedded-lib.sh embedded service state file", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "embedded-state-"));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  const state = () => join(dir, "services");

  it("records the services and reads them back for a docker exec shell", () => {
    expect(runLib(`embedded_service_state_write "${state()}" "redis"`).status).toBe(0);
    expect(readFileSync(state(), "utf8")).toBe("redis\n");
    // The reader's own environment has no URLs, so a missing file would answer
    // "postgres redis"; the record is what makes it answer "redis".
    expect(runLib(`read_embedded_service_state "${state()}"`).stdout).toBe("redis");
  });

  it("falls back to the URLs when no record exists", () => {
    expect(runLib(`read_embedded_service_state "${state()}"`).stdout).toBe("postgres redis");
    expect(
      runLib(`read_embedded_service_state "${state()}"`, { DATABASE_URL: "postgres://x@db/y" })
        .stdout,
    ).toBe("redis");
  });

  it("warns but does not fail the boot when the record cannot be written", () => {
    const r = runLib(`embedded_service_state_write "${join(dir, "missing", "services")}" "redis"`);
    expect(r.status).toBe(0);
    expect(r.stderr).toContain("WARNING: could not record the in-container services");
  });
});

describe("embedded-lib.sh embedded_prune_s6_services", () => {
  // A copy of the real tree, so the test can prove the image is untouched and
  // run twice against the same directory.
  const source = resolve(here, "../../../docker/s6/s6-rc.d");
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "s6-tree-"));
    cpSync(source, join(dir, "s6-rc.d"), { recursive: true });
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  const tree = () => join(dir, "s6-rc.d");
  const prune = (env: Record<string, string> = {}) =>
    runLib(`embedded_prune_s6_services "${tree()}"`, env);
  const exists = (rel: string) => existsSync(join(tree(), rel));

  it("keeps the whole tree when both databases run in the container", () => {
    expect(prune().status).toBe(0);
    for (const service of [
      "postgres",
      "postgres-init",
      "postgres-ready",
      "redis",
      "redis-ready",
      "snapotter",
    ]) {
      expect(exists(service), service).toBe(true);
      expect(exists(`user/contents.d/${service}`), service).toBe(true);
    }
  });

  it("detaches Postgres for an external DATABASE_URL and leaves Redis alone", () => {
    expect(prune({ EMBEDDED_POSTGRES: "0", EMBEDDED_REDIS: "1" }).status).toBe(0);
    for (const service of ["postgres", "postgres-init", "postgres-ready"]) {
      expect(exists(service), service).toBe(false);
      expect(exists(`user/contents.d/${service}`), service).toBe(false);
    }
    // s6-rc pulls a dependency in even when the bundle does not name it, so
    // this link is the difference between "not in the bundle" and "not started".
    expect(exists("snapotter/dependencies.d/postgres-ready")).toBe(false);
    expect(exists("redis")).toBe(true);
    expect(exists("redis-ready")).toBe(true);
    expect(exists("snapotter/dependencies.d/redis-ready")).toBe(true);
  });

  it("detaches Redis for an external REDIS_URL and leaves Postgres alone", () => {
    expect(prune({ EMBEDDED_POSTGRES: "1", EMBEDDED_REDIS: "0" }).status).toBe(0);
    expect(exists("redis")).toBe(false);
    expect(exists("redis-ready")).toBe(false);
    expect(exists("snapotter/dependencies.d/redis-ready")).toBe(false);
    expect(exists("postgres")).toBe(true);
    expect(exists("postgres-ready")).toBe(true);
    expect(exists("snapotter/dependencies.d/postgres-ready")).toBe(true);
  });

  it("detaches both when both URLs are set, leaving only the app", () => {
    expect(prune({ EMBEDDED_POSTGRES: "0", EMBEDDED_REDIS: "0" }).status).toBe(0);
    expect(exists("user/contents.d/snapotter")).toBe(true);
    expect(exists("snapotter/dependencies.d")).toBe(true);
    expect(exists("snapotter/run")).toBe(true);
    // No dependency file may be left pointing at a service that no longer
    // exists, or s6-rc-compile fails and the container never starts.
    for (const dep of ["postgres-ready", "redis-ready"]) {
      expect(exists(`snapotter/dependencies.d/${dep}`), dep).toBe(false);
    }
  });

  it("fails loudly on a path that is not an s6 tree instead of starting the wrong service", () => {
    const r = runLib(`embedded_prune_s6_services "${join(dir, "absent")}"`, {
      EMBEDDED_POSTGRES: "0",
    });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("is not an s6 service tree");
  });
});

describe("embedded-lib.sh embedded_requires_root", () => {
  it("succeeds when uid is 0", () => {
    expect(runLib("embedded_requires_root 0").status).toBe(0);
  });

  it("fails with actionable guidance when uid is non-zero", () => {
    const r = runLib("embedded_requires_root 1000");
    expect(r.status).toBe(1);
    expect(r.stderr.toLowerCase()).toContain("root");
    expect(r.stderr).toContain("Compose");
  });
});

describe("embedded-lib.sh sqlite_autodetect_path", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "sqlite-detect-"));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("echoes empty when no snapotter.db is present", () => {
    expect(runLib(`sqlite_autodetect_path '${dir}'`).stdout).toBe("");
  });

  it("echoes the db path when snapotter.db exists and no override is set", () => {
    writeFileSync(join(dir, "snapotter.db"), "x");
    expect(runLib(`sqlite_autodetect_path '${dir}'`).stdout).toBe(join(dir, "snapotter.db"));
  });

  it("honors an explicit SQLITE_MIGRATE_PATH over auto-detect", () => {
    writeFileSync(join(dir, "snapotter.db"), "x");
    const r = runLib(`sqlite_autodetect_path '${dir}'`, {
      SQLITE_MIGRATE_PATH: "/custom/legacy.db",
    });
    expect(r.stdout).toBe("/custom/legacy.db");
  });
});

describe("embedded-lib.sh check_pg_version", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "pgver-"));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("succeeds when PG_VERSION matches the installed major", () => {
    writeFileSync(join(dir, "PG_VERSION"), "17\n");
    expect(runLib(`check_pg_version '${dir}' 17`).status).toBe(0);
  });

  it("fails loudly when PG_VERSION is a different major", () => {
    writeFileSync(join(dir, "PG_VERSION"), "16\n");
    const r = runLib(`check_pg_version '${dir}' 17`);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("16");
    expect(r.stderr).toContain("17");
    expect(r.stderr.toLowerCase()).toContain("manual");
  });

  it("succeeds (no-op) when PG_VERSION is absent (fresh data dir)", () => {
    expect(runLib(`check_pg_version '${dir}' 17`).status).toBe(0);
  });
});

describe("embedded-lib.sh check_pgdata_filesystem", () => {
  let bin: ReturnType<typeof probeBin>;
  beforeEach(() => {
    bin = probeBin();
  });
  afterEach(() => {
    rmSync(bin.dir, { recursive: true, force: true });
  });

  const withType = (type: string, path = "/data/postgres") => {
    bin.write("stat", `printf '%s\\n' '${type}'`);
    return bin.run(`check_pgdata_filesystem '${path}'`);
  };

  it.each(["ext4", "xfs", "btrfs", "overlay", "tmpfs", "zfs"])(
    "allows the local filesystem type %s",
    (type) => {
      const r = withType(type);
      expect(r.status).toBe(0);
      expect(r.stderr).toBe("");
    },
  );

  it.each(["smb3", "cifs", "smbfs"])("refuses %s with the way out (#1104)", (type) => {
    // Azure Container Apps mounts persistent storage over SMB. initdb fails
    // there with no hint about the cause, which is what this check replaces.
    const r = withType(type);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('is on the "');
    expect(r.stderr).toContain("SMB/CIFS");
    expect(r.stderr).toContain("DATABASE_URL");
    expect(r.stderr).toContain("Redis can stay");
  });

  it.each(["nfs", "nfs4", "9p", "fuse.smbnetfs"])(
    "warns but boots on the network filesystem %s",
    (type) => {
      // NFS is unsupported for PGDATA too, but some setups do work. A refusal
      // here would be a regression for them; the warning still points at the
      // managed database that removes the risk.
      const r = withType(type);
      expect(r.status).toBe(0);
      expect(r.stderr).toContain("WARNING");
      expect(r.stderr).toContain("DATABASE_URL");
    },
  );

  it("probes the parent when the data directory does not exist yet", () => {
    const parent = join(bin.dir, "data");
    mkdirSync(parent);
    bin.write("stat", `printf '%s' "$4" > "${join(bin.dir, "stat.path")}"; printf 'ext4\\n'`);
    const r = bin.run(`check_pgdata_filesystem '${join(parent, "postgres")}'`);
    expect(r.status).toBe(0);
    expect(readFileSync(join(bin.dir, "stat.path"), "utf8")).toBe(parent);
  });

  it("boots when the platform cannot report a filesystem type", () => {
    // BusyBox and some systems lack GNU stat's -f. An unknown type is not a
    // reason to refuse a volume that may be perfectly local.
    const r = runLib(`check_pgdata_filesystem '${bin.dir}'`, { PATH: bin.dir });
    expect(r.status).toBe(0);
    expect(r.stderr).toBe("");
  });
});

describe("embedded-lib.sh embedded_port", () => {
  it.each(["1", "5432", "65535"])("accepts %s", (port) => {
    const r = runLib(`embedded_port EMBEDDED_PG_PORT ${port}`);
    expect(r.status).toBe(0);
    expect(r.stdout).toBe(port);
  });

  it.each(["", "0", "65536", "99999999", "05432", "54x", "-1", " 5432"])(
    "refuses %j and names the variable",
    (port) => {
      const r = runLib(`embedded_port EMBEDDED_PG_PORT '${port}'`);
      expect(r.status).toBe(1);
      expect(r.stderr).toContain("EMBEDDED_PG_PORT must be a port number from 1 to 65535");
    },
  );
});

describe("embedded-lib.sh export_embedded_db_env", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "db-env-"));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  // No secrets directory, so the install runs on the fixed passwords.
  const exportEnv = () => `export_embedded_db_env "${join(dir, "secrets")}"`;
  const printEnv =
    'printf "%s\\n" "$EMBEDDED_PG_PORT" "$EMBEDDED_REDIS_PORT" "$DATABASE_URL" "$DATABASE_MIGRATION_URL" "$REDIS_URL"';

  it("uses the container's ports when the variables are unset or empty", () => {
    const unsetOrEmpty: Array<Record<string, string>> = [
      {},
      { EMBEDDED_PG_PORT: "", EMBEDDED_REDIS_PORT: "" },
    ];
    for (const env of unsetOrEmpty) {
      const r = runLib(`${exportEnv()} && ${printEnv}`, env);
      expect(r.status).toBe(0);
      expect(r.stdout.split("\n")).toEqual([
        "5432",
        "6379",
        "postgres://snapotter_app:snapotter_app@127.0.0.1:5432/snapotter",
        "postgres://snapotter:snapotter@127.0.0.1:5432/snapotter",
        "redis://127.0.0.1:6379",
      ]);
    }
  });

  it("puts the configured ports in every URL", () => {
    const r = runLib(`${exportEnv()} && ${printEnv}`, {
      EMBEDDED_PG_PORT: "15432",
      EMBEDDED_REDIS_PORT: "16379",
    });
    expect(r.status).toBe(0);
    expect(r.stdout.split("\n")).toEqual([
      "15432",
      "16379",
      "postgres://snapotter_app:snapotter_app@127.0.0.1:15432/snapotter",
      "postgres://snapotter:snapotter@127.0.0.1:15432/snapotter",
      "redis://127.0.0.1:16379",
    ]);
  });

  it("stops on a bad port instead of building URLs around it", () => {
    const r = runLib(exportEnv(), { EMBEDDED_REDIS_PORT: "6379x" });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("EMBEDDED_REDIS_PORT must be a port number from 1 to 65535");
  });

  it("refuses one port for both databases", () => {
    // Redis would take it first, and Postgres would retry the bind until its
    // readiness timeout ran out, ten minutes by default.
    const r = runLib(exportEnv(), {
      EMBEDDED_PG_PORT: "16379",
      EMBEDDED_REDIS_PORT: "16379",
    });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("EMBEDDED_PG_PORT and EMBEDDED_REDIS_PORT are both 16379");
  });
});

describe("embedded-lib.sh export_embedded_db_env per service", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "db-env-mixed-"));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  const secrets = () => join(dir, "secrets");
  const show = (env: Record<string, string>) =>
    runLib(
      `export_embedded_db_env "${secrets()}"\n` +
        // biome-ignore lint/suspicious/noTemplateCurlyInString: shell parameter expansion
        'printf "%s\\n" "$DATABASE_URL" "${DATABASE_MIGRATION_URL-unset}" "$REDIS_URL" "${REDISCLI_AUTH-unset}"',
      env,
    );

  it("keeps the external DATABASE_URL and exports only the in-container Redis", () => {
    // The requested shape (#1104): a managed Postgres plus the container's own
    // Redis. The operator's URL is left exactly as given, so the app reaches
    // the managed instance rather than a loopback that is not listening.
    const r = show({
      DATABASE_URL: "postgres://app@managed:5432/snapotter",
      DATABASE_MIGRATION_URL: "postgres://owner@managed:5432/snapotter",
    });
    expect(r.status).toBe(0);
    expect(r.stdout.split("\n")).toEqual([
      "postgres://app@managed:5432/snapotter",
      "postgres://owner@managed:5432/snapotter",
      "redis://127.0.0.1:6379",
      "unset",
    ]);
  });

  it("keeps the external REDIS_URL and exports only the in-container Postgres", () => {
    const r = show({ REDIS_URL: "redis://:pw@managed:6379" });
    expect(r.status).toBe(0);
    expect(r.stdout.split("\n")).toEqual([
      "postgres://snapotter_app:snapotter_app@127.0.0.1:5432/snapotter",
      "postgres://snapotter:snapotter@127.0.0.1:5432/snapotter",
      "redis://:pw@managed:6379",
      "unset",
    ]);
  });

  it("honors the ports of the databases it does run here", () => {
    const r = show({
      DATABASE_URL: "postgres://app@managed/snapotter",
      EMBEDDED_REDIS_PORT: "16379",
    });
    expect(r.status).toBe(0);
    expect(r.stdout.split("\n")[2]).toBe("redis://127.0.0.1:16379");
  });

  it("does not validate settings the external service does not use", () => {
    // EMBEDDED_PG_PORT is meaningless with an external Postgres; refusing the
    // boot over it would make a working deployment unfixable.
    const r = show({ DATABASE_URL: "postgres://app@managed/snapotter", EMBEDDED_PG_PORT: "nope" });
    expect(r.status).toBe(0);
  });

  it("reads only the secrets the in-container service needs", () => {
    // A secured install means all three secret files exist, but a mixed boot
    // that does not use one must not fail when it is missing.
    mkdirSync(secrets());
    writeFileSync(join(secrets(), "redis"), "a".repeat(64));
    const redisOnly = show({ DATABASE_URL: "postgres://app@managed/snapotter" });
    expect(redisOnly.status).toBe(0);
    expect(redisOnly.stdout.split("\n")[2]).toBe(`redis://:${"a".repeat(64)}@127.0.0.1:6379`);
    expect(redisOnly.stdout.split("\n")[3]).toBe("a".repeat(64));

    rmSync(join(secrets(), "redis"));
    writeFileSync(join(secrets(), "pg-owner"), "b".repeat(64));
    writeFileSync(join(secrets(), "pg-app"), "c".repeat(64));
    const postgresOnly = show({ REDIS_URL: "redis://managed:6379" });
    expect(postgresOnly.status).toBe(0);
    expect(postgresOnly.stdout.split("\n")[0]).toBe(
      `postgres://snapotter_app:${"c".repeat(64)}@127.0.0.1:5432/snapotter`,
    );
    expect(postgresOnly.stdout.split("\n")[2]).toBe("redis://managed:6379");
  });
});

describe("embedded-lib.sh embedded_db_passwords_requested", () => {
  const accepted: Array<[string, string, Record<string, string>]> = [
    ["unset", "0", {}],
    ["empty", "0", { EMBEDDED_DB_PASSWORDS: "" }],
    ["0", "0", { EMBEDDED_DB_PASSWORDS: "0" }],
    ["1", "1", { EMBEDDED_DB_PASSWORDS: "1" }],
  ];

  it.each(accepted)("reads %s as %s", (_label, expected, env) => {
    const r = runLib("embedded_db_passwords_requested", env);
    expect(r.status).toBe(0);
    expect(r.stdout).toBe(expected);
  });

  it.each(["true", "yes", "on", "2", " 1", "1 "])("refuses %j and names the variable", (value) => {
    // Only 1 turns the passwords on, so any other value would quietly leave the
    // databases on trust auth.
    const r = runLib("embedded_db_passwords_requested", { EMBEDDED_DB_PASSWORDS: value });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("EMBEDDED_DB_PASSWORDS must be 1 or 0");
  });
});

describe("embedded-lib.sh per-install database secrets", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "db-secrets-"));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  const secrets = () => join(dir, "secrets");
  const mode = (path: string) => statSync(path).mode & 0o777;

  it("creates three 64-hex secrets, root-only, and keeps them on the next call", () => {
    expect(runLib(`ensure_embedded_db_secrets "${secrets()}"`).status).toBe(0);
    expect(mode(secrets())).toBe(0o700);
    const first: Record<string, string> = {};
    for (const name of ["pg-owner", "pg-app", "redis"]) {
      const file = join(secrets(), name);
      expect(mode(file)).toBe(0o600);
      first[name] = readFileSync(file, "utf8");
      expect(first[name]).toMatch(/^[0-9a-f]{64}$/);
    }
    expect(new Set(Object.values(first)).size).toBe(3);
    expect(runLib(`ensure_embedded_db_secrets "${secrets()}"`).status).toBe(0);
    for (const name of ["pg-owner", "pg-app", "redis"]) {
      expect(readFileSync(join(secrets(), name), "utf8")).toBe(first[name]);
    }
  });

  it("clears the setgid bit a new directory inherits under the image's /data", () => {
    // The image makes /data setgid, a directory created there inherits the bit,
    // and GNU chmod keeps it through `chmod 700`.
    chmodSync(dir, 0o2775);
    expect(runLib(`ensure_embedded_db_secrets "${secrets()}"`).status).toBe(0);
    expect(statSync(secrets()).mode & 0o7777).toBe(0o700);
  });

  it("puts the directory and secret modes back on every boot", () => {
    runLib(`ensure_embedded_db_secrets "${secrets()}"`);
    chmodSync(secrets(), 0o755);
    chmodSync(join(secrets(), "pg-owner"), 0o644);
    expect(runLib(`ensure_embedded_db_secrets "${secrets()}"`).status).toBe(0);
    expect(mode(secrets())).toBe(0o700);
    expect(mode(join(secrets(), "pg-owner"))).toBe(0o600);
  });

  it("keeps no secret when the random source fails", () => {
    const bin = join(dir, "bin");
    mkdirSync(bin);
    writeFileSync(join(bin, "od"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
    const r = runLib(`ensure_embedded_db_secrets "${secrets()}"`, {
      PATH: `${bin}:${process.env.PATH ?? ""}`,
    });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("could not write the embedded pg-owner password");
    expect(existsSync(join(secrets(), "pg-owner"))).toBe(false);
  });

  it("counts an install as secured once its secrets directory exists", () => {
    expect(runLib(`embedded_db_secured "${secrets()}"`).status).toBe(1);
    mkdirSync(secrets());
    // Empty, or later missing a file, it still counts: from here on every
    // consumer insists on valid secrets instead of falling back.
    expect(runLib(`embedded_db_secured "${secrets()}"`).status).toBe(0);
    runLib(`ensure_embedded_db_secrets "${secrets()}"`);
    rmSync(join(secrets(), "redis"));
    expect(runLib(`embedded_db_secured "${secrets()}"`).status).toBe(0);
  });

  it("reads a valid secret and refuses one that could break out of SQL or a URL", () => {
    runLib(`ensure_embedded_db_secrets "${secrets()}"`);
    const ok = runLib(`read_embedded_secret "${secrets()}" pg-app`);
    expect(ok.status).toBe(0);
    expect(ok.stdout).toMatch(/^[0-9a-f]{64}$/);
    for (const bad of ["x'; DROP ROLE snapotter; --", "abc", `${"a".repeat(64)}0`, ""]) {
      writeFileSync(join(secrets(), "pg-app"), bad);
      const r = runLib(`read_embedded_secret "${secrets()}" pg-app`);
      expect(r.status).toBe(1);
      expect(r.stderr).toContain("is not a valid embedded database password");
    }
  });

  it.each(["directory", "symbolic link"])("refuses a %s in place of a secret", (kind) => {
    // A directory there used to swallow the generated file, and the install then
    // fell back to the fixed passwords and an open Redis.
    mkdirSync(secrets());
    const taken = join(secrets(), "pg-app");
    if (kind === "directory") {
      mkdirSync(taken);
    } else {
      writeFileSync(join(dir, "elsewhere"), "a".repeat(64));
      symlinkSync(join(dir, "elsewhere"), taken);
    }
    for (const call of ["ensure_embedded_db_secrets", "export_embedded_db_env"]) {
      const r = runLib(`${call} "${secrets()}"`);
      expect(r.status, call).toBe(1);
      expect(r.stderr, call).toContain(`${taken} is not a valid embedded database password`);
    }
  });

  it("exports the per-install passwords once every secret exists", () => {
    runLib(`ensure_embedded_db_secrets "${secrets()}"`);
    const secret = (name: string) => readFileSync(join(secrets(), name), "utf8");
    const r = runLib(
      `export_embedded_db_env "${secrets()}" && printf "%s\\n" "$DATABASE_URL" "$DATABASE_MIGRATION_URL" "$REDIS_URL" "$REDISCLI_AUTH"`,
      { EMBEDDED_PG_PORT: "15432", EMBEDDED_REDIS_PORT: "16379" },
    );
    expect(r.status).toBe(0);
    expect(r.stdout.split("\n")).toEqual([
      `postgres://snapotter_app:${secret("pg-app")}@127.0.0.1:15432/snapotter`,
      `postgres://snapotter:${secret("pg-owner")}@127.0.0.1:15432/snapotter`,
      `redis://:${secret("redis")}@127.0.0.1:16379`,
      secret("redis"),
    ]);
  });

  it("stops on a tampered secret instead of falling back to the fixed passwords", () => {
    runLib(`ensure_embedded_db_secrets "${secrets()}"`);
    writeFileSync(join(secrets(), "pg-owner"), "not-hex");
    const r = runLib(`export_embedded_db_env "${secrets()}"`);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("pg-owner is not a valid embedded database password");
  });

  it("fails closed when a secret goes missing after boot", () => {
    // s6 restarts Redis on its own, long after the entrypoint ran. Falling back
    // to an empty config there would bring Redis up with no password.
    runLib(`ensure_embedded_db_secrets "${secrets()}"`);
    rmSync(join(secrets(), "redis"));
    const missing = `${join(secrets(), "redis")} is missing`;
    const conf = join(dir, "redis.conf");
    const redis = runLib(`write_embedded_redis_conf "${conf}" "${secrets()}"`);
    expect(redis.status).toBe(1);
    expect(redis.stderr).toContain(missing);
    expect(existsSync(conf)).toBe(false);
    const env = runLib(
      `export_embedded_db_env "${secrets()}"\nprintf '%s|%s' "$?" "\${REDIS_URL-unset}"`,
    );
    expect(env.stdout).toBe("1|unset");
    expect(env.stderr).toContain(missing);
  });

  it("keeps Redis locked when the whole directory goes missing after a secured boot", () => {
    // Only a secured boot leaves REDISCLI_AUTH set, and s6 hands it to every
    // later Redis restart, so it still marks the install once the directory is
    // gone. An unsecured boot clears an inherited one to keep that signal exact.
    const cleared = runLib(
      `export_embedded_db_env "${secrets()}"\nprintf '%s' "\${REDISCLI_AUTH-unset}"`,
      { REDISCLI_AUTH: "inherited" },
    );
    expect(cleared.stdout).toBe("unset");
    const conf = join(dir, "redis.conf");
    const r = runLib(`write_embedded_redis_conf "${conf}" "${secrets()}"`, {
      REDISCLI_AUTH: "a".repeat(64),
    });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain(`${join(secrets(), "redis")} is missing`);
    expect(existsSync(conf)).toBe(false);
  });

  it("leaves the caller's port variables as they were when it refuses", () => {
    // Every consumer falls back to 5432 or 6379 when a port is empty or unset, so
    // a caller that carried on after a refusal would quietly use the defaults.
    const stateAfter = (env: Record<string, string>) =>
      runLib(
        `export_embedded_db_env "${secrets()}"\nprintf '%s|%s|%s' "$?" "\${EMBEDDED_PG_PORT-unset}" "\${EMBEDDED_REDIS_PORT-unset}"`,
        env,
      ).stdout;
    expect(stateAfter({ EMBEDDED_PG_PORT: "abc" })).toBe("1|abc|unset");
    expect(stateAfter({ EMBEDDED_REDIS_PORT: "6379x" })).toBe("1|unset|6379x");
    expect(stateAfter({ EMBEDDED_PG_PORT: "6379" })).toBe("1|6379|unset");
    // Good ports and a bad secret: the ports still wait for the secrets to pass.
    runLib(`ensure_embedded_db_secrets "${secrets()}"`);
    writeFileSync(join(secrets(), "pg-owner"), "not-hex");
    expect(stateAfter({ EMBEDDED_REDIS_PORT: "16379" })).toBe("1|unset|16379");
  });

  it("writes a pg_hba.conf that allows only the app roles over TCP", () => {
    expect(runLib(`write_embedded_pg_hba "${dir}"`).status).toBe(0);
    expect(readFileSync(join(dir, "pg_hba.conf"), "utf8")).toBe(
      [
        "# Managed by SnapOtter (EMBEDDED_DB_PASSWORDS). Rewritten on every boot.",
        "local all all trust",
        "host snapotter snapotter,snapotter_app 127.0.0.1/32 scram-sha-256",
        "",
      ].join("\n"),
    );
  });

  it("puts requirepass in the Redis config only on a secured install", () => {
    const conf = join(dir, "redis.conf");
    expect(runLib(`write_embedded_redis_conf "${conf}" "${secrets()}"`).status).toBe(0);
    expect(readFileSync(conf, "utf8")).toBe("");
    runLib(`ensure_embedded_db_secrets "${secrets()}"`);
    expect(runLib(`write_embedded_redis_conf "${conf}" "${secrets()}"`).status).toBe(0);
    const password = readFileSync(join(secrets(), "redis"), "utf8");
    expect(readFileSync(conf, "utf8")).toBe(`requirepass ${password}\n`);
    expect(mode(conf)).toBe(0o600);
  });

  it("refuses an empty secrets directory rather than looking for secrets at /", () => {
    for (const call of [
      'export_embedded_db_env ""',
      `write_embedded_redis_conf "${join(dir, "redis.conf")}" ""`,
    ]) {
      const r = runLib(call);
      expect(r.status, call).toBe(1);
      expect(r.stderr, call).toContain("needs the secrets directory");
    }
  });
});

describe("embedded-lib.sh exec_with_server_env", () => {
  // Everything here is either an app secret, a credential-carrying URL, or a
  // tuning value the shell reads before the exec. None may reach the server.
  const nonServerEnv = {
    DATABASE_URL: "postgres://snapotter_app:a@127.0.0.1:5432/snapotter",
    DATABASE_MIGRATION_URL: "postgres://snapotter:b@127.0.0.1:5432/snapotter",
    REDIS_URL: "redis://:c@127.0.0.1:6379",
    REDISCLI_AUTH: "c",
    COOKIE_SECRET: "canary-cookie-secret",
    S3_SECRET_ACCESS_KEY: "canary-s3-secret",
    OIDC_CLIENT_SECRET: "canary-oidc-secret",
    DATA_ENCRYPTION_KEY: "canary-data-encryption-key",
    EMBEDDED_REDIS_PORT: "16379",
    REDIS_MAXMEMORY: "256mb",
  };

  it("starts the command with only PATH when LANG and TZ are unset", () => {
    const r = runLib("exec_with_server_env env", nonServerEnv);
    expect(r.status).toBe(0);
    expect(
      r.stdout
        .split("\n")
        .map((line) => line.split("=")[0])
        .sort(),
    ).toEqual(["PATH"]);
    expect(r.stdout).not.toMatch(/canary|COOKIE_SECRET|DATA_ENCRYPTION_KEY|REDISCLI_AUTH/);
  });

  it("keeps LANG and TZ when the container sets them", () => {
    const r = runLib("exec_with_server_env env", {
      ...nonServerEnv,
      LANG: "C.UTF-8",
      TZ: "UTC",
    });
    expect(r.status).toBe(0);
    const lines = r.stdout.split("\n");
    expect(lines).toContain("LANG=C.UTF-8");
    expect(lines).toContain("TZ=UTC");
    expect(
      lines
        .filter((line) => /^[A-Z_]+=/.test(line))
        .map((line) => line.split("=")[0])
        .sort(),
    ).toEqual(["LANG", "PATH", "TZ"]);
  });
});

// Probe stubs live in a temp dir prepended to PATH: the readiness helpers call
// redis-cli / pg_isready by name, and neither exists on a dev machine. The
// `sleep` stub records each call and then really sleeps, because the wait loop's
// deadline is wall clock; a no-op stub would turn a bounded wait into a spin and
// would hide the removal of the pacing sleep entirely.
function probeBin() {
  const dir = mkdtempSync(join(tmpdir(), "probe-bin-"));
  writeFileSync(
    join(dir, "sleep"),
    `#!/bin/sh\necho . >> "${dir}/sleep.calls"\nexec /bin/sleep "$@"\n`,
    {
      mode: 0o755,
    },
  );
  return {
    dir,
    write: (name: string, body: string) =>
      writeFileSync(join(dir, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 }),
    sleepCalls: () => {
      try {
        return readFileSync(join(dir, "sleep.calls"), "utf8").trim().split("\n").length;
      } catch {
        return 0;
      }
    },
    run: (snippet: string, env: Record<string, string> = {}) =>
      runLib(snippet, { PATH: `${dir}:${process.env.PATH ?? ""}`, ...env }),
  };
}

describe("embedded-lib.sh wait_for_service", () => {
  let bin: ReturnType<typeof probeBin>;
  beforeEach(() => {
    bin = probeBin();
  });
  afterEach(() => {
    rmSync(bin.dir, { recursive: true, force: true });
  });

  it("returns as soon as the probe answers, and says nothing on the way", () => {
    const r = bin.run("wait_for_service Redis 5 PONG echo PONG");
    expect(r.status).toBe(0);
    expect(r.stderr).toBe("");
  });

  it("gives up instead of looping forever when the service never answers", () => {
    const r = bin.run("wait_for_service Redis 1 PONG false");
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("FATAL");
    expect(r.stderr).toContain("Redis");
  });

  // The probe writes to its own stderr, which this shell inherits, so asserting
  // on stderr alone would pass even if the loop never captured the output. Pin
  // the text to the block the FATAL line introduces instead.
  it("carries the probe's own error into the failure report", () => {
    bin.write("redis-cli", 'echo "Could not connect to Redis: Connection refused" >&2; exit 1');
    const r = bin.run("wait_for_service Redis 1 PONG redis-cli");
    expect(r.status).toBe(1);
    expect(r.stderr).toContain(
      "Last probe output:\n  Could not connect to Redis: Connection refused",
    );
  });

  it("keeps backslashes in the probe output intact", () => {
    // dash's echo eats escapes, so a `\c` in a database error would truncate the
    // one line worth reading.
    bin.write("pg_isready", 'printf "%s\\n" "FATAL: auth failed\\context: startup"; exit 2');
    const r = bin.run('wait_for_service PostgreSQL 1 "" pg_isready');
    expect(r.stderr).toContain("Last probe output:\n  FATAL: auth failed\\context: startup");
  });

  it("keeps waiting when the probe exits 0 but answers something other than the expected reply", () => {
    const r = bin.run("wait_for_service Redis 1 PONG echo LOADING");
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("LOADING");
  });

  it("treats an empty expectation as exit-status-only, whatever the probe prints", () => {
    const r = bin.run('wait_for_service PostgreSQL 5 "" echo anything-at-all');
    expect(r.status).toBe(0);
  });

  it("says so plainly when the probe fails without printing anything", () => {
    const r = bin.run("wait_for_service Redis 1 PONG false");
    expect(r.stderr).toContain("the probe printed nothing");
  });

  it("paces its attempts instead of spinning the CPU", () => {
    bin.run("wait_for_service Redis 2 PONG false");
    expect(bin.sleepCalls()).toBeGreaterThan(0);
  });

  it.each(["abc", "180s", "5m", "1.5", "0", "-5", "9999999999999999999999", ""])(
    "refuses the unusable timeout %j rather than looping forever on it",
    (timeout) => {
      // `[ 1 -ge abc ]` errors instead of comparing, and `if` reads that as "not
      // expired", which is #962 all over again through the knob that was added
      // to make the bound safe.
      const r = bin.run(`wait_for_service Redis '${timeout}' PONG false`);
      expect(r.status).toBe(1);
      expect(r.stderr).toContain("whole seconds");
      expect(r.stderr).toContain(timeout);
    },
  );

  it("refuses to report ready when handed no probe to run", () => {
    const r = bin.run('wait_for_service PostgreSQL 5 ""');
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("no probe");
  });
});

describe("embedded-lib.sh readiness gates", () => {
  let bin: ReturnType<typeof probeBin>;
  beforeEach(() => {
    bin = probeBin();
  });
  afterEach(() => {
    rmSync(bin.dir, { recursive: true, force: true });
  });

  it("clears the Redis gate once redis-cli answers PONG", () => {
    bin.write("redis-cli", "echo PONG");
    expect(bin.run("redis_ready").status).toBe(0);
  });

  it("holds the Redis gate while Redis is still loading its dataset", () => {
    // redis-cli exits 0 for a -LOADING reply, so exit status alone would let the
    // app start against a Redis that cannot serve yet.
    bin.write("redis-cli", 'echo "LOADING Redis is loading the dataset in memory"');
    const r = bin.run("redis_ready", { EMBEDDED_REDIS_TIMEOUT_S: "1" });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("LOADING");
  });

  it("fails the Redis gate with the reason and the way out", () => {
    bin.write("redis-cli", 'echo "Could not connect to Redis at 127.0.0.1:6379" >&2; exit 1');
    const r = bin.run("redis_ready", { EMBEDDED_REDIS_TIMEOUT_S: "1" });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain(
      "Last probe output:\n  Could not connect to Redis at 127.0.0.1:6379",
    );
    expect(r.stderr).toContain("EMBEDDED_REDIS_TIMEOUT_S");
  });

  it("clears the Postgres gate once pg_isready succeeds", () => {
    bin.write("pg_isready", "exit 0");
    expect(bin.run("postgres_ready").status).toBe(0);
  });

  it("fails the Postgres gate with the reason and the way out", () => {
    bin.write("pg_isready", 'echo "127.0.0.1:5432 - no response"; exit 2');
    const r = bin.run("postgres_ready", { EMBEDDED_POSTGRES_TIMEOUT_S: "1" });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("Last probe output:\n  127.0.0.1:5432 - no response");
    expect(r.stderr).toContain("EMBEDDED_POSTGRES_TIMEOUT_S");
  });

  it.each([
    ["redis_ready", "redis-cli", "-t 2 -h 127.0.0.1 -p 6379 ping"],
    ["postgres_ready", "pg_isready", "-t 2 -h 127.0.0.1 -p 5432 -U snapotter -d snapotter"],
  ])("%s probes the real endpoint with a per-attempt timeout", (gate, probe, argv) => {
    // -t matters on its own: redis-cli defaults to no timeout, so one wedged
    // call would sit inside the window and the deadline would never be reached.
    const args = join(bin.dir, "argv");
    bin.write(probe, `printf '%s' "$*" > "${args}"; echo PONG`);
    expect(bin.run(gate).status).toBe(0);
    expect(readFileSync(args, "utf8")).toBe(argv);
  });

  it.each([
    [
      "redis_ready",
      "redis-cli",
      { EMBEDDED_REDIS_PORT: "16379" },
      "-t 2 -h 127.0.0.1 -p 16379 ping",
    ],
    [
      "postgres_ready",
      "pg_isready",
      { EMBEDDED_PG_PORT: "15432" },
      "-t 2 -h 127.0.0.1 -p 15432 -U snapotter -d snapotter",
    ],
  ])("%s probes the configured port", (gate, probe, portEnv, argv) => {
    const args = join(bin.dir, "argv");
    bin.write(probe, `printf '%s' "$*" > "${args}"; echo PONG`);
    expect(bin.run(gate, portEnv).status).toBe(0);
    expect(readFileSync(args, "utf8")).toBe(argv);
  });
});

describe("embedded-lib.sh mark_snapotter_ready", () => {
  let bin: ReturnType<typeof probeBin>;
  beforeEach(() => {
    bin = probeBin();
  });
  afterEach(() => {
    rmSync(bin.dir, { recursive: true, force: true });
  });

  it("writes the readiness marker as soon as the local health endpoint responds", () => {
    const marker = join(bin.dir, "snapotter-ready");
    const args = join(bin.dir, "curl.argv");
    bin.write("curl", `printf '%s' "$*" > "${args}"; printf '{"status":"healthy"}'`);

    const r = bin.run(`mark_snapotter_ready "${process.pid}"`, {
      SNAPOTTER_READY_FILE: marker,
    });

    expect(r.status).toBe(0);
    expect(existsSync(marker)).toBe(true);
    expect(readFileSync(args, "utf8")).toBe(
      "--noproxy * -sf --max-time 2 http://127.0.0.1:1349/api/v1/health",
    );
  });

  it("honors a custom PORT and keeps polling while the API is still booting", () => {
    const marker = join(bin.dir, "snapotter-ready");
    const calls = join(bin.dir, "curl.calls");
    const args = join(bin.dir, "curl.argv");
    bin.write(
      "curl",
      `printf '%s' "$*" > "${args}"\nif [ -f "${calls}" ]; then printf '{"status":"healthy"}'; exit 0; fi\n: > "${calls}"\nexit 7`,
    );

    const r = bin.run(`mark_snapotter_ready "${process.pid}"`, {
      PORT: "4321",
      SNAPOTTER_READY_FILE: marker,
    });

    expect(r.status).toBe(0);
    expect(existsSync(marker)).toBe(true);
    expect(bin.sleepCalls()).toBe(1);
    expect(readFileSync(args, "utf8")).toBe(
      "--noproxy * -sf --max-time 2 http://127.0.0.1:4321/api/v1/health",
    );
  });

  it("keeps waiting when the endpoint responds 200 without a healthy status payload", () => {
    const marker = join(bin.dir, "snapotter-ready");
    const calls = join(bin.dir, "curl.calls");
    bin.write(
      "curl",
      `if [ -f "${calls}" ]; then printf '{"status":"healthy"}'; exit 0; fi\n: > "${calls}"\nprintf '{"status":"starting"}'`,
    );

    const r = bin.run(`mark_snapotter_ready "${process.pid}"`, {
      SNAPOTTER_READY_FILE: marker,
    });

    expect(r.status).toBe(0);
    expect(existsSync(marker)).toBe(true);
    expect(bin.sleepCalls()).toBe(1);
  });

  it("exits without creating the marker when the API process dies before becoming healthy", () => {
    const marker = join(bin.dir, "snapotter-ready");
    const pidFile = join(bin.dir, "api.pid");
    bin.write("curl", `kill "$(cat "${pidFile}")" 2>/dev/null || true; exit 7`);

    const r = bin.run(
      `/bin/sleep 30 &\npid=$!\nprintf '%s' "$pid" > "${pidFile}"\nmark_snapotter_ready "$pid"`,
      {
        SNAPOTTER_READY_FILE: marker,
      },
    );

    expect(r.status).toBe(1);
    expect(existsSync(marker)).toBe(false);
    expect(bin.sleepCalls()).toBe(1);
  });

  it("warns and returns non-zero when the readiness marker path cannot be written", () => {
    const marker = join(bin.dir, "missing-dir", "snapotter-ready");
    bin.write("curl", `printf '{"status":"healthy"}'`);

    const r = bin.run(`mark_snapotter_ready "${process.pid}"`, {
      SNAPOTTER_READY_FILE: marker,
    });

    expect(r.status).toBe(1);
    expect(existsSync(marker)).toBe(false);
    expect(r.stderr).toContain("WARNING: mark_snapotter_ready could not write");
  });

  it("returns immediately without probing when the marker already exists", () => {
    const marker = join(bin.dir, "snapotter-ready");
    const called = join(bin.dir, "curl.called");
    writeFileSync(marker, "");
    bin.write("curl", `: > "${called}"; printf '{"status":"healthy"}'`);

    const r = bin.run(`mark_snapotter_ready "${process.pid}"`, {
      SNAPOTTER_READY_FILE: marker,
    });

    expect(r.status).toBe(0);
    expect(existsSync(called)).toBe(false);
  });

  it("refuses to poll when given an empty PID", () => {
    const marker = join(bin.dir, "snapotter-ready");
    bin.write("curl", `printf '{"status":"healthy"}'`);

    const r = bin.run('mark_snapotter_ready ""', {
      SNAPOTTER_READY_FILE: marker,
    });

    expect(r.status).toBe(1);
    expect(existsSync(marker)).toBe(false);
  });
});

describe("embedded-lib.sh snapotter_finish", () => {
  let bin: ReturnType<typeof probeBin>;
  beforeEach(() => {
    bin = probeBin();
  });
  afterEach(() => {
    rmSync(bin.dir, { recursive: true, force: true });
  });

  it("halts the container with the API exit code when the first start fails before becoming ready (#2267)", () => {
    const marker = join(bin.dir, "snapotter-ready");
    const exitfile = join(bin.dir, "exitcode");
    const halted = join(bin.dir, "halted");
    const haltBin = join(bin.dir, "halt");
    bin.write("halt", `: > "${halted}"`);

    const r = bin.run("snapotter_finish 1 0", {
      SNAPOTTER_READY_FILE: marker,
      S6_EXITCODE_FILE: exitfile,
      S6_HALT_BIN: haltBin,
    });

    // 125 tells s6-supervise not to respawn the service while s6-linux-init
    // tears the supervision tree down.
    expect(r.status).toBe(125);
    expect(readFileSync(exitfile, "utf8")).toBe("1\n");
    expect(existsSync(halted)).toBe(true);
  });

  it("propagates other non-zero startup exit codes (1..255) to the container exitcode file", () => {
    const marker = join(bin.dir, "snapotter-ready");
    const exitfile = join(bin.dir, "exitcode");
    const halted = join(bin.dir, "halted");
    const haltBin = join(bin.dir, "halt");
    bin.write("halt", `: > "${halted}"`);

    const r = bin.run("snapotter_finish 9 0", {
      SNAPOTTER_READY_FILE: marker,
      S6_EXITCODE_FILE: exitfile,
      S6_HALT_BIN: haltBin,
    });

    expect(r.status).toBe(125);
    expect(readFileSync(exitfile, "utf8")).toBe("9\n");
    expect(existsSync(halted)).toBe(true);
  });

  it("logs a fatal diagnostic and avoids permanently downing the service when halt fails", () => {
    const marker = join(bin.dir, "snapotter-ready");
    const exitfile = join(bin.dir, "exitcode");
    const haltBin = join(bin.dir, "halt");
    bin.write("halt", "exit 1");

    const r = bin.run("snapotter_finish 1 0", {
      SNAPOTTER_READY_FILE: marker,
      S6_EXITCODE_FILE: exitfile,
      S6_HALT_BIN: haltBin,
    });

    expect(r.status).toBe(1);
    expect(r.stderr).toContain("FATAL: snapotter_finish failed to halt container");
  });

  it("logs a fatal diagnostic when the container exitcode file cannot be written", () => {
    const marker = join(bin.dir, "snapotter-ready");
    const exitfile = join(bin.dir, "missing-dir", "exitcode");
    const halted = join(bin.dir, "halted");
    const haltBin = join(bin.dir, "halt");
    bin.write("halt", `: > "${halted}"`);

    const r = bin.run("snapotter_finish 1 0", {
      SNAPOTTER_READY_FILE: marker,
      S6_EXITCODE_FILE: exitfile,
      S6_HALT_BIN: haltBin,
    });

    expect(r.status).toBe(125);
    expect(r.stderr).toContain("FATAL: snapotter_finish could not write exit code 1");
    expect(existsSync(halted)).toBe(true);
  });

  it("leaves crashes after a successful boot to normal s6 restart supervision", () => {
    const marker = join(bin.dir, "snapotter-ready");
    const exitfile = join(bin.dir, "exitcode");
    const halted = join(bin.dir, "halted");
    const haltBin = join(bin.dir, "halt");
    writeFileSync(marker, "");
    bin.write("halt", `: > "${halted}"`);

    const r = bin.run("snapotter_finish 1 0", {
      SNAPOTTER_READY_FILE: marker,
      S6_EXITCODE_FILE: exitfile,
      S6_HALT_BIN: haltBin,
    });

    expect(r.status).toBe(0);
    expect(existsSync(exitfile)).toBe(false);
    expect(existsSync(halted)).toBe(false);
  });

  it.each([
    ["a clean exit (0)", "0 0"],
    ["a signal termination (256)", "256 15"],
    ["a non-numeric exit code", "invalid 0"],
  ])("does not halt on %s even before the readiness marker exists", (_label, args) => {
    const marker = join(bin.dir, "snapotter-ready");
    const exitfile = join(bin.dir, "exitcode");
    const halted = join(bin.dir, "halted");
    const haltBin = join(bin.dir, "halt");
    bin.write("halt", `: > "${halted}"`);

    const r = bin.run(`snapotter_finish ${args}`, {
      SNAPOTTER_READY_FILE: marker,
      S6_EXITCODE_FILE: exitfile,
      S6_HALT_BIN: haltBin,
    });

    expect(r.status).toBe(0);
    expect(existsSync(exitfile)).toBe(false);
    expect(existsSync(halted)).toBe(false);
  });
});

describe("embedded-lib.sh embedded_setup_db_env", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "embedded-setup-"));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  const show =
    'EMBEDDED_DB_SECRETS_DIR="$S"; embedded_setup_db_env || exit $?; ' +
    // biome-ignore lint/suspicious/noTemplateCurlyInString: shell parameter expansion
    'printf "%s\\n" "$EMBEDDED_MODE" "$DATABASE_URL" "$DATABASE_MIGRATION_URL" "$REDIS_URL" "${SQLITE_MIGRATE_PATH:-none}"';

  it("exports the fixed embedded URLs on an install without passwords", () => {
    const r = runLib(show, { S: join(dir, "secrets"), DATA_DIR: dir });
    expect(r.status).toBe(0);
    expect(r.stdout.split("\n")).toEqual([
      "1",
      "postgres://snapotter_app:snapotter_app@127.0.0.1:5432/snapotter",
      "postgres://snapotter:snapotter@127.0.0.1:5432/snapotter",
      "redis://127.0.0.1:6379",
      "none",
    ]);
    expect(existsSync(join(dir, "secrets"))).toBe(false);
  });

  it("creates per-install passwords when asked and uses them in every URL", () => {
    const r = runLib(show, {
      S: join(dir, "secrets"),
      DATA_DIR: dir,
      EMBEDDED_DB_PASSWORDS: "1",
      EMBEDDED_PG_PORT: "15432",
      EMBEDDED_REDIS_PORT: "16379",
    });
    expect(r.status).toBe(0);
    const [mode, app, owner, redis] = r.stdout.split("\n");
    expect(mode).toBe("1");
    const appPw = readFileSync(join(dir, "secrets", "pg-app"), "utf8").trim();
    const ownerPw = readFileSync(join(dir, "secrets", "pg-owner"), "utf8").trim();
    const redisPw = readFileSync(join(dir, "secrets", "redis"), "utf8").trim();
    expect(appPw).toMatch(/^[0-9a-f]{64}$/);
    expect(app).toBe(`postgres://snapotter_app:${appPw}@127.0.0.1:15432/snapotter`);
    expect(owner).toBe(`postgres://snapotter:${ownerPw}@127.0.0.1:15432/snapotter`);
    expect(redis).toBe(`redis://:${redisPw}@127.0.0.1:16379`);
  });

  it("keeps using the secrets of a secured install when the variable is later unset", () => {
    const first = runLib(show, {
      S: join(dir, "secrets"),
      DATA_DIR: dir,
      EMBEDDED_DB_PASSWORDS: "1",
    });
    expect(first.status).toBe(0);
    const again = runLib(show, { S: join(dir, "secrets"), DATA_DIR: dir });
    expect(again.status).toBe(0);
    expect(again.stdout.split("\n")[1]).toBe(first.stdout.split("\n")[1]);
  });

  it("refuses a malformed EMBEDDED_DB_PASSWORDS and exports nothing", () => {
    const r = runLib(show, {
      S: join(dir, "secrets"),
      DATA_DIR: dir,
      EMBEDDED_DB_PASSWORDS: "true",
    });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("EMBEDDED_DB_PASSWORDS must be 1 or 0");
    expect(r.stdout).toBe("");
  });

  it("points SQLITE_MIGRATE_PATH at a 1.x database in the data dir", () => {
    writeFileSync(join(dir, "snapotter.db"), "");
    const r = runLib(show, { S: join(dir, "secrets"), DATA_DIR: dir });
    expect(r.stdout.split("\n")[4]).toBe(join(dir, "snapotter.db"));
  });
});

describe("entrypoint.sh uses the shared boot steps", () => {
  const entrypoint = readFileSync(resolve(here, "../../../docker/entrypoint.sh"), "utf8");
  const bootstrap = readFileSync(
    resolve(here, "../../../docker/embedded/postgres-bootstrap.sh"),
    "utf8",
  );

  it("calls embedded_setup_db_env and bootstrap_ai_venv instead of inlining them", () => {
    expect(entrypoint).toMatch(/^\s+embedded_setup_db_env \|\| exit 1$/mu);
    expect(entrypoint).toMatch(
      /^bootstrap_ai_venv \/opt\/venv \/data\/ai \/usr\/local\/bin\/reseed-ai-venv\.sh \|\| exit 1$/mu,
    );
    expect(entrypoint).not.toContain("NEED_BOOTSTRAP");
    expect(entrypoint).not.toContain("ensure_embedded_db_secrets");
  });

  it("detaches the external database before s6 compiles its tree", () => {
    expect(entrypoint).toMatch(
      /^\s+embedded_prune_s6_services \/etc\/s6-overlay\/s6-rc\.d \|\| exit 1$/mu,
    );
    expect(entrypoint).toMatch(
      /^\s+embedded_service_state_write .*EMBEDDED_SERVICE_STATE_FILE.*$/mu,
    );
  });

  it("names the services from the operator's URLs, before they are rewritten", () => {
    // embedded_setup_db_env turns the unset URL into a loopback one, after which
    // both look embedded. The banner and the state file have to use the list
    // captured first, or a mixed-mode boot reports and records both.
    const capture = entrypoint.indexOf('EMBEDDED_SERVICES="$(embedded_services_from_urls)"');
    const setup = entrypoint.indexOf("embedded_setup_db_env || exit 1");
    expect(capture).toBeGreaterThanOrEqual(0);
    expect(setup).toBeGreaterThan(capture);
    expect(entrypoint).toContain('"$EMBEDDED_SERVICE_STATE_FILE" "$EMBEDDED_SERVICES"');
    expect(entrypoint).toContain('embedded_service_names "$EMBEDDED_SERVICES"');
  });

  it("waits for an external Postgres in either run mode, and only then", () => {
    // An in-container Postgres is gated by its s6 readiness oneshot; an external
    // one has no such gate, whether or not the Redis runs here. An AI worker
    // has no database at all, even when a shared .env sets DATABASE_URL (#6352).
    expect(entrypoint).toMatch(
      /^if \[ "\$RUN_MODE" != "ai-worker" \] && \[ "\$\{EMBEDDED_POSTGRES:-0\}" != "1" \] && \[ -n "\$\{DATABASE_URL:-\}" \]; then$/mu,
    );
  });

  it("boots an AI worker without the embedded databases (#6352)", () => {
    expect(entrypoint).toContain('RUN_MODE="$(decide_run_mode "$@")" || exit $?');
    expect(entrypoint).toMatch(/^resolve_file_env AI_REMOTE_TOKEN$/mu);
    // The token check runs before the venv bootstrap and the bundle preload, so
    // a missing secret fails in seconds instead of after a multi-GB download.
    const tokenCheck = entrypoint.indexOf('ai_worker_check_token "$@" || exit 1');
    const venv = entrypoint.indexOf("bootstrap_ai_venv /opt/venv");
    const preload = entrypoint.indexOf('run_ai_worker_preload "$@" || exit $?');
    const exec = entrypoint.indexOf('exec tini -- gosu snapotter "$@"');
    expect(tokenCheck).toBeGreaterThanOrEqual(0);
    expect(venv).toBeGreaterThan(tokenCheck);
    expect(preload).toBeGreaterThan(venv);
    expect(exec).toBeGreaterThan(preload);
  });

  it("records the worker's bound port and prints it in the banner (#6436)", () => {
    // biome-ignore lint/suspicious/noTemplateCurlyInString: shell parameter expansion
    const swap = entrypoint.indexOf('--port "${AI_REMOTE_PORT:-$AI_WORKER_DEFAULT_PORT}"');
    const record = entrypoint.indexOf(
      'ai_worker_state_write "$AI_WORKER_STATE_FILE" "$(ai_worker_bind_port "$@")"',
    );
    expect(swap).toBeGreaterThanOrEqual(0);
    // Parsed after the default command is swapped in, so its --port flag counts.
    expect(record).toBeGreaterThan(swap);
    expect(entrypoint).toContain('"$(ai_worker_bind_host "$@")" "$(ai_worker_bind_port "$@")"');
  });

  it("creates /data/redis only when Redis actually runs here", () => {
    expect(entrypoint).toMatch(/\[ "\$\{EMBEDDED_REDIS:-0\}" = "1" \] && mkdir -p \/data\/redis/u);
  });

  it("checks the Postgres data directory filesystem before the first initdb", () => {
    const checkIndex = bootstrap.indexOf('check_pgdata_filesystem "$PGDATA"');
    const initIndex = bootstrap.indexOf("first-boot initdb");
    expect(checkIndex).toBeGreaterThanOrEqual(0);
    expect(initIndex).toBeGreaterThan(checkIndex);
  });
});
