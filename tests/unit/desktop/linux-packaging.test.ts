import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { SUPPORTED_LOCALES } from "@snapotter/shared";
import { load } from "js-yaml";
import { describe, expect, it } from "vitest";

const D = resolve(import.meta.dirname, "../../../apps/desktop");
const read = (p: string) => readFileSync(resolve(D, p), "utf8");
const linuxConf = JSON.parse(read("src-tauri/tauri.linux.conf.json"));
const baseConf = JSON.parse(read("src-tauri/tauri.conf.json"));

describe("Linux packaging", () => {
  it("installs bwrap and its profile at the paths the profile and the shell name", () => {
    expect(linuxConf.bundle.linux.deb.files).toEqual({
      "/usr/lib/snapotter/bwrap": "linux/bwrap",
      "/usr/share/snapotter/snapotter-bwrap.apparmor": "linux/snapotter-bwrap.apparmor",
      "/usr/lib/snapotter/install-update": "linux/install-update.sh",
      "/usr/share/polkit-1/actions/com.snapotter.desktop.policy":
        "linux/com.snapotter.desktop.policy",
    });
    expect(read("src-tauri/linux/snapotter-bwrap.apparmor")).toContain(
      "profile snapotter-bwrap /usr/lib/snapotter/bwrap ",
    );
    expect(read("src-tauri/src/backend/linux/select.rs")).toContain('"/usr/lib/snapotter/bwrap"');
  });

  it("loads the profile on install and unloads it on removal", () => {
    const postinst = read("src-tauri/linux/deb-postinst.sh");
    const prerm = read("src-tauri/linux/deb-prerm.sh");
    // Older AppArmor (Ubuntu 22.04 3.0.4, Debian 12 3.0.8) rejects the abi
    // 4.0 include and the userns rule, so the profile only moves into
    // /etc/apparmor.d when this system's parser accepts it.
    expect(postinst).toContain("SOURCE=/usr/share/snapotter/snapotter-bwrap.apparmor");
    expect(postinst).toContain("PROFILE=/etc/apparmor.d/snapotter-bwrap");
    expect(postinst).toContain('if apparmor_parser -Q "$SOURCE"');
    expect(postinst).toContain('install -m 0644 "$SOURCE" "$PROFILE"');
    expect(postinst.indexOf("apparmor_parser -Q")).toBeLessThan(
      postinst.indexOf("apparmor_parser -r -W"),
    );
    expect(postinst).toContain('apparmor_parser -r -W "$PROFILE"');
    expect(prerm).toContain('apparmor_parser -R "$PROFILE"');
    expect(prerm).toContain('rm -f "$PROFILE"');
    for (const sh of [
      "deb-postinst.sh",
      "deb-prerm.sh",
      "install-sandbox.sh",
      "install-update.sh",
    ]) {
      expect(spawnSync("/bin/sh", ["-n", resolve(D, "src-tauri/linux", sh)]).status, sh).toBe(0);
    }
    expect(read("src-tauri/linux/install-sandbox.sh")).toContain(
      'apparmor_parser -Q "$PROFILE.new"',
    );
  });

  it("asks for an administrator's password to update, in every language the shell speaks", () => {
    const policy = read("src-tauri/linux/com.snapotter.desktop.policy");
    const helper = "/usr/lib/snapotter/install-update";
    expect(policy).toContain(
      `<annotate key="org.freedesktop.policykit.exec.path">${helper}</annotate>`,
    );
    expect(read("src-tauri/src/backend/linux/deb_update.rs")).toContain(
      `const SCRIPT: &str = "${helper}";`,
    );
    for (const who of ["any", "inactive", "active"]) {
      expect(policy).toContain(`<allow_${who}>auth_admin</allow_${who}>`);
    }
    // The package takes the mode from the repo, and pkexec runs the file.
    expect(statSync(resolve(D, "src-tauri/linux/install-update.sh")).mode & 0o111).toBe(0o111);
    // Logging out kills the session's processes, so apt runs in a system unit.
    expect(read("src-tauri/linux/install-update.sh")).toMatch(
      /unit="systemd-run [^"]*--wait[^"]*"[\s\S]*\n\$unit \/bin\/sh -c 'apt-get install/,
    );
    const translated = [...policy.matchAll(/<message xml:lang="([^"]+)">[^<]*SnapOtter/g)];
    expect(translated.map((m) => m[1].replace("_", "-")).sort()).toEqual(
      SUPPORTED_LOCALES.map((l) => l.code)
        .filter((code) => code !== "en")
        .sort(),
    );
  });

  it("documents the AppArmor profile path and conditional install in every locale", () => {
    const docs = resolve(D, "../../apps/docs");
    const pages = [
      resolve(docs, "guide/desktop-linux.md"),
      ...readdirSync(docs, { withFileTypes: true })
        .filter(
          (e) => e.isDirectory() && existsSync(resolve(docs, e.name, "guide/desktop-linux.md")),
        )
        .map((e) => resolve(docs, e.name, "guide/desktop-linux.md")),
    ];
    expect(pages.length).toBeGreaterThanOrEqual(21);
    const copyAndLoad =
      "sudo install -m 0644 /usr/share/snapotter/snapotter-bwrap.apparmor /etc/apparmor.d/snapotter-bwrap && sudo apparmor_parser -r /etc/apparmor.d/snapotter-bwrap";
    for (const page of pages) {
      const text = readFileSync(page, "utf8");
      expect(text, page).toContain(copyAndLoad);
      expect(text, page).not.toContain(
        "sudo apparmor_parser -r /usr/share/snapotter/snapotter-bwrap.apparmor",
      );
      expect(text, page).toContain("/usr/share/snapotter/snapotter-bwrap.apparmor");
      if (page !== pages[0]) {
        expect(text, page).toContain("i18n_provenance: machine");
      }
    }
    const problems = read("ui/src/Problems.tsx");
    expect(problems).toContain(copyAndLoad);
    expect(problems).not.toContain(
      "sudo apparmor_parser -r /usr/share/snapotter/snapotter-bwrap.apparmor",
    );
    const en = read("../../packages/shared/src/i18n/en.ts");
    expect(en).toContain("installs the profile, but it isn't active on this system");
  });

  it("builds Linux bundles on Ubuntu 22.04 with a compatible bwrap and checks GLIBC 2.35", () => {
    // Spelled out so Biome does not read GitHub's ${{ ... }} syntax as a template placeholder.
    const runnerTempBwrap = "$" + "{{ runner.temp }}/bwrap";
    const release = load(read("../../.github/workflows/desktop-release.yml")) as {
      jobs: Record<
        string,
        {
          "runs-on": string;
          steps: Array<{
            run?: string;
            env?: Record<string, string>;
            with?: { packages?: string };
          }>;
        }
      >;
    };
    const linux = release.jobs.linux;
    expect(linux["runs-on"]).toBe("ubuntu-22.04");
    const rSteps = linux.steps;
    const rBuildBwrap = rSteps.findIndex((s) =>
      (s.run ?? "").includes("build-bwrap-compatible.sh"),
    );
    const rBuildLinux = rSteps.findIndex(
      (s) => s.run === "bash apps/desktop/scripts/build-linux.sh",
    );
    expect(rBuildBwrap).toBeGreaterThanOrEqual(0);
    expect(rBuildBwrap).toBeLessThan(rBuildLinux);
    expect(rSteps[rBuildLinux].env?.BWRAP_SOURCE).toBe(runnerTempBwrap);
    const rPackages = String(rSteps.find((s) => s.with?.packages)?.with?.packages ?? "").split(
      /\s+/u,
    );
    expect(rPackages).toEqual(
      expect.arrayContaining(["meson", "ninja-build", "libcap-dev", "libselinux1-dev"]),
    );

    const buildWf = load(read("../../.github/workflows/desktop-build.yml")) as {
      jobs: Record<
        string,
        { "runs-on": string; steps: Array<{ run?: string; env?: Record<string, string> }> }
      >;
    };
    const shell = buildWf.jobs["linux-shell"];
    expect(shell["runs-on"]).toBe("ubuntu-22.04");
    const sSteps = shell.steps;
    const bwrap = sSteps.findIndex((s) => (s.run ?? "").includes("build-bwrap-compatible.sh"));
    const stage = sSteps.findIndex((s) => s.run === "bash apps/desktop/scripts/stage-bwrap.sh");
    const bundles = sSteps.findIndex((s) => s.run === "bash apps/desktop/scripts/build-linux.sh");
    expect(bwrap).toBeGreaterThanOrEqual(0);
    expect(bwrap).toBeLessThan(stage);
    expect(stage).toBeLessThan(bundles);
    expect(sSteps[stage].env?.BWRAP_SOURCE).toBe(runnerTempBwrap);
    expect(sSteps[bundles].env?.BWRAP_SOURCE).toBe(runnerTempBwrap);

    const bwrapScript = read("scripts/build-bwrap-compatible.sh");
    expect(bwrapScript).toContain("version=0.9.0");
    expect(bwrapScript).toContain(
      "c6347eaced49ac0141996f46bba3b089e5e6ea4408bc1c43bab9f2d05dd094e1",
    );
    for (const s of ["scripts/build-bwrap-compatible.sh", "scripts/check-linux-glibc.sh"]) {
      expect(statSync(resolve(D, s)).mode & 0o111, s).not.toBe(0);
    }
    const build = read("scripts/build-linux.sh");
    expect(build).toContain("check-linux-glibc.sh");
    expect(read("scripts/ci-install-bwrap.sh")).toContain("src-tauri/linux/bwrap");
  });

  it("check-linux-glibc.sh fails on missing bundles, objdump failures and newer GLIBC", () => {
    const dir = mkdtempSync(join(tmpdir(), "so-glibc-"));
    try {
      const bin = join(dir, "bin");
      const bundle = join(dir, "bundle");
      mkdirSync(bin);
      mkdirSync(bundle);
      const stub = join(bin, "objdump");
      writeFileSync(
        stub,
        `#!/bin/sh
if [ "\${STUB_OBJDUMP_FAIL:-}" = 1 ]; then
  echo "objdump: not an ELF" >&2
  exit 2
fi
printf '%s\n' "\${STUB_OBJDUMP_OUTPUT:-}"
`,
      );
      chmodSync(stub, 0o755);
      writeFileSync(join(bundle, "fake.elf"), Buffer.from("\x7fELFfake"));
      const script = resolve(D, "scripts/check-linux-glibc.sh");
      const env = { ...process.env, PATH: `${bin}:${process.env.PATH ?? ""}` };
      const run = (args: string[], extra: Record<string, string> = {}) =>
        spawnSync("bash", [script, ...args], { encoding: "utf8", env: { ...env, ...extra } });
      const ok = run([bundle], { STUB_OBJDUMP_OUTPUT: "0000 g DF .text 1 GLIBC_2.34" });
      expect(ok.status, ok.stderr).toBe(0);
      expect(ok.stdout).toContain("all bundles need at most GLIBC 2.35");
      const newer = run([bundle], { STUB_OBJDUMP_OUTPUT: "0000 g DF .text 1 GLIBC_2.38" });
      expect(newer.status).not.toBe(0);
      expect(newer.stderr).toContain("needs GLIBC_2.38");
      const objfail = run([bundle], { STUB_OBJDUMP_FAIL: "1" });
      expect(objfail.status).not.toBe(0);
      expect(objfail.stderr).toContain("objdump failed");
      const missing = run([join(dir, "missing")]);
      expect(missing.status).not.toBe(0);
      const notDir = run([join(bundle, "fake.elf")]);
      expect(notDir.status).not.toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("ships the AppImage helper and its bwrap as resources", () => {
    expect(linuxConf.bundle.resources).toEqual({
      "linux/bwrap": "linux/bwrap",
      "linux/install-sandbox.sh": "linux/install-sandbox.sh",
    });
  });

  it("bundles GStreamer's plugins into the AppImage", () => {
    // WebKit's web process needs them, and the AppImage's AppRun points GST_PLUGIN_SYSTEM_PATH_1_0 inside the bundle.
    expect(linuxConf.bundle.linux.appimage.bundleMediaFramework).toBe(true);
  });

  it("names the binary and window class snapotter (spec §7.2)", () => {
    expect(linuxConf.mainBinaryName).toBe("snapotter");
    expect(read("src-tauri/linux/snapotter.desktop")).toMatch(/^StartupWMClass=snapotter$/mu);
  });

  // Tauri names the .deb package after productName in kebab case, so the shared
  // "SnapOtter" would give snap-otter. apt-repo.sh and the docs use snapotter (#6617).
  it("names the .deb package snapotter and gives it a maintainer with an address", () => {
    expect(linuxConf.productName).toBe("snapotter");
    expect(linuxConf.bundle.linux.deb.conflicts).toEqual(["snap-otter"]);
    expect(linuxConf.bundle.linux.deb.replaces).toEqual(["snap-otter"]);
    expect(read("src-tauri/linux/snapotter.desktop")).toMatch(/^Name=SnapOtter$/mu);
    expect(read("src-tauri/Cargo.toml")).toMatch(/^authors = \["SnapOtter <[^>@]+@[^>]+>"\]$/mu);
    expect(read("scripts/build-linux.sh")).toContain('[ "$pkg" = snapotter ]');
    expect(read("e2e/linux/root-steps.sh")).toMatch(/^PACKAGE=snapotter$/mu);
  });

  it("keeps OS-specific bundle settings out of the shared config", () => {
    expect(baseConf.bundle.linux).toBeUndefined();
    expect(baseConf.bundle.macOS).toBeUndefined();
    expect(baseConf.bundle.windows).toBeUndefined();
    expect(baseConf.app.windows).toEqual([]);
  });

  it("fails a build whose AppImage runtime isn't static, and checks release bundles for test hooks", () => {
    const build = read("scripts/build-linux.sh");
    expect(build).toContain("grep -c INTERP");
    expect(build).toContain("check-release-binary.sh");
    // Public names: SnapOtter-<ver>.AppImage, no arch suffix (owner decision 2026-11-16).
    expect(build).toContain(`app_out="$out/SnapOtter-\${version}\${suffix}.AppImage"`);
    expect(build).toContain(`deb_out="$out/snapotter_\${version}\${suffix}_amd64.deb"`);
    for (const s of [
      "scripts/build-linux.sh",
      "scripts/stage-bwrap.sh",
      "scripts/check-release-binary.sh",
    ]) {
      expect(statSync(resolve(D, s)).mode & 0o111, s).not.toBe(0);
    }
  });

  // Release blocker: linuxdeploy copies every GStreamer plugin on the build
  // host, GPL and patent-encumbered ones included.
  it("bundles only GStreamer core, -base and -good plugins and checks the AppImage for others", () => {
    const build = read("scripts/build-linux.sh");
    const stage = build.indexOf("stage-gstreamer-plugins.sh");
    const env = build.indexOf("export GSTREAMER_PLUGINS_DIR=");
    const tauri = build.indexOf("pnpm tauri build");
    const check = build.indexOf("check-gstreamer-plugins.sh");
    expect([stage >= 0, stage < env, env < tauri, tauri < check]).toEqual([true, true, true, true]);
    const staging = read("scripts/stage-gstreamer-plugins.sh");
    expect(staging).toContain(
      'allowed_sources=" gstreamer1.0 gst-plugins-base1.0 gst-plugins-good1.0 "',
    );
    const checker = read("scripts/check-gstreamer-plugins.sh");
    for (const name of ["libav", "x264", "x265", "openh264", "faad"]) {
      expect(checker).toContain(`*${name}*`);
    }
    for (const s of ["scripts/stage-gstreamer-plugins.sh", "scripts/check-gstreamer-plugins.sh"]) {
      expect(statSync(resolve(D, s)).mode & 0o111, s).not.toBe(0);
    }
  });

  it("names the release NSIS installer SnapOtter-Setup-<ver>.exe and keeps the fleet name", () => {
    const win = read("scripts/build-windows.ps1");
    expect(win).toContain('"SnapOtter-Setup-$version.exe"');
    expect(win).toContain('"SnapOtter-setup.exe"');
  });

  it("names the release .dmg SnapOtter-<ver>.dmg, with no arch suffix", () => {
    const mac = read("scripts/build-macos.sh");
    expect(mac).toContain("NAME=SnapOtter-$VERSION.dmg");
    expect(mac).toContain("NAME=SnapOtter-$VERSION-fleet.dmg");
  });
});
