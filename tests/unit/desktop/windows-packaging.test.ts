import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const D = resolve(import.meta.dirname, "../../../apps/desktop");
const read = (p: string) => readFileSync(resolve(D, p), "utf8");
const winConf = JSON.parse(read("src-tauri/tauri.windows.conf.json"));
const hooks = read("src-tauri/windows/hooks.nsh");

describe("Windows NSIS packaging", () => {
  it("installs per user with the keep-data uninstall hook", () => {
    expect(winConf.bundle.windows.nsis.installMode).toBe("currentUser");
    expect(winConf.bundle.windows.nsis.installerHooks).toBe("windows/hooks.nsh");
    expect(winConf.bundle.targets).toEqual(["nsis"]);
  });

  it("deletes the shell data and distro only when asked, never in an update", () => {
    const pre = hooks.slice(hooks.indexOf("NSIS_HOOK_PREUNINSTALL"));
    expect(pre).toContain("$DeleteAppDataCheckboxState = 1");
    expect(pre).toContain("$UpdateMode <> 1");
    expect(pre).toContain("--unregister SnapOtter");
    for (const name of ["wsl", "downloads", "logs", "shell.json", "wsl-setup.json"]) {
      expect(pre).toContain(name);
    }
  });

  it("removes an empty data root after a custom install folder is uninstalled", () => {
    // With /D=... the install folder isn't %LOCALAPPDATA%\SnapOtter, so
    // Tauri's RMDir "$INSTDIR" can't remove the emptied data root.
    const post = hooks.slice(hooks.indexOf("NSIS_HOOK_POSTUNINSTALL"));
    const next = post.indexOf("!macroend");
    expect(post.slice(0, next)).toMatch(/^\s*RMDir\s+"\$LOCALAPPDATA\\SnapOtter"\s*$/mu);
    expect(post.slice(0, next)).not.toContain("RMDir /r");
  });

  it("skips signing cleanly on a local build but never on a release build", () => {
    const sign = read("scripts/windows-sign.ps1");
    expect(sign).toContain("SNAPOTTER_RELEASE_BUILD");
    expect(sign).toContain("skipped unsigned build");
    expect(sign).toMatch(
      /if \(\[Environment\]::GetEnvironmentVariable\("SNAPOTTER_RELEASE_BUILD"\) -eq "1"\)/u,
    );
  });
});
