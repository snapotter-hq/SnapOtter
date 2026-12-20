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
    const start = hooks.indexOf("!macro NSIS_HOOK_PREUNINSTALL");
    const pre = hooks.slice(start, hooks.indexOf("!macroend", start));
    expect(pre).toContain("$DeleteAppDataCheckboxState = 1");
    expect(pre).toContain("$UpdateMode <> 1");
    expect(pre).toContain("--unregister SnapOtter");
    for (const name of ["wsl", "downloads", "logs", "shell.json", "wsl-setup.json"]) {
      expect(pre).toContain(name);
    }
    expect(pre).not.toContain("NSIS_HOOK_POSTUNINSTALL");
  });

  it("removes an empty data root after a custom install folder is uninstalled", () => {
    // With /D=... the install folder isn't %LOCALAPPDATA%\SnapOtter, so
    // Tauri's RMDir "$INSTDIR" can't remove the emptied data root.
    const post = hooks.slice(hooks.indexOf("NSIS_HOOK_POSTUNINSTALL"));
    const next = post.indexOf("!macroend");
    expect(post.slice(0, next)).toMatch(/^\s*RMDir\s+"\$LOCALAPPDATA\\SnapOtter"\s*$/mu);
    expect(post.slice(0, next)).not.toContain("RMDir /r");
  });

  it("saves the install language so the uninstaller skips its language dialog", () => {
    // Tauri's un.onInit inserts MUI_UNGETLANGUAGE unconditionally; it only
    // skips the dialog when HKCU\Software\<vendor>\<product>\Installer Language
    // is set. The installer pages never save it because the selector is off.
    expect(winConf.bundle.windows.nsis.displayLanguageSelector).toBe(false);
    const install = hooks.slice(
      hooks.indexOf("NSIS_HOOK_POSTINSTALL"),
      hooks.indexOf("NSIS_HOOK_PREUNINSTALL"),
    );
    expect(install).toMatch(
      /WriteRegStr HKCU "\$\{MANUPRODUCTKEY\}" "Installer Language" \$LANGUAGE/u,
    );
  });

  it("keeps the Standard-user action results in separate files", () => {
    // The launch wrapper writes app_exit when the app exits, which can land
    // after the close action wrote closed=yes. One shared result file lost it.
    const ps = read("e2e/windows/ps/standard-user.ps1");
    expect(ps).toContain("su-result-$Action.txt");
    expect(ps).not.toContain('"su-result.txt"');
  });

  it("skips signing cleanly only when all three variables are unset", () => {
    const sign = read("scripts/windows-sign.ps1");
    expect(sign).toContain("SNAPOTTER_RELEASE_BUILD");
    expect(sign).toContain("skipped unsigned build");
    expect(sign).toMatch(
      /if \(\[Environment\]::GetEnvironmentVariable\("SNAPOTTER_RELEASE_BUILD"\) -eq "1"\)/u,
    );
    expect(sign).toContain("Test-Path -LiteralPath $File");
    expect(sign).toContain("Test-Path -LiteralPath $value");
    expect(sign).toContain("points to a missing file");
    expect(sign).toContain("$empty.Count -eq $names.Count");
    expect(sign).toContain("$empty.Count -gt 0");
    expect(sign).toContain("all three signing variables are required");
  });
});
