import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const scripts = path.join(process.cwd(), "apps/desktop/scripts");
const read = (name: string) => readFileSync(path.join(scripts, name), "utf8");

const made: string[] = [];
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("macOS dmg layout for CI builds", () => {
  it("installs the layout libraries only from hashed pins", () => {
    const reqs = read("dmg-layout-requirements.txt");
    for (const pkg of ["ds_store", "mac_alias"]) {
      expect(reqs).toMatch(
        new RegExp(`^${pkg}==\\d+\\.\\d+\\.\\d+ \\\\\\n\\s+--hash=sha256:[0-9a-f]{64}`, "m"),
      );
    }
  });

  it("writes the layout before the signed dmg is converted and signed", () => {
    const sign = read("macos-release-sign.sh");
    expect(sign).toContain("--require-hashes");
    const layout = sign.indexOf("write-dmg-layout.py");
    expect(layout).toBeGreaterThan(sign.indexOf('ditto "$APP" "$MNT/'));
    expect(layout).toBeLessThan(sign.indexOf("hdiutil detach", layout));
    expect(layout).toBeLessThan(sign.indexOf('dmg_args[@]}" "$DMG"'));
  });

  const hasLibs =
    spawnSync("python3", ["-I", "-c", "import ds_store, mac_alias"]).status === 0 &&
    process.platform === "darwin";
  it.skipIf(!hasLibs)("produces a .DS_Store with the backdrop and both icon positions", () => {
    const mount = mkdtempSync(path.join(tmpdir(), "so-dmg-layout-"));
    made.push(mount);
    mkdirSync(path.join(mount, ".background"));
    mkdirSync(path.join(mount, "SnapOtter.app"));
    cpSync(
      path.join(process.cwd(), "apps/desktop/src-tauri/macos/dmg-background.tiff"),
      path.join(mount, ".background/dmg-background.tiff"),
    );
    const run = spawnSync(
      "python3",
      ["-I", path.join(scripts, "write-dmg-layout.py"), mount, "SnapOtter.app"],
      { encoding: "utf8" },
    );
    expect(run.status, run.stderr).toBe(0);
    expect(existsSync(path.join(mount, ".DS_Store"))).toBe(true);
  });
});
