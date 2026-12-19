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
    // Both /data sweeps (embedded and external DB) go through chown_data_entries.
    const sweeps = [...entrypoint.matchAll(/chown_data_entries \/data/g)].map((m) => m.index);
    expect(sweeps).toHaveLength(2);
    for (const sweep of sweeps) expect(verify).toBeLessThan(sweep);
    expect(verify).toBeLessThan(entrypoint.indexOf("chown snapotter:snapotter /data"));
  });

  it("delegates the remap to remap_user_ids", () => {
    expect(entrypoint).toContain('remap_user_ids snapotter "$PUID" "$PGID"');
    expect(entrypoint).not.toMatch(/^\s*(groupmod|usermod|deluser|delgroup) /m);
  });

  it("stops when the remap refuses an id", () => {
    // The guard would otherwise print its message and verify_user_remap would
    // print the generic one, so honor the refusal and stop there (#5395).
    expect(entrypoint).toMatch(
      /if ! remap_user_ids snapotter "\$PUID" "\$PGID"; then\s+exit 1\s+fi/,
    );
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
  interface RemapDb {
    users?: string;
    groups?: string;
    // The name `id -gn` reports for snapotter's primary group. Left empty, the
    // stub resolves nothing and remap falls back to the user name, as before.
    primaryGroup?: string;
  }

  const remap = (holder: string, puid: string, pgid: string, db: RemapDb = {}) => {
    const users = db.users ?? `snapotter:x:999:999\n${holder}:x:1000:1000`;
    const groups = db.groups ?? `snapotter:x:999:\n${holder}:x:1000:`;
    return runLib(`
DB_USERS="${users}"
DB_GROUPS="${groups}"
id() {
  case "$1" in
    -u) echo 999 ;;
    -g) echo 999 ;;
    -gn) echo "${db.primaryGroup ?? ""}" ;;
  esac
}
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
# Like the real tool, refuse a group name that is not in the database.
groupmod() {
  _name=$(echo "$DB_GROUPS" | awk -F: -v n="$3" '$1 == n { print $1 }')
  if [ -z "$_name" ]; then echo "groupmod: group $3 does not exist" >&2; return 6; fi
  echo "groupmod $*"
}
usermod() { echo "usermod $*"; }
remap_user_ids snapotter ${puid} ${pgid}
`);
  };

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

  // #5395: an id held by a system account would otherwise have that account
  // deleted, so a stray PGID=nobody or PUID=www-data changed the image.
  it("refuses PGID=65534 without deleting nobody or nogroup", () => {
    const { status, stdout, stderr } = remap("nobody", "999", "65534", {
      users: "snapotter:x:999:999\nnobody:x:65534:65534",
      groups: "snapotter:x:999:\nnogroup:x:65534:",
    });
    expect(status).not.toBe(0);
    expect(stdout).toBe("");
    expect(stderr).toContain("PGID=65534");
    expect(stderr).toContain("nogroup");
    expect(stderr).toContain("nobody");
    expect(stderr.toLowerCase()).toContain("system");
  });

  it("refuses PUID=33 without deleting www-data", () => {
    const { status, stdout, stderr } = remap("www-data", "33", "999", {
      users: "snapotter:x:999:999\nwww-data:x:33:33",
      groups: "snapotter:x:999:\nwww-data:x:33:",
    });
    expect(status).not.toBe(0);
    expect(stdout).toBe("");
    expect(stderr).toContain("PUID=33");
    expect(stderr).toContain("www-data");
    expect(stderr.toLowerCase()).toContain("system");
  });

  it("refuses before evicting when only the other id is a system id", () => {
    const { status, stdout } = remap("nobody", "501", "65534", {
      users: "snapotter:x:999:999\nnobody:x:65534:65534",
      groups: "snapotter:x:999:\nnogroup:x:65534:",
    });
    expect(status).not.toBe(0);
    expect(stdout).toBe("");
  });

  it("renames the user's actual primary group when it is not named after the user", () => {
    const { status, stdout, stderr } = remap("ubuntu", "999", "1000", {
      users: "snapotter:x:999:999\nubuntu:x:1000:1000",
      groups: "snapgrp:x:999:\nubuntu:x:1000:",
      primaryGroup: "snapgrp",
    });
    expect(status, stderr).toBe(0);
    expect(stdout.trim().split("\n")).toEqual([
      "deluser ubuntu",
      "delgroup ubuntu",
      "groupmod -g 1000 snapgrp",
    ]);
  });
});
