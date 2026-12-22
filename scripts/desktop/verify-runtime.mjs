#!/usr/bin/env node
// Reference verifier for desktop runtimes. Checks runtime-manifest.json's
// minisign signature (in Tauri's base64 wrapping) against trusted public keys,
// validates the manifest, and checks or downloads one platform's artifacts
// with range resume. The shell does the same in Rust; fleet tests run this.
//   verify-runtime.mjs --base <url or dir> --runtime-version <rv>
//     (--pubkey <tauri pubkey> | --pubkey-file <file>)... [--platform <p>]
//     [--shell-version <semver>] [--download <dir>] [--role <role>]...
// --role limits the artifact check to those roles, so a Linux fleet run can
// skip linux-amd64's Windows-only rootfs-vhdx.
// The signature is checked over the exact fetched bytes before the manifest is
// parsed, and artifact names are derived from (runtime version, platform,
// role), never read from the manifest, so it can't point at another path.
import { createHash, createPublicKey, verify } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync } from "node:fs";
import { open } from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { artifactFile, MANIFEST_FILE, sha256File, validateManifest } from "./runtime-manifest.mjs";

// Node's base64 decoder skips junk, so anything that doesn't re-encode to the
// same text is refused rather than read loosely.
function strictBase64(text, what) {
  const bytes = Buffer.from(text, "base64");
  if (text.length === 0 || bytes.toString("base64") !== text) {
    throw new Error(`${what} is not valid base64`);
  }
  return bytes;
}

function unwrap(tauriB64, lines, what) {
  const found = strictBase64(tauriB64.trim(), what)
    .toString("utf8")
    .replace(/\r/g, "")
    .split("\n")
    .filter((line) => line !== "");
  if (found.length !== lines || !found[0].startsWith("untrusted comment:")) {
    throw new Error(`not a minisign ${what}`);
  }
  return found;
}

