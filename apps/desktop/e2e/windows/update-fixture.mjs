// Throwaway-key update fixtures for the Windows fleet acceptance run
// (apps/desktop/e2e/windows/acceptance.mjs, phase `updater`) and the Linux
// one (apps/desktop/e2e/linux/updater.mjs). Every run signs
// the next-version installer with a fresh keypair, so the installed fleet-test
// build can only trust it through SNAPOTTER_TEST_UPDATE_PUBKEY.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { verifyFiles } from "../../../../scripts/desktop/desktop-release.mjs";

/** What the updater downloads on each platform, and its latest.json keys (desktop-release.mjs). */
export const WINDOWS_TARGET = {
  fileName: (version) => `SnapOtter-Setup-${version}.exe`,
  platforms: ["windows-x86_64-nsis", "windows-x86_64"],
};
export const APPIMAGE_TARGET = {
  fileName: (version) => `SnapOtter-${version}.AppImage`,
  platforms: ["linux-x86_64-appimage", "linux-x86_64"],
};

const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/u;

function parseVersion(version) {
  const match = SEMVER.exec(version);
  if (!match) throw new Error(`not MAJOR.MINOR.PATCH: ${version}`);
  return match.slice(1).map(Number);
}

export function compareVersions(a, b) {
  const [x, y] = [parseVersion(a), parseVersion(b)];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}

export function nextVersion(version) {
  const [major, minor, patch] = parseVersion(version);
  return `${major}.${minor}.${patch + 1}`;
}

/** A version strictly below `version`, in the same spirit as 2.3.9 for 2.4.0. */
export function downgradeVersion(version) {
  const [major, minor, patch] = parseVersion(version);
  if (patch > 0) return `${major}.${minor}.${patch - 1}`;
  if (minor > 0) return `${major}.${minor - 1}.9`;
  if (major > 0) return `${major - 1}.9.9`;
  throw new Error(`no lower release version for ${version}`);
}

