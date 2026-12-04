import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Exercises the REAL docker/entrypoint-lib.sh functions (sourced, not mirrored)
// so the test cannot drift from what ships in the image. Mirrors the approach
// in docker-file-secrets.test.ts.
const here = dirname(fileURLToPath(import.meta.url));
const LIB = resolve(here, "../../../docker/entrypoint-lib.sh");

// A read-only directory does not block writes for root (DAC_OVERRIDE), so the
// "not writable" assertions only hold for an unprivileged user.
const isRoot = typeof process.getuid === "function" && process.getuid() === 0;

let root: string;
let writable: string;
let readonly: string;

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "entrypoint-perms-"));
  writable = join(root, "writable");
  mkdirSync(writable, { recursive: true });
  readonly = join(root, "readonly");
  mkdirSync(readonly, { recursive: true });
  chmodSync(readonly, 0o555);
});

afterAll(() => {
  try {
    chmodSync(readonly, 0o755);
  } catch {
    /* may not exist */
  }
  rmSync(root, { recursive: true, force: true });
});

// Sources the lib, runs `snippet`, and returns its exit code + captured output
// without throwing on non-zero exit.
function runLib(
  snippet: string,
  env: Record<string, string> = {},
): { status: number; stdout: string; stderr: string } {
  const res = spawnSync("/bin/sh", ["-c", `. "${LIB}"\n${snippet}`], {
    encoding: "utf-8",
    env: { ...process.env, ...env },
  });
  return { status: res.status ?? 1, stdout: res.stdout ?? "", stderr: res.stderr ?? "" };
}

describe("entrypoint-lib.sh dir_writable", () => {
  it("succeeds for a writable directory", () => {
    expect(runLib(`dir_writable '${writable}'`).status).toBe(0);
  });

  it("creates and succeeds for a missing directory under a writable parent", () => {
    const fresh = join(root, "fresh", "nested");
    expect(runLib(`dir_writable '${fresh}'`).status).toBe(0);
  });

  it.skipIf(isRoot)("fails for a read-only directory", () => {
    expect(runLib(`dir_writable '${readonly}'`).status).not.toBe(0);
  });
});

describe("entrypoint-lib.sh ensure_writable", () => {
  it("succeeds when all directories are writable", () => {
    expect(runLib(`ensure_writable '${writable}'`).status).toBe(0);
  });

  it.skipIf(isRoot)("fails with actionable guidance for a read-only directory", () => {
    const { status, stderr } = runLib(`ensure_writable '${readonly}'`);
    expect(status).not.toBe(0);
    expect(stderr).toContain(readonly);
    expect(stderr.toLowerCase()).toContain("not writable");
    expect(stderr).toContain("chown");
  });
});

describe("entrypoint-lib.sh print_security_warnings", () => {
  const ADMIN_WARNING =
    'DEFAULT_PASSWORD is "admin": the first admin account is seeded with it. Change it after first login.';

  it("names the env var instead of claiming the account still uses the default", () => {
    const { status, stderr } = runLib("print_security_warnings", { DEFAULT_PASSWORD: "admin" });
    expect(status).toBe(0);
    expect(stderr).toContain(ADMIN_WARNING);
    // The entrypoint never reads the account, so it cannot know the password
    // was changed. The old sentence claimed it did.
    expect(stderr).not.toContain('Default admin password is still "admin"');
  });

  it("does not warn about the admin password for any other DEFAULT_PASSWORD", () => {
    const { status, stderr } = runLib("print_security_warnings", { DEFAULT_PASSWORD: "s3cret" });
    expect(status).toBe(0);
    expect(stderr).not.toContain(ADMIN_WARNING);
  });
});

describe("entrypoint-lib.sh rewrite_venv_paths", () => {
  it("rewrites copied venv text entrypoints literally without touching binary files", () => {
    const optVenv = join(root, "opt&venv");
    const aiVenv = join(root, "data|ai", "venv&runtime");
    const binDir = join(aiVenv, "bin");
    mkdirSync(binDir, { recursive: true });

    const pip = join(binDir, "pip");
    const activate = join(binDir, "activate");
    const pyvenv = join(aiVenv, "pyvenv.cfg");
    const binary = join(binDir, "python3");

    writeFileSync(pip, `#!${optVenv}/bin/python3\nprint('pip')\n`);
    writeFileSync(activate, `VIRTUAL_ENV=${optVenv}\nexport VIRTUAL_ENV\n`);
    writeFileSync(pyvenv, `command = python3 -m venv ${optVenv}\n`);
    writeFileSync(binary, Buffer.from([0x00, ...Buffer.from(optVenv), 0x00]));

    const result = runLib(`rewrite_venv_paths '${aiVenv}' '${optVenv}' '${aiVenv}'`);
    expect(result.status, result.stderr).toBe(0);

    for (const file of [pip, activate, pyvenv]) {
      const content = readFileSync(file, "utf-8");
      expect(content).toContain(aiVenv);
      expect(content).not.toContain(optVenv);
    }
    expect(readFileSync(binary)).toEqual(Buffer.from([0x00, ...Buffer.from(optVenv), 0x00]));
  });
});

