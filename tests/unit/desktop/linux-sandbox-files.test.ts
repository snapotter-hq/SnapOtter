import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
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

  function runDebScript(
    scriptName: string,
    args: string[],
    opts: { parseOk: boolean; loadOk?: boolean; withProfile?: boolean },
  ) {
    const dir = mkdtempSync(join(tmpdir(), "so-debscript-"));
    try {
      const sys = join(dir, "sysapparmor");
      const etc = join(dir, "etcapparmor");
      const share = join(dir, "share");
      const bindir = join(dir, "bin");
      const log = join(dir, "parser.log");
      for (const d of [sys, etc, share, bindir]) {
        mkdirSync(d, { recursive: true });
      }
      const source = join(share, "snapotter-bwrap.apparmor");
      writeFileSync(
        source,
        "profile snapotter-bwrap /usr/lib/snapotter/bwrap flags=(unconfined) {\n  userns,\n}\n",
      );
      const profile = join(etc, "snapotter-bwrap");
      if (opts.withProfile) writeFileSync(profile, "old");
      const stub = join(bindir, "apparmor_parser");
      writeFileSync(
        stub,
        `#!/bin/sh
printf '%s\\n' "$*" >> '${log}'
case "$1" in
  -Q) exit ${opts.parseOk ? 0 : 1} ;;
  -r) exit ${opts.loadOk === false ? 1 : 0} ;;
  -R) exit 0 ;;
esac
`,
      );
      chmodSync(stub, 0o755);
      const script = readFileSync(resolve(LINUX, scriptName), "utf8")
        .replaceAll("/sys/kernel/security/apparmor", sys)
        .replaceAll("/usr/share/snapotter/snapotter-bwrap.apparmor", source)
        .replaceAll("/etc/apparmor.d/snapotter-bwrap", profile)
        .replaceAll("/etc/apparmor.d", etc);
      const file = join(dir, "script.sh");
      writeFileSync(file, script);
      const res = spawnSync("/bin/sh", [file, ...args], {
        encoding: "utf8",
        env: { ...process.env, PATH: `${bindir}:${process.env.PATH ?? ""}` },
      });
      return {
        status: res.status,
        stderr: res.stderr,
        sourcePath: source,
        profileExists: existsSync(profile),
        profileText: existsSync(profile) ? readFileSync(profile, "utf8") : "",
        log: existsSync(log) ? readFileSync(log, "utf8") : "",
      };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  it("deb postinst copies and loads the profile only when apparmor_parser accepts it", () => {
    const old = runDebScript("deb-postinst.sh", ["configure"], { parseOk: false });
    expect(old.status, old.stderr).toBe(0);
    expect(old.log).toContain("-Q");
    expect(old.log).not.toContain("-r -W");
    expect(old.profileExists).toBe(false);

    const current = runDebScript("deb-postinst.sh", ["configure"], { parseOk: true });
    expect(current.status, current.stderr).toBe(0);
    expect(current.log).toContain("-Q");
    expect(current.log).toContain("-r -W");
    expect(current.profileExists).toBe(true);
    expect(current.profileText).toContain("profile snapotter-bwrap");

    const loadFail = runDebScript("deb-postinst.sh", ["configure"], {
      parseOk: true,
      loadOk: false,
    });
    expect(loadFail.status).toBe(0);
    expect(loadFail.stderr).toContain("didn't load");
  });

  function runCiInstall(parseOk: boolean) {
    const dir = mkdtempSync(join(tmpdir(), "so-ci-bwrap-"));
    try {
      const scripts = join(dir, "scripts");
      const linuxSrc = join(dir, "src-tauri/linux");
      const share = join(dir, "usr/share/snapotter");
      const lib = join(dir, "usr/lib/snapotter");
      const etc = join(dir, "etcapparmor");
      const sys = join(dir, "sysapparmor");
      const bindir = join(dir, "bin");
      for (const d of [scripts, linuxSrc, etc, sys, bindir]) mkdirSync(d, { recursive: true });
      writeFileSync(join(linuxSrc, "snapotter-bwrap.apparmor"), debProfile);
      const fakeBwrap = join(dir, "fake-bwrap");
      writeFileSync(fakeBwrap, "#!/bin/sh\nexit 0\n");
      chmodSync(fakeBwrap, 0o755);
      const log = join(dir, "parser.log");
      const stub = join(bindir, "apparmor_parser");
      writeFileSync(
        stub,
        `#!/bin/sh
printf '%s\n' "$*" >> '${log}'
case "$1" in
  -Q) exit ${parseOk ? 0 : 1} ;;
  -r) exit 0 ;;
esac
`,
      );
      chmodSync(stub, 0o755);
      const script = readFileSync(
        resolve(import.meta.dirname, "../../../apps/desktop/scripts/ci-install-bwrap.sh"),
        "utf8",
      )
        .replaceAll("/sys/kernel/security/apparmor", sys)
        .replaceAll("/usr/lib/snapotter", lib)
        .replaceAll("/usr/share/snapotter", share)
        .replaceAll("/etc/apparmor.d", etc);
      const file = join(scripts, "ci-install-bwrap.sh");
      writeFileSync(file, script);
      const res = spawnSync("/bin/bash", [file], {
        encoding: "utf8",
        env: {
          ...process.env,
          PATH: `${bindir}:${process.env.PATH ?? ""}`,
          BWRAP_SOURCE: fakeBwrap,
        },
      });
      const profile = join(etc, "snapotter-bwrap");
      return {
        status: res.status,
        stderr: res.stderr,
        profileExists: existsSync(profile),
        profileText: existsSync(profile) ? readFileSync(profile, "utf8") : "",
        installed: existsSync(join(lib, "bwrap")),
        log: existsSync(log) ? readFileSync(log, "utf8") : "",
      };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  it("ci-install-bwrap copies and loads the profile only when apparmor_parser accepts it", () => {
    const old = runCiInstall(false);
    expect(old.status, old.stderr).toBe(0);
    expect(old.log).toContain("-Q");
    expect(old.log).not.toContain("-r -W");
    expect(old.profileExists).toBe(false);
    expect(old.installed).toBe(true);

    const current = runCiInstall(true);
    expect(current.status, current.stderr).toBe(0);
    expect(current.log).toContain("-Q");
    expect(current.log).toContain("-r -W");
    expect(current.profileExists).toBe(true);
    expect(current.profileText).toContain("profile snapotter-bwrap");
  });

  it("deb prerm unloads and removes the generated profile on remove but not upgrade", () => {
    const removed = runDebScript("deb-prerm.sh", ["remove"], {
      parseOk: true,
      withProfile: true,
    });
    expect(removed.status, removed.stderr).toBe(0);
    expect(removed.log).toContain("-R");
    expect(removed.profileExists).toBe(false);

    const fromSource = runDebScript("deb-prerm.sh", ["remove"], {
      parseOk: true,
      withProfile: false,
    });
    expect(fromSource.status, fromSource.stderr).toBe(0);
    expect(fromSource.log).toContain(`-R ${fromSource.sourcePath}`);

    const upgraded = runDebScript("deb-prerm.sh", ["upgrade", "2.4.1"], {
      parseOk: true,
      withProfile: true,
    });
    expect(upgraded.status, upgraded.stderr).toBe(0);
    expect(upgraded.log).toBe("");
    expect(upgraded.profileExists).toBe(true);
  });
});
