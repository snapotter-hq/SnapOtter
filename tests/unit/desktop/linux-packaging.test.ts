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
      "/etc/apparmor.d/snapotter-bwrap": "linux/snapotter-bwrap.apparmor",
    });
    expect(read("src-tauri/linux/snapotter-bwrap.apparmor")).toContain(
      "profile snapotter-bwrap /usr/lib/snapotter/bwrap ",
    );
    expect(read("src-tauri/src/backend/linux/select.rs")).toContain('"/usr/lib/snapotter/bwrap"');
  });

  it("loads the profile on install and unloads it on removal", () => {
    expect(read("src-tauri/linux/deb-postinst.sh")).toContain(
      "apparmor_parser -r -W /etc/apparmor.d/snapotter-bwrap",
    );
    expect(read("src-tauri/linux/deb-prerm.sh")).toContain(
      "apparmor_parser -R /etc/apparmor.d/snapotter-bwrap",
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