export function contentKey(file) {
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

function signerBinary(repo) {
  const bin = path.join(repo, "apps/desktop/node_modules/.bin/tauri");
  if (!existsSync(bin)) {
    throw new Error(`missing Tauri signer at ${bin}; run pnpm install first`);
  }
  return bin;
}

function signerEnv(extra = {}) {
  const env = { ...process.env };
  // The CLI picks the key from the path or the inline value; keep only the path.
  delete env.TAURI_SIGNING_PRIVATE_KEY;
  return { ...env, CI: "true", ...extra };
}

function runTauri(bin, args, env) {
  const child = spawnSync(bin, args, {
    encoding: "utf8",
    env: signerEnv(env),
  });
  if (child.error) throw child.error;
  if (child.status !== 0) {
    const out = `${child.stdout ?? ""}${child.stderr ?? ""}`.trim();
    throw new Error(`tauri ${args.join(" ")} failed (${child.status}): ${out}`);
  }
  return child;
}

function signInstaller(bin, keyPath, file, version) {
  rmSync(`${file}.sig`, { force: true });
  runTauri(bin, ["signer", "sign", "--app-version", version, file], {
    TAURI_SIGNING_PRIVATE_KEY_PATH: keyPath,
    TAURI_SIGNING_PRIVATE_KEY_PASSWORD: "",
  });
  const signature = readFileSync(`${file}.sig`, "utf8").trim();
  if (!signature) throw new Error(`the signer wrote no signature for ${file}`);
  return signature;
}

function latestJson({ target, version, url, signature, notes, pubDate }) {
  const platform = { url, signature };
  return {
    version,
    pub_date: pubDate,
    notes,
    platforms: Object.fromEntries(target.platforms.map((key) => [key, platform])),
  };
}

/**
 * Writes good/, tamper/ and downgrade/ fixture directories:
 *   good:       next version with a valid signature and installer
 *   tamper:     same next version, signature, and a byte-changed installer
 *   downgrade:  lower version with a valid signature for that version
 * Returns the throwaway public key and each case's endpoint.
 */
export function buildUpdateFixture({
  repo,
  dir,
  installer,
  currentVersion,
  port,
  target = WINDOWS_TARGET,
  pubDate = new Date().toISOString().replace(/\.\d{3}Z$/u, "Z"),
}) {
  if (!existsSync(installer)) throw new Error(`missing installer to update with: ${installer}`);
  if (!Number.isInteger(port) || port <= 0) throw new Error(`bad fixture port: ${port}`);
  const next = nextVersion(currentVersion);
  const lower = downgradeVersion(currentVersion);
  const bin = signerBinary(repo);

  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const keyPath = path.join(dir, "test.key");
  runTauri(bin, ["signer", "generate", "--ci", "--force", "--write-keys", keyPath, "-p", ""]);
  const publicKey = readFileSync(`${keyPath}.pub`, "utf8").trim();
  if (!publicKey) throw new Error("the signer wrote no public key");

  const goodDir = path.join(dir, "good");
  const tamperDir = path.join(dir, "tamper");
  const downgradeDir = path.join(dir, "downgrade");
  for (const sub of [goodDir, tamperDir, downgradeDir]) mkdirSync(sub, { recursive: true });

  const nextName = target.fileName(next);
  const lowerName = target.fileName(lower);
  const goodFile = path.join(goodDir, nextName);
  const downgradeFile = path.join(downgradeDir, lowerName);
  copyFileSync(installer, goodFile);
  copyFileSync(installer, downgradeFile);
  const nextSignature = signInstaller(bin, keyPath, goodFile, next);
  const lowerSignature = signInstaller(bin, keyPath, downgradeFile, lower);

  const tamperFile = path.join(tamperDir, nextName);
  copyFileSync(goodFile, tamperFile);
  const bytes = readFileSync(tamperFile);
  bytes[bytes.length - 1] ^= 0xff;
  writeFileSync(tamperFile, bytes);
  writeFileSync(`${tamperFile}.sig`, `${nextSignature}\n`);

  const base = `http://127.0.0.1:${port}`;
  const writeLatest = (sub, data) =>
    writeFileSync(path.join(dir, sub, "latest.json"), `${JSON.stringify(data, null, 2)}\n`);
  writeLatest(
    "good",
    latestJson({
      target,
      version: next,
      url: `${base}/good/${nextName}`,
      signature: nextSignature,
      notes: "accepted update",
      pubDate,
    }),
  );
  writeLatest(
    "tamper",
    latestJson({
      target,
      version: next,
      url: `${base}/tamper/${nextName}`,
      signature: nextSignature,
      notes: "tampered installer",
      pubDate,
    }),
  );
  writeLatest(
    "downgrade",
    latestJson({
      target,
      version: lower,
      url: `${base}/downgrade/${lowerName}`,
      signature: lowerSignature,
      notes: "downgrade refused before download",
      pubDate,
    }),
  );

  // Refuse a fixture that would not exercise the intended path on the laptop.
  verifyFiles([goodFile], [publicKey], next);
  verifyFiles([downgradeFile], [publicKey], lower);
  try {
    verifyFiles([tamperFile], [publicKey], next);
    throw new Error("the tampered fixture still matches its signature");
  } catch (error) {
    if (!/does not match/u.test(error.message)) throw error;
  }
  // Only the public fixture goes to the laptop; the throwaway private key
  // stays here and is not needed after signing.
  rmSync(keyPath, { force: true });
  rmSync(`${keyPath}.pub`, { force: true });

  return {
    dir,
    publicKey,
    currentVersion,
    nextVersion: next,
    downgradeVersion: lower,
    base,
    endpoints: {
      good: `${base}/good/latest.json`,
      tamper: `${base}/tamper/latest.json`,
      downgrade: `${base}/downgrade/latest.json`,
    },
    files: {
      next: nextName,
      downgrade: lowerName,
    },
  };
}
