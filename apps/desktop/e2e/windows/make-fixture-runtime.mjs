#!/usr/bin/env node
// Builds the throwaway signed runtime that run-firstrun-failures.sh serves,
// with a fresh minisign key from Tauri's signer (never a release key):
//   node make-fixture-runtime.mjs --out <dir> --tauri <cli> [--rv 0.0.0-r1]
// Writes <out>/<mode>/<rv>/ for good, drop-once, corrupt-once,
// truncated-once and lowdisk, plus <out>/test-public-key.txt. The runtime
// archive unpacks cleanly and then exits at once (image-env says "exit 1"),
// so a completed download installs and fails the boot quickly instead of
// waiting for a real API.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import zlib from "node:zlib";

const { values } = parseArgs({
  options: {
    out: { type: "string" },
    tauri: { type: "string" },
    rv: { type: "string", default: "0.0.0-r1" },
  },
});
if (!values.out || !values.tauri) {
  console.error("usage: make-fixture-runtime.mjs --out <dir> --tauri <cli> [--rv 0.0.0-r1]");
  process.exit(2);
}
const out = path.resolve(values.out);
const rv = values.rv;

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

// tar entry: 512-byte ustar header plus the content padded to 512 bytes.
function tarHeader(name, size, mode, type) {
  const header = Buffer.alloc(512);
  header.write(name, 0, 100, "utf8");
  header.write(`${mode.toString(8).padStart(7, "0")}\0`, 100, 8, "ascii");
  header.write("0000000\0", 108, 8, "ascii");
  header.write("0000000\0", 116, 8, "ascii");
  header.write(`${size.toString(8).padStart(11, "0")}\0`, 124, 12, "ascii");
  header.write(
    `${Math.floor(Date.now() / 1000)
      .toString(8)
      .padStart(11, "0")}\0`,
    136,
    12,
    "ascii",
  );
  header.write("        ", 148, 8, "ascii");
  header.write(type, 156, 1, "ascii");
  header.write("ustar\0", 257, 6, "ascii");
  header.write("00", 263, 2, "ascii");
  let sum = 0;
  for (const byte of header) sum += byte;
  header.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148, 8, "ascii");
  return header;
}
function tarEntry(name, mode, content, type = "0") {
  const body = Buffer.from(content);
  const padded = Buffer.alloc(Math.ceil(body.length / 512) * 512);
  body.copy(padded);
  return Buffer.concat([tarHeader(name, body.length, mode, type), padded]);
}
// Deterministic pseudo-random bytes so the archive is big enough to resume
// but compresses poorly, keeping the download instant on loopback.
const blob = Buffer.alloc(8 * 1024 * 1024);
let seed = 0x9e3779b9;
for (let i = 0; i < blob.length; i++) {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  blob[i] = seed & 0xff;
}
const tar = Buffer.concat([
  tarEntry("etc/", 0o755, "", "5"),
  tarEntry("etc/snapotter/", 0o755, "", "5"),
  tarEntry("etc/snapotter/image-env", 0o644, "exit 1\n"),
  tarEntry("etc/snapotter/runtime-version", 0o644, `${rv}\n`),
  tarEntry("data/", 0o755, "", "5"),
  tarEntry("data/blob.bin", 0o644, blob),
  Buffer.alloc(1024),
]);
const archive = zlib.zstdCompressSync(tar, {
  params: { [zlib.constants.ZSTD_c_compressionLevel]: 1 },
});
const sha = createHash("sha256").update(archive).digest("hex");
const artifact = `snapotter-runtime-${rv}-linux-amd64.tar.zst`;
const digest = (c) => `sha256:${c.repeat(64)}`;

function manifest({ installedBytes, unpackedSize = tar.length }) {
  return `${JSON.stringify(
    {
      schema: 1,
      runtime_version: rv,
      image_version: rv.split("-")[0],
      image: "local/snapotter-desktop-test",
      image_index_digest: digest("8"),
      pg_major: 17,
      min_shell_version: "0.1.0",
      built_at: "2026-11-12T03:00:00Z",
      source_revision: "0123456789abcdef0123456789abcdef01234567",
      artifacts: [
        {
          platform: "linux-amd64",
          role: "rootfs-tar",
          file: artifact,
          size: archive.length,
          sha256: sha,
          unpacked_size: unpackedSize,
          installed_bytes: installedBytes,
          image_digest: digest("9"),
        },
      ],
    },
    null,
    2,
  )}\n`;
}

// Throwaway minisign key, generated and used only here. Strip any release
// signing variables from the environment the Tauri signer inherits.
const signerEnv = { ...process.env };
for (const name of [
  "TAURI_SIGNING_PRIVATE_KEY",
  "TAURI_SIGNING_PRIVATE_KEY_PASSWORD",
  "TAURI_SIGNING_PRIVATE_KEY_PATH",
]) {
  delete signerEnv[name];
}
const key = path.join(out, "test.key");
const pub = `${key}.pub`;
execFileSync(values.tauri, ["signer", "generate", "--ci", "--force", "--write-keys", key], {
  stdio: "ignore",
  env: { ...signerEnv, CI: "true" },
});
chmodSync(key, 0o600);
copyFileSync(pub, path.join(out, "test-public-key.txt"));

function sign(dir, name) {
  execFileSync(values.tauri, ["signer", "sign", path.join(dir, name)], {
    stdio: "ignore",
    env: {
      ...signerEnv,
      CI: "true",
      TAURI_SIGNING_PRIVATE_KEY_PATH: key,
      TAURI_SIGNING_PRIVATE_KEY_PASSWORD: "",
    },
  });
  if (!readFileSync(`${path.join(dir, name)}.sig`, "utf8").trim()) {
    throw new Error(`the signer wrote no signature for ${name}`);
  }
}

const good = manifest({ installedBytes: 9_000_000 });
const lowdisk = manifest({ installedBytes: 25_000_000_000 });
for (const mode of ["good", "drop-once", "corrupt-once", "truncated-once", "lowdisk"]) {
  const dir = path.join(out, mode, rv);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, artifact), archive);
  writeFileSync(path.join(dir, "runtime-manifest.json"), mode === "lowdisk" ? lowdisk : good);
  sign(dir, "runtime-manifest.json");
}
console.log(
  JSON.stringify({
    rv,
    archive: archive.length,
    unpacked: tar.length,
    sha256: sha,
    out,
  }),
);
