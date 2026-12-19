import { spawnSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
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
    for (const sh of ["deb-postinst.sh", "deb-prerm.sh", "install-sandbox.sh"]) {
      expect(spawnSync("/bin/sh", ["-n", resolve(D, "src-tauri/linux", sh)]).status, sh).toBe(0);
    }
    expect(read("src-tauri/linux/install-sandbox.sh")).toContain(
      'apparmor_parser -Q "$PROFILE.new"',
    );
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
