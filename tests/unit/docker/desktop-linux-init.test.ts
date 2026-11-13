import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const INIT = resolve(
  here,
  "../../../docker/desktop/overlay/linux-amd64/usr/local/bin/desktop-linux-init.sh",
);
const source = readFileSync(INIT, "utf8");

// Sources the real launcher with DESKTOP_LINUX_INIT_FUNCTIONS_ONLY=1, which
// returns after the function definitions, then runs `snippet`.
function runFns(snippet: string, env: Record<string, string> = {}) {
  const res = spawnSync("/bin/sh", ["-c", `. "${INIT}"\n${snippet}`], {
    encoding: "utf-8",
    env: { PATH: process.env.PATH ?? "", DESKTOP_LINUX_INIT_FUNCTIONS_ONLY: "1", ...env },
    timeout: 15_000,
  });
  return { status: res.status ?? 1, stdout: (res.stdout ?? "").trim(), stderr: res.stderr ?? "" };
}

describe("desktop-linux-init.sh", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "linux-init-"));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("is executable and parses as POSIX sh", () => {
    expect(statSync(INIT).mode & 0o111).not.toBe(0);
    expect(spawnSync("/bin/sh", ["-n", INIT]).status).toBe(0);
  });

  it("removes a postmaster.pid left by an earlier run", () => {
    mkdirSync(join(dir, "postgres"));
    writeFileSync(join(dir, "postgres", "postmaster.pid"), "61\n");
    const r = runFns(
      `clear_stale_postmaster_pid "${join(dir, "postgres")}"; ls "${join(dir, "postgres")}"`,
    );
    expect(r.status).toBe(0);
    expect(r.stdout).toBe("");
    expect(r.stderr).toContain("removing a postmaster.pid left by an earlier run");
  });

  it("leaves a data directory without one alone", () => {
    mkdirSync(join(dir, "postgres"));
    const r = runFns(`clear_stale_postmaster_pid "${join(dir, "postgres")}"`);
    expect(r.status).toBe(0);
    expect(r.stderr).toBe("");
  });

  it("puts bound host GPU libraries and tools first", () => {
    mkdirSync(join(dir, "lib"));
    mkdirSync(join(dir, "bin"));
    const r = runFns(`export_host_gpu_env "${dir}"; printf '%s\\n' "$LD_LIBRARY_PATH" "$PATH"`, {
      LD_LIBRARY_PATH: "/usr/local/lib",
    });
    const [ld, path] = r.stdout.split("\n");
    expect(ld).toBe(`${join(dir, "lib")}:/usr/local/lib`);
    expect(path.startsWith(`${join(dir, "bin")}:`)).toBe(true);
  });

  it("changes nothing when no GPU was bound", () => {
    const r = runFns(
      `export_host_gpu_env "${join(dir, "absent")}"; printf '%s\\n' "\${LD_LIBRARY_PATH:-unset}"`,
    );
    expect(r.stdout).toBe("unset");
  });

  // A6's findings, pinned so a later edit can't quietly undo them.
  it("holds the data lock before it touches postmaster.pid", () => {
    const lock = source.indexOf("flock -n 9");
    const clear = source.indexOf('clear_stale_postmaster_pid "$DD/postgres"');
    expect(lock).toBeGreaterThan(0);
    expect(clear).toBeGreaterThan(lock);
  });

  it("brings the graph up in the background so SIGTERM isn't held off", () => {
    expect(source).toMatch(/s6-rc -l "\$LIVE" -v2 -u change user &\n\s*UP_PID=\$!/u);
    expect(source).toContain('wait "$UP_PID"');
  });

  it("uses the shared boot steps and Plan 2's shim directory", () => {
    expect(source).toContain("embedded_setup_db_env || exit 1");
    expect(source).toContain(
      "bootstrap_ai_venv /opt/venv /data/ai /usr/local/bin/reseed-ai-venv.sh || exit 1",
    );
    expect(source).toContain("SHIM=/opt/snapotter-desktop/shim");
    expect(source).toContain("printf '%s\\n' \"$$\" >/run/snapotter-launcher.pid");
  });

  it("never sets PUID or PGID (A3)", () => {
    expect(source).not.toMatch(/\bPUID=|\bPGID=/u);
  });
});
