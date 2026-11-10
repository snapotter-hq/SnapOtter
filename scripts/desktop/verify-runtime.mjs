#!/usr/bin/env node
// Reference verifier for desktop runtimes. Checks runtime-manifest.json's
// minisign signature (in Tauri's base64 wrapping) against trusted public keys,
// validates the manifest, and checks or downloads one platform's artifacts
// with range resume. The shell does the same in Rust; fleet tests run this.
//   verify-runtime.mjs --base <url or dir> --runtime-version <rv>
//     (--pubkey <tauri pubkey> | --pubkey-file <file>)... [--platform <p>]
//     [--shell-version <semver>] [--download <dir>]
// The signature is checked over the exact fetched bytes before the manifest is
// parsed, and artifact names are derived from (runtime version, platform,
// role), never read from the manifest, so it can't point at another path.
import { createHash, createPublicKey, verify } from "node:crypto";
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
} from "node:fs";
import path from "node:path";
import { finished } from "node:stream/promises";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { artifactFile, MANIFEST_FILE, sha256File, validateManifest } from "./runtime-manifest.mjs";

function unwrap(tauriB64) {
  return Buffer.from(tauriB64.trim(), "base64")
    .toString("utf8")
    .replace(/\r/g, "")
    .split("\n")
    .filter((line) => line !== "");
}

export function parsePublicKey(tauriB64) {
  const [comment, body] = unwrap(tauriB64);
  if (!comment?.startsWith("untrusted comment:") || !body)
    throw new Error("not a minisign public key");
  const raw = Buffer.from(body, "base64");
  if (raw.length !== 42 || raw.subarray(0, 2).toString("latin1") !== "Ed") {
    throw new Error("not an Ed25519 minisign public key");
  }
  return {
    keyId: raw.subarray(2, 10).toString("hex"),
    key: createPublicKey({
      format: "jwk",
      key: { kty: "OKP", crv: "Ed25519", x: raw.subarray(10).toString("base64url") },
    }),
  };
}

export function verifySignature(message, tauriSigB64, publicKeys) {
  const [, body, trusted, global] = unwrap(tauriSigB64);
  if (!body || !trusted?.startsWith("trusted comment: ") || !global) {
    throw new Error("not a minisign signature");
  }
  const blob = Buffer.from(body, "base64");
  const algorithm = blob.subarray(0, 2).toString("latin1");
  if (blob.length !== 74 || (algorithm !== "ED" && algorithm !== "Ed")) {
    throw new Error("unsupported minisign signature");
  }
  const keyId = blob.subarray(2, 10).toString("hex");
  const signer = publicKeys.find((candidate) => candidate.keyId === keyId);
  if (!signer) throw new Error(`signed by unknown key ${keyId}`);
  const signature = blob.subarray(10);
  // "ED" signs the BLAKE2b-512 of the file, the legacy "Ed" the file itself.
  const signed = algorithm === "ED" ? createHash("blake2b512").update(message).digest() : message;
  if (!verify(null, signed, signer.key, signature)) {
    throw new Error("the signature does not match the manifest");
  }
  const comment = trusted.slice("trusted comment: ".length);
  const globalSignature = Buffer.from(global, "base64");
  const commentSigned = Buffer.concat([signature, Buffer.from(comment, "utf8")]);
  if (globalSignature.length !== 64 || !verify(null, commentSigned, signer.key, globalSignature)) {
    throw new Error("the trusted comment's signature does not match");
  }
  return { keyId, trustedComment: comment };
}

const RUNTIME_VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)-r[1-9]\d*$/;
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

export function compareSemver(a, b) {
  const [x, y] = [a, b].map((v) => SEMVER.exec(v)?.slice(1).map(Number));
  if (!x || !y) throw new Error(`not MAJOR.MINOR.PATCH: ${x ? b : a}`);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
  return 0;
}

const isUrl = (base) => /^https?:\/\//.test(base);

