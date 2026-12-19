import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const LINUX = resolve(import.meta.dirname, "../../../apps/desktop/src-tauri/linux");
const debProfile = readFileSync(resolve(LINUX, "snapotter-bwrap.apparmor"), "utf8");
const helper = readFileSync(resolve(LINUX, "install-sandbox.sh"), "utf8");
const helperProfile = helper.split("<<'PROFILE_EOF'\n")[1].split("PROFILE_EOF\n")[0];

describe("the Linux sandbox's AppArmor profiles", () => {
  it("differ only in name and path", () => {
    const normalize = (p: string) =>
      p
        .replaceAll("snapotter-bwrap-local", "NAME")
        .replaceAll("snapotter-bwrap", "NAME")
        .replaceAll("/usr/local/lib/snapotter/bwrap", "PATH")
        .replaceAll("/usr/lib/snapotter/bwrap", "PATH");
    expect(normalize(helperProfile)).toBe(normalize(debProfile));
  });

  it("grant userns to one exact path each", () => {
    expect(debProfile).toContain(
      "profile snapotter-bwrap /usr/lib/snapotter/bwrap flags=(unconfined) {",
    );
    expect(helperProfile).toContain(
      "profile snapotter-bwrap-local /usr/local/lib/snapotter/bwrap flags=(unconfined) {",
    );
    for (const p of [debProfile, helperProfile]) expect(p).toMatch(/^\s+userns,$/mu);
  });

  it("ship a helper that is executable, POSIX sh, and checks the checksum first", () => {
    expect(statSync(resolve(LINUX, "install-sandbox.sh")).mode & 0o111).not.toBe(0);
    expect(spawnSync("/bin/sh", ["-n", resolve(LINUX, "install-sandbox.sh")]).status).toBe(0);
    expect(helper.indexOf("checksum mismatch")).toBeLessThan(helper.indexOf("install -d -o root"));
  });

  function runDoInstall(parserSucceeds: boolean) {
    const dir = mkdtempSync(join(tmpdir(), "so-sandbox-"));
    try {
      const body = helper
        .replace("DEST_DIR=/usr/local/lib/snapotter", `DEST_DIR=${join(dir, "dest")}`)
        .replace("PROFILE=/etc/apparmor.d/snapotter-bwrap-local", `PROFILE=${join(dir, "profile")}`)
        .replace(/main "\$@" <\/dev\/null\n$/, "");
      const script = join(dir, "helper.sh");
      const src = join(dir, "bwrap");
      writeFileSync(src, "bwrap");
      const stubs = `
install() {
  mkdir_only=
  while :; do
    case "$1" in
      -d) mkdir_only=1; shift ;;
      -o|-g|-m) shift 2 ;;
      *) break ;;
    esac
  done
  if [ -n "$mkdir_only" ]; then mkdir -p "$1"; else cp "$1" "$2"; fi
}
apparmor_on() { true; }
apparmor_parser() { return ${parserSucceeds ? 0 : 1}; }
sha256sum() { printf '%s  %s\\n' 'abc' "$1"; }
do_install '${src}' 'abc'
`;
      writeFileSync(script, body + stubs);
      const res = spawnSync("/bin/sh", [script], { encoding: "utf8" });
      return {
        status: res.status,
        stderr: res.stderr,
        bwrap: existsSync(join(dir, "dest", "bwrap")),
        profile: existsSync(join(dir, "profile")),
        profileNew: existsSync(join(dir, "profile.new")),
      };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  it("removes leftover .new files as well as the installed helper", () => {
    const dir = mkdtempSync(join(tmpdir(), "so-sandbox-rm-"));
    try {
      const dest = join(dir, "dest");
      const profile = join(dir, "profile");
      const body = helper
        .replace("DEST_DIR=/usr/local/lib/snapotter", `DEST_DIR=${dest}`)
        .replace("PROFILE=/etc/apparmor.d/snapotter-bwrap-local", `PROFILE=${profile}`)
        .replace(/main "\$@" <\/dev\/null\n$/, "");
      const script = join(dir, "helper.sh");
      writeFileSync(
        script,
        `${body}
apparmor_on() { true; }
apparmor_parser() { return 0; }
mkdir -p '${dest}'
: > '${dest}/bwrap'; : > '${dest}/bwrap.new'; : > '${profile}'; : > '${profile}.new'
do_remove
`,
      );
      const res = spawnSync("/bin/sh", [script], { encoding: "utf8" });
      expect(res.status, res.stderr).toBe(0);
      expect(existsSync(dest)).toBe(false);
      expect(existsSync(profile)).toBe(false);
      expect(existsSync(`${profile}.new`)).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("installs the profile only when apparmor_parser accepts it", () => {
    const old = runDoInstall(false);
    expect(old.status, old.stderr).toBe(0);
    expect(old.bwrap).toBe(true);
    expect(old.profile).toBe(false);
    expect(old.profileNew).toBe(false);
    const current = runDoInstall(true);
    expect(current.status, current.stderr).toBe(0);
    expect(current.bwrap).toBe(true);
    expect(current.profile).toBe(true);
  });
});
