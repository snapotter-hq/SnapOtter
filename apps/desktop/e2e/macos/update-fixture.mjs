// Throwaway-key update fixtures for the macOS fleet acceptance run
// (acceptance.py, phase `updater`). The updater bundle is the .app out of a
// --fleet .dmg built at a higher version, packed the way the release does it
// (macos-release-sign.sh), so an accepted update really changes the version.
//
//   node update-fixture.mjs <next version .dmg> <out dir> <port>
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { verifyFiles } from "../../../../scripts/desktop/desktop-release.mjs";
import {
  downgradeVersion,
  nextVersion,
  runTauri,
  signerBinary,
  signFile,
} from "../windows/update-fixture.mjs";

function newKey(bin, dir, name) {
  const keyPath = path.join(dir, name);
  runTauri(bin, ["signer", "generate", "--ci", "--force", "--write-keys", keyPath, "-p", ""]);
  return { keyPath, publicKey: readFileSync(`${keyPath}.pub`, "utf8").trim() };
}

/**
 * Writes one folder per case, each with a latest.json and what it points at:
 *   good       the new version, validly signed
 *   tamper     the same signature over a bundle with one byte changed
 *   foreign    the new version signed by a key the app doesn't trust
 *   relabel    a valid signature for the new version, announced as a later one
 *   downgrade  a validly signed version below the installed one
 */
export function buildMacUpdateFixture({ repo, dir, bundle, version, installedVersion, port }) {
  const bin = signerBinary(repo);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const keys = mkdtempSync(path.join(tmpdir(), "so-mac-update-keys-"));
  try {
    const trusted = newKey(bin, keys, "trusted.key");
    const other = newKey(bin, keys, "other.key");
    const base = `http://127.0.0.1:${port}`;
    const place = (name, v) => {
      const sub = path.join(dir, name);
      mkdirSync(sub, { recursive: true });
      const file = path.join(sub, `SnapOtter_${v}_aarch64.app.tar.gz`);
      copyFileSync(bundle, file);
      return file;
    };
    const announce = (name, file, signature, v) => {
      const platform = { url: `${base}/${name}/${path.basename(file)}`, signature };
      const latest = {
        version: v,
        pub_date: new Date().toISOString().replace(/\.\d{3}Z$/u, "Z"),
        notes: name,
        platforms: { "darwin-aarch64-app": platform, "darwin-aarch64": platform },
      };
      writeFileSync(path.join(dir, name, "latest.json"), `${JSON.stringify(latest, null, 2)}\n`);
    };

    const good = place("good", version);
    const goodSignature = signFile(bin, trusted.keyPath, good, version);
    announce("good", good, goodSignature, version);
    verifyFiles([good], [trusted.publicKey], version);

    const tamper = place("tamper", version);
    const bytes = readFileSync(tamper);
    bytes[bytes.length - 1] ^= 0xff;
    writeFileSync(tamper, bytes);
    announce("tamper", tamper, goodSignature, version);

    const foreign = place("foreign", version);
    announce("foreign", foreign, signFile(bin, other.keyPath, foreign, version), version);

    announce("relabel", place("relabel", version), goodSignature, nextVersion(version));

    const lower = downgradeVersion(installedVersion);
    const downgrade = place("downgrade", lower);
    announce("downgrade", downgrade, signFile(bin, trusted.keyPath, downgrade, lower), lower);

    const info = { publicKey: trusted.publicKey, version, base };
    writeFileSync(path.join(dir, "fixture.json"), `${JSON.stringify(info, null, 2)}\n`);
    return info;
  } finally {
    // Signing is done; only the public half is needed from here on.
    rmSync(keys, { recursive: true, force: true });
  }
}

function run(cmd, args, options = {}) {
  const r = spawnSync(cmd, args, { encoding: "utf8", ...options });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(`${cmd} failed (${r.status}): ${r.stderr}`);
  return r.stdout.trim();
}

function main([dmg, out, port]) {
  if (!dmg || !out || !port) throw new Error("usage: update-fixture.mjs <.dmg> <out dir> <port>");
  const work = mkdtempSync(path.join(tmpdir(), "so-mac-update-"));
  const mount = path.join(work, "mnt");
  mkdirSync(mount);
  try {
    run("hdiutil", ["attach", "-nobrowse", "-readonly", "-mountpoint", mount, dmg]);
    const bundle = path.join(work, "SnapOtter.app.tar.gz");
    let version;
    try {
      version = run("/usr/libexec/PlistBuddy", [
        "-c",
        "Print :CFBundleShortVersionString",
        path.join(mount, "SnapOtter.app/Contents/Info.plist"),
      ]);
      run("tar", ["-C", mount, "-czf", bundle, "SnapOtter.app"], {
        env: { ...process.env, COPYFILE_DISABLE: "1" },
      });
    } finally {
      run("hdiutil", ["detach", mount]);
    }
    const repo = path.resolve(import.meta.dirname, "../../../..");
    // The version just below the new one stands in for the installed one.
    const installedVersion = downgradeVersion(version);
    const dir = path.resolve(out);
    buildMacUpdateFixture({ repo, dir, bundle, version, installedVersion, port: Number(port) });
    console.log(`update fixture for ${version} in ${dir}`);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main(process.argv.slice(2));
}
