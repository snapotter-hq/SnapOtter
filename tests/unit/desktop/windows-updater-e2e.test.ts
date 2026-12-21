import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const root = process.cwd();
const windows = path.join(root, "apps/desktop/e2e/windows");
const releaseLib = await import(
  pathToFileURL(path.join(root, "scripts/desktop/desktop-release.mjs")).href
);
const fixtureLib = await import(pathToFileURL(path.join(windows, "update-fixture.mjs")).href);

const made: string[] = [];
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("Windows updater fixture", () => {
  it("picks the next patch and the version just below the installed one", () => {
    expect(fixtureLib.nextVersion("2.4.0")).toBe("2.4.1");
    expect(fixtureLib.nextVersion("2.4.9")).toBe("2.4.10");
    expect(fixtureLib.downgradeVersion("2.4.0")).toBe("2.3.9");
    expect(fixtureLib.downgradeVersion("2.4.1")).toBe("2.4.0");
    expect(() => fixtureLib.nextVersion("2.4")).toThrow(/MAJOR\.MINOR\.PATCH/u);
  });

  it("builds good, tampered and downgrade fixtures with throwaway-key signatures", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "so-updater-fixture-"));
    made.push(dir);
    const installer = path.join(dir, "installer.exe");
    writeFileSync(installer, "fleet-test installer bytes\n");
    const out = fixtureLib.buildUpdateFixture({
      repo: root,
      dir: path.join(dir, "fixture"),
      installer,
      currentVersion: "2.4.0",
      port: 18499,
    });
    expect(out.nextVersion).toBe("2.4.1");
    expect(out.downgradeVersion).toBe("2.3.9");
    expect(out.publicKey.length).toBeGreaterThan(40);

    const first = fixtureLib.compareVersions(out.downgradeVersion, "2.4.0");
    expect(first).toBeLessThan(0);
    const second = fixtureLib.compareVersions(out.nextVersion, "2.4.0");
    expect(second).toBeGreaterThan(0);

    const readLatest = (name: string) =>
      JSON.parse(readFileSync(path.join(out.dir, name, "latest.json"), "utf8"));
    const good = readLatest("good");
    const tamper = readLatest("tamper");
    const downgrade = readLatest("downgrade");
    const goodName = "SnapOtter-Setup-2.4.1.exe";
    expect(good.version).toBe("2.4.1");
    expect(good.platforms["windows-x86_64-nsis"]).toEqual({
      url: `http://127.0.0.1:18499/good/${goodName}`,
      signature: good.platforms["windows-x86_64"].signature,
    });
    expect(tamper.version).toBe("2.4.1");
    expect(tamper.platforms["windows-x86_64-nsis"].url).toBe(
      `http://127.0.0.1:18499/tamper/${goodName}`,
    );
    expect(tamper.platforms["windows-x86_64-nsis"].signature).toBe(
      good.platforms["windows-x86_64-nsis"].signature,
    );
    expect(downgrade.version).toBe("2.3.9");
    expect(downgrade.platforms["windows-x86_64-nsis"].url).toBe(
      "http://127.0.0.1:18499/downgrade/SnapOtter-Setup-2.3.9.exe",
    );

    const goodFile = path.join(out.dir, "good", goodName);
    const tamperFile = path.join(out.dir, "tamper", goodName);
    const downgradeFile = path.join(out.dir, "downgrade", "SnapOtter-Setup-2.3.9.exe");
    expect(readFileSync(tamperFile).equals(readFileSync(goodFile))).toBe(false);
    expect(fixtureLib.contentKey(tamperFile)).not.toBe(fixtureLib.contentKey(goodFile));

    expect(() => releaseLib.verifyFiles([goodFile], [out.publicKey], "2.4.1")).not.toThrow();
    expect(() => releaseLib.verifyFiles([tamperFile], [out.publicKey], "2.4.1")).toThrow(
      /does not match/u,
    );
    expect(() => releaseLib.verifyFiles([downgradeFile], [out.publicKey], "2.3.9")).not.toThrow();
    expect(() => releaseLib.verifyFiles([goodFile], [out.publicKey], "2.4.2")).toThrow(
      /signed for version 2\.4\.1/u,
    );
  });
});

describe("Windows updater acceptance wiring", () => {
  const read = (name: string) => readFileSync(path.join(windows, name), "utf8");

  it("adds an updater phase gated on the fleet-test build marker", () => {
    const acceptance = read("acceptance.mjs");
    expect(acceptance).toMatch(/async function updater\(/u);
    expect(acceptance).toMatch(/^\s*updater,$/mu);
    expect(acceptance).toContain("fleet_marker");
    expect(acceptance).toContain("SNAPOTTER_TEST_UPDATE_ENDPOINT");
    expect(acceptance).toContain("SNAPOTTER_TEST_UPDATE_PUBKEY");
    expect(acceptance).toContain("update-fixture.mjs");
  });

  it("runs the updater phase in the default acceptance sequence", () => {
    expect(read("run-acceptance.sh")).toMatch(/DEFAULT_PHASES="[^"]*\bupdater\b/u);
  });

  it("ships the fixture server and dialog helpers and reports the exe version", () => {
    for (const script of [
      "ps/serve-update.ps1",
      "ps/stop-update-server.ps1",
      "ps/click-update-dialog.ps1",
      "ps/exe-version.ps1",
    ]) {
      expect(existsSync(path.join(windows, script)), script).toBe(true);
    }
    expect(read("ps/state.ps1")).toContain("exe_version");
  });

  it("lets windows-fleet.sh build a fleet installer at another app version", () => {
    const fleet = readFileSync(path.join(root, "apps/desktop/scripts/windows-fleet.sh"), "utf8");
    expect(fleet).toMatch(/--version/u);
    expect(fleet).toMatch(/tauri\.conf\.json/u);
  });
});