export function parsePublicKey(tauriB64) {
  const [, body] = unwrap(tauriB64, 2, "public key");
  const raw = strictBase64(body, "public key");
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
  const [, body, trusted, global] = unwrap(tauriSigB64, 4, "signature");
  if (!trusted.startsWith("trusted comment: ")) throw new Error("not a minisign signature");
  const blob = strictBase64(body, "signature");
  // Only "ED" (Ed25519 over BLAKE2b-512 of the file). Accepting legacy "Ed"
  // too would let anyone relabel an ED signature so that it verifies a file
  // whose bytes are the 64-byte digest it signed.
  if (blob.length !== 74 || blob.subarray(0, 2).toString("latin1") !== "ED") {
    throw new Error("unsupported minisign signature");
  }
  const keyId = blob.subarray(2, 10).toString("hex");
  const signer = publicKeys.find((candidate) => candidate.keyId === keyId);
  if (!signer) throw new Error(`signed by unknown key ${keyId}`);
  const signature = blob.subarray(10);
  const signed = createHash("blake2b512").update(message).digest();
  if (!verify(null, signed, signer.key, signature)) {
    throw new Error("the signature does not match the manifest");
  }
  const comment = trusted.slice("trusted comment: ".length);
  const globalSignature = strictBase64(global, "signature");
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

// The manifest and its signature are small; a bigger body is refused before
// it's read into memory.
export const MAX_SMALL_FILE = 1024 * 1024;

async function readSource(base, rv, name) {
  const tooBig = () => new Error(`${name} is larger than ${MAX_SMALL_FILE} bytes`);
  if (!isUrl(base)) {
    const file = path.join(base, rv, name);
    if (statSync(file).size > MAX_SMALL_FILE) throw tooBig();
    return readFileSync(file);
  }
  const res = await fetch(`${base}/${rv}/${name}`, { headers: { "Accept-Encoding": "identity" } });
  if (!res.ok) throw new Error(`GET ${rv}/${name}: HTTP ${res.status}`);
  if (Number(res.headers.get("content-length") ?? 0) > MAX_SMALL_FILE) throw tooBig();
  const chunks = [];
  let total = 0;
  for await (const chunk of res.body ?? []) {
    total += chunk.length;
    if (total > MAX_SMALL_FILE) {
      await res.body.cancel().catch(() => {});
      throw tooBig();
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

// An error no retry can fix: a local write failure or a server that sends
// more than the manifest's size.
function fatal(error) {
  error.fatal = true;
  return error;
}

// Artifact bodies use node:http, not fetch: on Node 22 a connection that drops
// while undici's parser is paused by backpressure throws an assertion from a
// socket handler (assert(!this.paused)), which no try/catch can reach and which
// kills the process instead of letting the resume path run.
const NETWORK_CODES = new Set(["ECONNRESET", "ECONNABORTED", "EPIPE", "ETIMEDOUT"]);

function openBody(url, headers) {
  const client = new URL(url).protocol === "https:" ? https : http;
  return new Promise((resolve, reject) => {
    client.get(url, { headers }, resolve).on("error", reject);
  });
}

// One attempt: append to <dest>.part from where it stops, never past size. A
// server that ignores the range answers 200, and the part file starts over.
async function fetchInto(url, part, size, log) {
  const have = existsSync(part) ? statSync(part).size : 0;
  const headers = { "Accept-Encoding": "identity" };
  if (have > 0) headers.Range = `bytes=${have}-`;
  const res = await openBody(url, headers);
  let offset = 0;
  if (res.statusCode === 206) {
    const range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(res.headers["content-range"] ?? "");
    if (!range || Number(range[1]) !== have) {
      throw new Error("the server answered a different range");
    }
    if (Number(range[3]) !== size) {
      throw fatal(new Error(`the server's file is ${range[3]} bytes, the manifest says ${size}`));
    }
    offset = have;
    log(`${path.basename(part, ".part")}: resumed at ${have}`);
  } else if (res.statusCode !== 200) {
    res.resume();
    throw new Error(`HTTP ${res.statusCode}`);
  }
  let written = offset;
  // Each chunk is on disk before the next is read, so a connection that drops
  // mid-transfer keeps every byte it delivered and the next attempt resumes
  // from there. A piped write stream is destroyed on error with its buffered
  // chunks unwritten, which made the resume point depend on timing.
  const out = await open(part, offset > 0 ? "a" : "w");
  try {
    for await (const chunk of res) {
      written += chunk.length;
      if (written > size) {
        res.destroy();
        throw fatal(new Error(`the server sent more than ${size} bytes`));
      }
      await out.write(chunk);
    }
  } catch (error) {
    if (error.fatal) throw error;
    // Filesystem errors (ENOSPC, EACCES) carry a syscall and stop the run; a
    // dropped connection (premature close, reset) is worth a retry.
    throw error.syscall && !NETWORK_CODES.has(error.code) ? fatal(error) : error;
  } finally {
    await out.close();
  }
}

export async function download(url, dest, size, sha256, log = console.log) {
  const name = path.basename(dest);
  const part = `${dest}.part`;
  for (let attempt = 1; attempt <= 5; attempt++) {
    if (existsSync(part) && statSync(part).size > size) rmSync(part);
    if (existsSync(part) && statSync(part).size === size) break;
    try {
      await fetchInto(url, part, size, log);
    } catch (error) {
      if (error.fatal) {
        rmSync(part, { force: true });
        throw new Error(`${name}: ${error.message}`);
      }
      log(`${name}: attempt ${attempt} stopped: ${error.message}`);
    }
  }
  const got = existsSync(part) ? statSync(part).size : 0;
  if (got !== size) throw new Error(`${name}: got ${got} of ${size} bytes`);
  if ((await sha256File(part)) !== sha256) {
    rmSync(part);
    throw new Error(`${name} does not match its sha256`);
  }
  renameSync(part, dest);
}

/**
 * The manifest of runtime `rv` under `base`, once its signature, its shape and
 * its version hold and `shell` (when given) is new enough to install it.
 */
export async function fetchManifest({ base, rv, keys, shell }) {
  if (!RUNTIME_VERSION.test(rv)) throw new Error(`not a runtime version: ${rv}`);
  const manifestBytes = await readSource(base, rv, MANIFEST_FILE);
  const signature = (await readSource(base, rv, `${MANIFEST_FILE}.sig`)).toString("utf8");
  const { keyId } = verifySignature(manifestBytes, signature, keys);
  console.log(`signature ok (key ${keyId})`);
  const manifest = JSON.parse(manifestBytes.toString("utf8"));
  const errors = validateManifest(manifest);
  if (manifest.runtime_version !== rv) {
    errors.push(`the manifest is for ${manifest.runtime_version}, not ${rv}`);
  }
  if (errors.length === 0 && shell && compareSemver(manifest.min_shell_version, shell) > 0) {
    errors.push(`the runtime needs shell ${manifest.min_shell_version} or later, not ${shell}`);
  }
  if (errors.length > 0) throw new Error(errors.join("\n"));
  console.log(`manifest ok: ${rv}, ${manifest.artifacts.length} artifacts`);
  return { manifest, keyId };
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
      role: { type: "string", multiple: true },
    },
  });
  if (!values.base || !values["runtime-version"]) {
    throw new Error(
      "usage: verify-runtime.mjs --base <url|dir> --runtime-version <rv> --pubkey <key> ...",
    );
  }
  const base = values.base.replace(/\/+$/, "");
  const rv = values["runtime-version"];
  const keys = [
    ...(values.pubkey ?? []),
    ...(values["pubkey-file"] ?? []).map((file) => readFileSync(file, "utf8")),
  ].map(parsePublicKey);
  if (keys.length === 0) throw new Error("give at least one --pubkey or --pubkey-file");
  const { manifest } = await fetchManifest({ base, rv, keys, shell: values["shell-version"] });
  if (!values.platform) {
    console.log("artifacts not checked: give --platform (and --download for an http(s) --base)");
    return;
  }
  if (isUrl(base) && !values.download) {
    throw new Error("--platform with an http(s) --base needs --download to check the artifacts");
  }
  const artifacts = manifest.artifacts.filter(
    (artifact) =>
      artifact.platform === values.platform &&
      (!values.role || values.role.includes(artifact.role)),
  );
  if (artifacts.length === 0) {
    throw new Error(`no ${values.platform} artifacts${values.role ? ` for ${values.role}` : ""}`);
  }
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