// The PUID/PGID remap edits /etc/passwd and /etc/group, which fails on a
// read-only root (#4570). `id` is shadowed with a shell function so the test
// controls what the user resolves to after the remap.
describe("entrypoint-lib.sh verify_user_remap", () => {
  const withId = (uid: string, gid: string, call: string) =>
    runLib(`id() { case "$1" in -u) echo ${uid} ;; -g) echo ${gid} ;; esac; }\n${call}`);

  it("succeeds when the user already has the requested ids", () => {
    const { status, stderr } = withId("2345", "2345", "verify_user_remap snapotter 2345 2345");
    expect(status, stderr).toBe(0);
    expect(stderr).toBe("");
  });

  it("treats a zero-padded PUID as the same id", () => {
    const { status, stderr } = withId("1000", "1000", "verify_user_remap snapotter 01000 01000");
    expect(status, stderr).toBe(0);
  });

  it("fails when the user cannot be resolved at all", () => {
    const { status, stderr } = runLib("id() { return 1; }\nverify_user_remap snapotter 2345 2345");
    expect(status).not.toBe(0);
    expect(stderr).toContain("still ?:?");
  });

  it("fails naming the cause and the --user alternative when the uid did not change", () => {
    const { status, stderr } = withId("999", "999", "verify_user_remap snapotter 2345 2345");
    expect(status).not.toBe(0);
    expect(stderr).toContain("PUID=2345 PGID=2345");
    expect(stderr).toContain("999:999");
    expect(stderr).toContain("read-only");
    expect(stderr).toContain("still held by another account");
    expect(stderr).toContain("--user 2345:2345");
    expect(stderr).toContain("security#why-read-only-is-not-set");
  });

  it("fails when only the gid did not change", () => {
    const { status, stderr } = withId("2345", "999", "verify_user_remap snapotter 2345 2345");
    expect(status).not.toBe(0);
    expect(stderr).toContain("2345:999");
  });
});

// The check has to run before the chown, or a failed remap still re-owns /data.
describe("entrypoint.sh PUID/PGID remap", () => {
  const entrypoint = readFileSync(resolve(here, "../../../docker/entrypoint.sh"), "utf-8");

  it("verifies the remap before chowning /data", () => {
    const verify = entrypoint.indexOf("verify_user_remap snapotter");
    expect(verify).toBeGreaterThan(-1);
    expect(verify).toBeLessThan(entrypoint.indexOf("chown -R snapotter:snapotter /data"));
    expect(verify).toBeLessThan(entrypoint.indexOf("-exec chown -R snapotter:snapotter"));
  });

  it("delegates the remap to remap_user_ids", () => {
    expect(entrypoint).toContain('remap_user_ids snapotter "$PUID" "$PGID"');
    expect(entrypoint).not.toMatch(/^\s*(groupmod|usermod|deluser|delgroup) /m);
  });

  it("lets usermod and groupmod report their own errors", () => {
    const lib = readFileSync(LIB, "utf-8");
    expect(lib).toContain('usermod -u "$_ru_puid" "$_ru_user" ||');
    expect(lib).not.toMatch(/(usermod|groupmod) [^\n]*2>\/dev\/null/);
  });
});

// uid/gid 1000 is held by "ubuntu" (amd64 CUDA base) or "node" (arm64 base),
// whose primary group blocks delgroup and so groupmod (#5392). The stubs keep
// a tiny passwd/group database and log every mutation in call order.
describe("entrypoint-lib.sh remap_user_ids", () => {
  const remap = (holder: string, puid: string, pgid: string) =>
    runLib(String.raw`
DB_USERS="snapotter:x:999:999
${holder}:x:1000:1000"
DB_GROUPS="snapotter:x:999:
${holder}:x:1000:"
id() { case "$1" in -u) echo 999 ;; -g) echo 999 ;; esac; }
getent() {
  case "$1:$2" in
    passwd:) echo "$DB_USERS" ;;
    passwd:*) echo "$DB_USERS" | awk -F: -v k="$2" '$3 == k' ;;
    group:*) echo "$DB_GROUPS" | awk -F: -v k="$2" '$3 == k' ;;
  esac
}
deluser() { echo "deluser $1"; DB_USERS=$(echo "$DB_USERS" | grep -v "^$1:"); }
userdel() { deluser "$@"; }
# Like the real tool, refuse while the group is still some user's primary gid.
delgroup() {
  _g=$(echo "$DB_GROUPS" | awk -F: -v n="$1" '$1 == n { print $3 }')
  if echo "$DB_USERS" | awk -F: -v g="$_g" '$4 == g { f = 1 } END { exit !f }'; then return 1; fi
  echo "delgroup $1"
}
groupdel() { delgroup "$@"; }
groupmod() { echo "groupmod $*"; }
usermod() { echo "usermod $*"; }
remap_user_ids snapotter ${puid} ${pgid}
`);

  it.each(["ubuntu", "node"])(
    "evicts the %s account before its group so PGID=1000 can be taken",
    (holder) => {
      const { status, stdout, stderr } = remap(holder, "501", "1000");
      expect(status, stderr).toBe(0);
      expect(stdout.trim().split("\n")).toEqual([
        `deluser ${holder}`,
        `delgroup ${holder}`,
        "groupmod -g 1000 snapotter",
        "usermod -u 501 snapotter",
      ]);
    },
  );

  it("still handles PUID=1000 PGID=1000", () => {
    const { status, stdout, stderr } = remap("ubuntu", "1000", "1000");
    expect(status, stderr).toBe(0);
    expect(stdout).toContain("deluser ubuntu");
    expect(stdout).toContain("groupmod -g 1000 snapotter");
    expect(stdout).toContain("usermod -u 1000 snapotter");
  });

  it("evicts nothing when the ids already match", () => {
    const { status, stdout, stderr } = remap("ubuntu", "999", "999");
    expect(status, stderr).toBe(0);
    expect(stdout).toBe("");
  });
});
