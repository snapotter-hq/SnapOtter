import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { makeTestKey, signTauri } from "../helpers/minisign.js";

const root = process.cwd();
const CLI = path.join(root, "scripts/desktop/desktop-release.mjs");
const lib = await import(pathToFileURL(CLI).href);

const made: string[] = [];
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function signedRelease() {
  const key = makeTestKey();
  const dir = mkdtempSync(path.join(tmpdir(), "so-windows-updater-"));
  made.push(dir);
  const version = "2.4.1";
  const files = lib.releaseFiles(version);
  for (const name of Object.values(files) as string[]) {
    writeFileSync(path.join(dir, name), `bytes of ${name}\n`);
  }
  for (const role of lib.SIGNED_ROLES as string[]) {
    const name = files[role];
    const bytes = readFileSync(path.join(dir, name));
    const signature = signTauri(bytes, key, {
      comment: `timestamp:1797690000\tfile:${name}\tversion:${version}`,
    });
    writeFileSync(path.join(dir, `${name}.sig`), signature);
  }
  return { key, dir, version, files };
}

function cli(args: string[]) {
  return spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8" });
}

describe("Windows updater signatures", () => {
  it("signs the installer, builds latest.json with it, and refuses a tampered update", async () => {
    const { key, dir, version, files } = signedRelease();
    const result = await lib.assemble({
      dir,
      version,
      target: "staging",
      pubDate: "2026-12-20T00:00:00Z",
    });
    expect(result.signed).toBe(true);
    const latest = JSON.parse(readFileSync(path.join(dir, "latest.json"), "utf8"));
    for (const target of ["windows-x86_64-nsis", "windows-x86_64"]) {
      expect(latest.platforms[target]).toEqual({
        url: `https://dl.snapotter.com/staging/desktop/${version}/${files.windows}`,
        signature: readFileSync(path.join(dir, `${files.windows}.sig`), "utf8").trim(),
        size: statSync(path.join(dir, files.windows)).size,
      });
    }
    const installer = path.join(dir, files.windows);
    const ok = cli(["verify", "--pubkey", key.publicKey, "--app-version", version, installer]);
    expect(ok.status, ok.stderr).toBe(0);
    expect(ok.stdout).toContain(`${files.windows}: signed by`);

    // An update signed for another version is refused by requireSignedVersion.
    const other = cli(["verify", "--pubkey", key.publicKey, "--app-version", "2.4.2", installer]);
    expect(other.status).toBe(1);
    expect(other.stderr).toContain(`signed for version ${version}, not 2.4.2`);

    // A tampered installer no longer matches the .sig the updater would verify.
    writeFileSync(installer, `${readFileSync(installer, "utf8")}tampered`);
    const bad = cli(["verify", "--pubkey", key.publicKey, "--app-version", version, installer]);
    expect(bad.status).toBe(1);
    expect(bad.stderr).toMatch(/does not match/);
  });

  it("rejects a latest.json signed by a key the shell does not trust", () => {
    const trusted = makeTestKey();
    const stranger = makeTestKey();
    const dir = mkdtempSync(path.join(tmpdir(), "so-windows-updater-latest-"));
    made.push(dir);
    const latest = path.join(dir, "latest.json");
    writeFileSync(latest, '{"version":"2.4.1"}\n');
    writeFileSync(`${latest}.sig`, signTauri(readFileSync(latest), stranger));
    const bad = cli(["verify", "--pubkey", trusted.publicKey, latest]);
    expect(bad.status).toBe(1);
    expect(bad.stderr).toContain("signed by unknown key");
    writeFileSync(`${latest}.sig`, signTauri(readFileSync(latest), trusted));
    expect(cli(["verify", "--pubkey", trusted.publicKey, latest]).status).toBe(0);
  });
});