async function readSource(base, rv, name) {
  if (!isUrl(base)) return readFileSync(path.join(base, rv, name));
  const res = await fetch(`${base}/${rv}/${name}`);
  if (!res.ok) throw new Error(`GET ${rv}/${name}: HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

// One attempt: append to <dest>.part from where it stops. A server that
// ignores the range answers 200, and the part file starts over.
async function fetchInto(url, part, log) {
  const have = existsSync(part) ? statSync(part).size : 0;
  const res = await fetch(url, { headers: have > 0 ? { Range: `bytes=${have}-` } : {} });
  if (res.status === 206) {
    if (!res.headers.get("content-range")?.startsWith(`bytes ${have}-`)) {
      throw new Error("the server answered a different range");
    }
    log(`${path.basename(part, ".part")}: resumed at ${have}`);
  } else if (res.status !== 200) {
    throw new Error(`HTTP ${res.status}`);
  }
  const out = createWriteStream(part, { flags: res.status === 206 ? "a" : "w" });
  try {
    for await (const chunk of res.body) {
      if (!out.write(chunk)) await new Promise((resolve) => out.once("drain", resolve));
    }
  } finally {
    out.end();
    await finished(out).catch(() => {});
  }
}

export async function download(url, dest, size, sha256, log = console.log) {
  const part = `${dest}.part`;
  for (let attempt = 1; attempt <= 5; attempt++) {
    if (existsSync(part) && statSync(part).size > size) rmSync(part);
    if (existsSync(part) && statSync(part).size === size) break;
    try {
      await fetchInto(url, part, log);
    } catch (error) {
      log(`${path.basename(dest)}: attempt ${attempt} stopped: ${error.message}`);
    }
  }
  const got = existsSync(part) ? statSync(part).size : 0;
  if (got !== size) throw new Error(`${path.basename(dest)}: got ${got} of ${size} bytes`);
  if ((await sha256File(part)) !== sha256) {
    rmSync(part);
    throw new Error(`${path.basename(dest)} does not match its sha256`);
  }
  renameSync(part, dest);
}

async function main(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      base: { type: "string" },
      "runtime-version": { type: "string" },
      platform: { type: "string" },
      "shell-version": { type: "string" },
      pubkey: { type: "string", multiple: true },
      "pubkey-file": { type: "string", multiple: true },
      download: { type: "string" },
    },
  });
  if (!values.base || !values["runtime-version"]) {
    throw new Error(
      "usage: verify-runtime.mjs --base <url|dir> --runtime-version <rv> --pubkey <key> ...",
    );
  }
  const base = values.base.replace(/\/+$/, "");
  const rv = values["runtime-version"];
  if (!RUNTIME_VERSION.test(rv)) throw new Error(`not a runtime version: ${rv}`);
  const keys = [
    ...(values.pubkey ?? []),
    ...(values["pubkey-file"] ?? []).map((file) => readFileSync(file, "utf8")),
  ].map(parsePublicKey);
  if (keys.length === 0) throw new Error("give at least one --pubkey or --pubkey-file");
  const manifestBytes = await readSource(base, rv, MANIFEST_FILE);
  const signature = (await readSource(base, rv, `${MANIFEST_FILE}.sig`)).toString("utf8");
  const { keyId } = verifySignature(manifestBytes, signature, keys);
  console.log(`signature ok (key ${keyId})`);
  const manifest = JSON.parse(manifestBytes.toString("utf8"));
  const errors = validateManifest(manifest);
  if (manifest.runtime_version !== rv) {
    errors.push(`the manifest is for ${manifest.runtime_version}, not ${rv}`);
  }
  const shell = values["shell-version"];
  if (errors.length === 0 && shell && compareSemver(manifest.min_shell_version, shell) > 0) {
    errors.push(`the runtime needs shell ${manifest.min_shell_version} or later, not ${shell}`);
  }
  if (errors.length > 0) throw new Error(errors.join("\n"));
  console.log(`manifest ok: ${rv}, ${manifest.artifacts.length} artifacts`);
  if (!values.platform) return;
  const artifacts = manifest.artifacts.filter((artifact) => artifact.platform === values.platform);
  if (artifacts.length === 0) throw new Error(`no ${values.platform} artifacts`);
  for (const artifact of artifacts) {
    const file = artifactFile(rv, artifact.platform, artifact.role);
    if (values.download) {
      if (!isUrl(base)) throw new Error("--download needs an http(s) --base");
      mkdirSync(values.download, { recursive: true });
      await download(
        `${base}/${rv}/${file}`,
        path.join(values.download, file),
        artifact.size,
        artifact.sha256,
      );
    } else if (isUrl(base)) {
      continue;
    } else {
      const full = path.join(base, rv, file);
      if (statSync(full).size !== artifact.size || (await sha256File(full)) !== artifact.sha256) {
        throw new Error(`${file} does not match the manifest`);
      }
    }
    console.log(`${file}: ${artifact.size} bytes, sha256 ok`);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
