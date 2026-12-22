import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const root = process.cwd();
const CLI = path.join(root, "scripts/desktop/desktop-release.mjs");
const lib = await import(pathToFileURL(CLI).href);

const made: string[] = [];
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function releaseDir(version: string, { sign = false } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), "so-desktop-release-"));
  made.push(dir);
  for (const name of Object.values(lib.releaseFiles(version)) as string[]) {
    writeFileSync(path.join(dir, name), `bytes of ${name}`);
  }
  if (sign) {
    const files = lib.releaseFiles(version);
    for (const role of lib.SIGNED_ROLES as string[]) {
      writeFileSync(path.join(dir, `${files[role]}.sig`), `sig-${role}\n`);
    }
  }
  return dir;
}

function signEnv(keys: string) {
  return {
    ...process.env,
    CI: "true",
    TAURI_SIGNING_PRIVATE_KEY_PATH: path.join(keys, "a.key"),
    TAURI_SIGNING_PRIVATE_KEY_PASSWORD: "",
  };
}

function cli(args: string[], input?: string) {
  return spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", input });
}

describe("desktop-release.mjs", () => {
  it("uses the owner's installer names, with no arch suffix", () => {
    expect(lib.releaseFiles("2.4.0")).toEqual({
      windows: "SnapOtter-Setup-2.4.0.exe",
      macos: "SnapOtter-2.4.0.dmg",
      appimage: "SnapOtter-2.4.0.AppImage",
      deb: "snapotter_2.4.0_amd64.deb",
      macosUpdater: "SnapOtter_2.4.0_aarch64.app.tar.gz",
    });
    expect(() => lib.releaseFiles("2.4")).toThrow(/MAJOR\.MINOR\.PATCH/);
    expect(() => lib.releaseFiles("v2.4.0")).toThrow();
  });

  it("keeps staging out of the production tree", () => {
    expect(lib.bucketPrefix("production")).toBe("");
    expect(lib.bucketPrefix("staging")).toBe("staging/");
    expect(lib.baseUrl("production")).toBe("https://dl.snapotter.com");
    expect(lib.baseUrl("staging")).toBe("https://dl.snapotter.com/staging");
    expect(() => lib.bucketPrefix("none")).toThrow();
  });

  it("aliases each installer under latest/", () => {
    expect(lib.aliases("2.4.0")).toEqual([
      ["SnapOtter-Setup-2.4.0.exe", "latest/SnapOtter-Setup.exe"],
      ["SnapOtter-2.4.0.dmg", "latest/SnapOtter.dmg"],
      ["SnapOtter-2.4.0.AppImage", "latest/SnapOtter.AppImage"],
      ["snapotter_2.4.0_amd64.deb", "latest/snapotter_amd64.deb"],
    ]);
  });

  it("prunes all but the newest versions, never the one being published or a stranger", () => {
    const stored = ["2.3.0", "2.10.0", "2.4.0", "2.9.1", "notes", "2.4.0-rc1"];
    expect(lib.versionsToPrune(stored, 3, "2.10.0")).toEqual(["2.3.0"]);
    // Republishing an older version keeps it and the newest ones.
    expect(lib.versionsToPrune(stored, 2, "2.3.0")).toEqual(["2.9.1", "2.4.0"]);
    expect(lib.versionsToPrune(["2.4.0"], 1, "2.4.0")).toEqual([]);
    expect(() => lib.versionsToPrune(stored, 0, "2.4.0")).toThrow(/keep/);
  });

  it("writes SHA256SUMS and an unsigned latest.json with no updater entries", async () => {
    const dir = releaseDir("2.4.0");
    const result = await lib.assemble({
      dir,
      version: "2.4.0",
      target: "production",
      pubDate: "2026-12-01T00:00:00Z",
    });
    expect(result).toEqual({ signed: false, files: 5 });
    const sums = readFileSync(path.join(dir, "SHA256SUMS"), "utf8").trim().split("\n");
    expect(sums).toHaveLength(5);
    const check = spawnSync("sh", ["-c", "shasum -a 256 -c SHA256SUMS"], { cwd: dir });
    expect(check.status).toBe(0);
    const latest = JSON.parse(readFileSync(path.join(dir, "latest.json"), "utf8"));
    expect(latest.version).toBe("2.4.0");
    expect(latest.platforms).toBeUndefined();
    expect(latest.downloads.windows).toMatchObject({
      file: "SnapOtter-Setup-2.4.0.exe",
      url: "https://dl.snapotter.com/desktop/2.4.0/SnapOtter-Setup-2.4.0.exe",
      alias: "https://dl.snapotter.com/latest/SnapOtter-Setup.exe",
    });
    expect(latest.downloads.sha256sums_minisig).toBe(
      "https://dl.snapotter.com/desktop/2.4.0/SHA256SUMS.minisig",
    );
  });

  it("adds the updater's platforms when every updater bundle is signed", async () => {
    const dir = releaseDir("2.4.0", { sign: true });
    const result = await lib.assemble({
      dir,
      version: "2.4.0",
      target: "staging",
      pubDate: "2026-12-01T00:00:00Z",
    });
    expect(result.signed).toBe(true);
    const latest = JSON.parse(readFileSync(path.join(dir, "latest.json"), "utf8"));
    expect(Object.keys(latest.platforms)).toEqual([
      "windows-x86_64-nsis",
      "windows-x86_64",
      "darwin-aarch64-app",
      "darwin-aarch64",
      "linux-x86_64-appimage",
      "linux-x86_64-deb",
      "linux-x86_64",
    ]);
    expect(latest.platforms["darwin-aarch64"]).toEqual({
      url: "https://dl.snapotter.com/staging/desktop/2.4.0/SnapOtter_2.4.0_aarch64.app.tar.gz",
      signature: "sig-macosUpdater",
      // The app shows it before the download; the updater ignores it.
      size: "bytes of SnapOtter_2.4.0_aarch64.app.tar.gz".length,
    });
    expect(latest.platforms["linux-x86_64-deb"].signature).toBe("sig-deb");
  });

  it("says how big the runtime is for each OS, and keeps that when signing assembles again", async () => {
    const dir = releaseDir("2.4.0", { sign: true });
    const manifest = path.join(dir, "..", `${path.basename(dir)}-runtime.json`);
    made.push(manifest);
    writeFileSync(
      manifest,
      JSON.stringify({
        runtime_version: "2.4.0-r1",
        artifacts: [
          { platform: "linux-amd64", role: "rootfs-tar", size: 10 },
          { platform: "linux-amd64", role: "rootfs-vhdx", size: 20 },
          { platform: "macos-arm64", role: "rootfs-ext4", size: 30 },
          { platform: "macos-arm64", role: "kernel", size: 4 },
        ],
      }),
    );
    const args = ["assemble", "--dir", dir, "--version", "2.4.0", "--target", "production"];
    const read = () => JSON.parse(readFileSync(path.join(dir, "latest.json"), "utf8"));
    expect(cli(args).status).toBe(0);
    expect(read().runtime).toBeUndefined();
    const run = cli([...args, "--runtime-manifest", manifest]);
    expect(run.status, run.stderr).toBe(0);
    const runtime = { version: "2.4.0-r1", sizes: { windows: 20, linux: 10, macos: 34 } };
    expect(read().runtime).toEqual(runtime);
    expect(cli(args).status).toBe(0);
    expect(read().runtime).toEqual(runtime);
    expect(() =>
      lib.runtimeSizes({ runtime_version: "x", artifacts: [{ platform: "linux-amd64" }] }),
    ).toThrow(/no download for windows/);
  });

  it("refuses a release where only some updater bundles are signed", async () => {
    const dir = releaseDir("2.4.0", { sign: true });
    rmSync(path.join(dir, "snapotter_2.4.0_amd64.deb.sig"));
    await expect(
      lib.assemble({ dir, version: "2.4.0", target: "production", pubDate: "x" }),
    ).rejects.toThrow(/snapotter_2\.4\.0_amd64\.deb/);
  });

  it("refuses a release with a file missing", async () => {
    const dir = releaseDir("2.4.0");
    rmSync(path.join(dir, "SnapOtter-2.4.0.dmg"));
    await expect(
      lib.assemble({ dir, version: "2.4.0", target: "production", pubDate: "x" }),
    ).rejects.toThrow(/SnapOtter-2\.4\.0\.dmg/);
  });

  const claimed = (...versions: string[]) => versions.map((v) => `desktop/${v}/SHA256SUMS`);

  it("never lets production go backwards or take a pulled number again", () => {
    const refusal = (version: string, live: string | null, keys: string[]) =>
      lib.publishRefusal({ version, live, keys });
    expect(refusal("2.4.0", null, [])).toBeNull();
    // 2.10 is higher than 2.9, and a version that never went live still counts.
    expect(refusal("2.10.0", "2.8.0", claimed("2.8.0", "2.9.0"))).toBeNull();
    expect(refusal("2.8.1", "2.8.0", claimed("2.8.0", "2.9.0"))).toContain("2.9.0 is already");
    expect(refusal("2.7.0", "2.8.0", [])).toContain("2.8.0 is already published");
    // Finishing a run that stopped after the switch.
    expect(refusal("2.8.0", "2.8.0", claimed("2.8.0"))).toBeNull();
    expect(refusal("2.8.0", null, [...claimed("2.8.0"), "desktop/2.8.0/PULLED"])).toContain(
      "2.8.0 was pulled",
    );
  });

  it("goes back only to a release that was live and wasn't pulled", () => {
    const released = (v: string) => [...claimed(v), `desktop/${v}/latest.json`];
    const keys = [
      ...released("2.4.0"),
      ...released("2.5.0"),
      "desktop/2.5.0/PULLED",
      ...claimed("2.6.0"),
      ...released("2.7.0"),
      ...released("2.8.0"),
    ];
    expect(lib.previousRelease("2.7.0", keys)).toBe("2.4.0");
    expect(lib.previousRelease("2.4.0", keys)).toBeNull();
    // latest.json.sig alone means the switch never happened.
    expect(lib.previousRelease("2.9.0", ["desktop/2.8.0/latest.json.sig"])).toBeNull();
  });

  it("reads released versions from tags and hashes from SHA256SUMS", async () => {
    const live = await import(
      pathToFileURL(path.join(root, "scripts/desktop/live-check.mjs")).href
    );
    const tag = (name: string) => `${"0".repeat(40)}\trefs/tags/${name}\n`;
    expect(
      live.taggedVersions(
        ["desktop-v2.10.0", "desktop-v2.9.0", "desktop-v2.9.0^{}", "v3.0.0", "desktop-v2.11.0-rc1"]
          .map(tag)
          .join(""),
      ),
    ).toEqual(["2.9.0", "2.10.0"]);
    const hash = "a".repeat(64);
    expect(live.parseSums(`${hash}  x.dmg\n`)).toEqual({ "x.dmg": hash });
    expect(() => live.parseSums(`${hash} x.dmg`)).toThrow(/not a SHA256SUMS line/);
  });

  it("runs from the command line", () => {
    const prune = cli(
      ["prune", "--version", "2.5.0", "--keep", "2"],
      [
        "desktop/2.3.0/SHA256SUMS",
        "desktop/2.4.0/SHA256SUMS",
        "desktop/2.4.0/latest.json",
        "desktop/2.5.0/SHA256SUMS",
        "desktop/2.2.0/PULLED",
      ].join("\n"),
    );
    expect(prune.status).toBe(0);
    expect(prune.stdout).toBe("2.3.0\n");
    const names = cli(["aliases", "--version", "2.5.0"]);
    expect(names.stdout.split("\n")[0]).toBe(
      "SnapOtter-Setup-2.5.0.exe latest/SnapOtter-Setup.exe",
    );
    expect(cli(["nope"]).status).toBe(2);
  });

  it("checks the version against all three of the app's version fields", () => {
    const versions = lib.appVersions(root);
    const current = versions["tauri.conf.json"];
    expect(versions).toEqual({
      "tauri.conf.json": current,
      "package.json": current,
      "Cargo.toml": current,
    });
    expect(cli(["check-version", "--version", current]).status).toBe(0);
    const wrong = cli(["check-version", "--version", "9.9.9"]);
    expect(wrong.status).toBe(1);
    expect(wrong.stderr).toContain(`tauri.conf.json says ${current}, not 9.9.9`);
  });

  it("verifies Tauri signatures against the trusted keys and rejects others", () => {
    const keys = mkdtempSync(path.join(tmpdir(), "so-desktop-release-keys-"));
    made.push(keys);
    const gen = (name: string) =>
      spawnSync(
        "npx",
        [
          "--yes",
          "@tauri-apps/cli@2.12.4",
          "signer",
          "generate",
          "--ci",
          "--force",
          "--write-keys",
          path.join(keys, name),
        ],
        { encoding: "utf8", env: { ...process.env, CI: "true" } },
      );
    expect(gen("a.key").status).toBe(0);
    expect(gen("b.key").status).toBe(0);
    const file = path.join(keys, "SHA256SUMS");
    writeFileSync(file, "abc  x\n");
    const sign = spawnSync("npx", ["--yes", "@tauri-apps/cli@2.12.4", "signer", "sign", file], {
      encoding: "utf8",
      env: signEnv(keys),
    });
    expect(sign.status, sign.stderr).toBe(0);
    const pub = (name: string) => readFileSync(path.join(keys, `${name}.key.pub`), "utf8").trim();
    const ok = cli(["verify", "--pubkey", pub("b"), "--pubkey", pub("a"), file]);
    expect(ok.status, ok.stderr).toBe(0);
    expect(ok.stdout).toMatch(/^SHA256SUMS: signed by [0-9a-f]{16}$/m);
    expect(cli(["verify", "--pubkey", pub("b"), file]).status).toBe(1);

    // Unbound, so the updater (requireSignedVersion) would refuse it.
    const unbound = cli(["verify", "--pubkey", pub("a"), "--app-version", "2.4.0", file]);
    expect(unbound.status).toBe(1);
    expect(unbound.stderr).toContain("signed for version (none), not 2.4.0");
    const bind = spawnSync(
      "npx",
      ["--yes", "@tauri-apps/cli@2.12.4", "signer", "sign", "--app-version", "2.4.0", file],
      { encoding: "utf8", env: signEnv(keys) },
    );
    expect(bind.status, bind.stderr).toBe(0);
    const bound = cli(["verify", "--pubkey", pub("a"), "--app-version", "2.4.0", file]);
    expect(bound.status, bound.stderr).toBe(0);
    const other = cli(["verify", "--pubkey", pub("a"), "--app-version", "2.4.1", file]);
    expect(other.status).toBe(1);
    expect(other.stderr).toContain("signed for version 2.4.0, not 2.4.1");

    writeFileSync(file, "tampered\n");
    expect(cli(["verify", "--pubkey", pub("a"), file]).status).toBe(1);
  }, 120_000);

  it("reads the signed version out of a trusted comment", () => {
    expect(lib.signedVersion("timestamp:1\tfile:a.exe\tversion:2.4.0")).toBe("2.4.0");
    expect(lib.signedVersion("timestamp:1\tfile:a.exe")).toBe(null);
    expect(lib.signedVersion("timestamp:1\tfile:version:9.9.9")).toBe(null);
  });
});
