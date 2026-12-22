import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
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
    for (const name of [
      "wsl",
      "downloads",
      "logs",
      "reports",
      "analytics-choice.json",
      "shell.json",
      "wsl-setup.json",
      "pending-telemetry.json",
      "pending-update",
    ]) {
      expect(pre).toContain(name);
    }
    expect(pre).not.toContain("NSIS_HOOK_POSTUNINSTALL");
  });

  it("detaches leftover runtime disks after the last distro was unregistered by hand", () => {
    // A manual wsl --unregister leaves Lxss with no distro keys while the WSL
    // VM can still hold runtimes\<ver>\runtime.vhdx open. The ready check has
    // to notice the WSL installation itself, not only registered distros, and
    // never call the inbox wsl.exe stub on a machine without WSL.
    const readyStart = hooks.indexOf("!macro SNAPOTTER_FIND_WSL_READY");
    const ready = hooks.slice(readyStart, hooks.indexOf("!macroend", readyStart));
    expect(ready).toContain(
      'EnumRegKey $R5 HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Lxss"',
    );
    expect(ready).toContain("Services\\WslService");
    expect(ready).toContain("Services\\LxssManager");
    expect(ready).toContain("DefaultVersion");
    expect(ready).toContain("StrCpy $SnapOtterWslReady 1");

    const detachStart = hooks.indexOf("!macro SNAPOTTER_DETACH_DISKS");
    const detach = hooks.slice(detachStart, hooks.indexOf("!macroend", detachStart));
    expect(detach).toContain("$SnapOtterWslReady = 1");
    expect(detach).toMatch(/\$\{FileExists\} "\$SnapOtterWsl"/u);
    expect(detach).toContain("runtime.vhdx");
    expect(detach).toContain("--unmount");
    expect(hooks.indexOf("!insertmacro SNAPOTTER_FIND_WSL_READY")).toBeLessThan(
      hooks.indexOf("!insertmacro SNAPOTTER_DETACH_DISKS"),
    );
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

  it("keeps file associations off the default handler and restores the baseline", () => {
    // Tauri 2.12.4's NSIS template ignores rank Alternate and calls
    // APP_ASSOCIATE for every extension; its APP_UNASSOCIATE leaves the
    // _backup value and an empty default on a missing baseline. The hooks
    // snapshot the baseline before Tauri writes, move associations to
    // OpenWithProgids without touching the default, and undo all of it.
    const pre = hooks.slice(
      hooks.indexOf("NSIS_HOOK_PREINSTALL"),
      hooks.indexOf("NSIS_HOOK_POSTINSTALL"),
    );
    expect(hooks).toContain(
      '!define SNAPOTTER_ASSOC_KEY "Software\\SnapOtter\\InstallerFileAssoc"',
    );
    expect(pre).toContain("EnumRegValue");
    expect(pre).toContain("OpenWithProgids");
    expect(pre).toContain("\\Baseline");
    expect(pre).toContain("\\BaselineDefault");

    const post = hooks.slice(
      hooks.indexOf("NSIS_HOOK_POSTINSTALL"),
      hooks.indexOf("NSIS_HOOK_PREUNINSTALL"),
    );
    expect(post).toContain(
      'StrCpy $SnapOtterAssocExpected "$\\"$INSTDIR\\snapotter-desktop.exe$\\" $\\"%1$\\""',
    );
    expect(post).toContain("\\$SnapOtterAssocProgId\\shell\\open\\command");
    expect(post).toContain('\\$SnapOtterAssocName\\OpenWithProgids" "$SnapOtterAssocProgId" ""');
    expect(post).toContain("DeleteRegValue HKCU");
    expect(post).toContain("$SnapOtterAssocBackupName");

    const un = hooks.slice(hooks.indexOf("NSIS_HOOK_POSTUNINSTALL"));
    expect(un).toContain("DeleteRegValue HKCU");
    expect(un).toContain("\\OpenWithProgids");
    expect(un).toContain("DeleteRegKey /ifempty HKCU");
    expect(un).toMatch(/DeleteRegKey HKCU "\$\{SNAPOTTER_ASSOC_KEY\}"/u);
  });

  it("checks HKCU file association baseline in the Windows acceptance run", () => {
    const acceptance = read("e2e/windows/run-acceptance.sh");
    expect(acceptance).toContain("registry-classes.ps1");
    expect(acceptance).toContain("registry-check.mjs");
    expect(acceptance).toContain("fileAssociations");
    expect(acceptance).toContain("uninstall-keep | uninstall-delete");
    const snapshot = read("e2e/windows/ps/registry-classes.ps1");
    expect(snapshot).toContain("HKCU:\\Software\\Classes");
    expect(snapshot).toContain("installer_assoc_key");
    const check = read("e2e/windows/registry-check.mjs");
    expect(check).toContain("OpenWithProgids");
    expect(check).toContain("installer_assoc_key");
  });

  it("registry-check fails on a changed default or a leftover class key", () => {
    const dir = mkdtempSync(join(tmpdir(), "so-registry-check-"));
    try {
      const check = resolve(D, "e2e/windows/registry-check.mjs");
      const before = {
        exts: { ".png": { values: {}, subkeys: {} } },
        classes: ["pngfile"],
        merged: { png: "pngfile" },
        installer_assoc_key: false,
      };
      const clean = structuredClone(before);
      const dirty = structuredClone(before);
      dirty.exts[".png"].values[""] = { kind: "String", value: "PNG image" };
      dirty.classes.push("PNG image");
      const write = (name: string, data: unknown) => {
        const file = join(dir, name);
        writeFileSync(file, JSON.stringify(data));
        return file;
      };
      const beforeFile = write("before.json", before);
      const cleanFile = write("clean.json", clean);
      const dirtyFile = write("dirty.json", dirty);
      const run = (mode: string, after: string) =>
        spawnSync(process.execPath, [check, mode, beforeFile, after], {
          encoding: "utf8",
        });
      expect(run("defaults", cleanFile).status).toBe(0);
      expect(run("baseline", cleanFile).status).toBe(0);
      expect(run("defaults", dirtyFile).status).toBe(1);
      expect(run("baseline", dirtyFile).status).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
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
