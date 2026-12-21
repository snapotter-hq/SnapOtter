import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { makeTestKey, signTauri, type TestKey } from "../helpers/minisign.js";

const root = process.cwd();
const VERIFY = path.join(root, "scripts/desktop/verify-runtime.mjs");
const SERVER = path.join(root, "docker/desktop/serve-runtime.py");
const verifier = await import(pathToFileURL(VERIFY).href);
const lib = await import(
  pathToFileURL(path.join(root, "scripts/desktop/runtime-manifest.mjs")).href
);
const hasPython = spawnSync("python3", ["--version"]).status === 0;
const RV = "2.4.0-r1";
const made: string[] = [];
const running: ChildProcess[] = [];
const servers: Server[] = [];

afterEach(() => {
  for (const child of running.splice(0)) child.kill("SIGKILL");
  for (const server of servers.splice(0)) server.close();
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

// A signed linux-amd64 runtime in <base>/<rv>/, with a 300 kB artifact.
async function signedRuntime(key: TestKey, { folder = RV } = {}) {
  const base = mkdtempSync(path.join(tmpdir(), "so-desktop-verify-"));
  made.push(base);
  const dir = path.join(base, folder);
  mkdirSync(dir);
  const data = randomBytes(300_000);
  writeFileSync(path.join(dir, lib.artifactFile(RV, "linux-amd64", "rootfs-tar")), data);
  const digest = `sha256:${"c".repeat(64)}`;
  const part = {
    platform: "linux-amd64",
    runtime_version: RV,
    pg_major: 17,
    artifacts: [
      await lib.artifactEntry(dir, RV, "linux-amd64", "rootfs-tar", 600_000, 700_000, digest),
    ],
  };
  const manifest = lib.buildManifest({
    parts: [part],
    imageVersion: "2.4.0",
    revision: 1,
    image: "docker.io/snapotter/snapotter",
    imageIndexDigest: digest,
    minShellVersion: "0.1.0",
    builtAt: "2026-11-12T03:00:00Z",
    sourceRevision: "0".repeat(40),
  });
  const bytes = Buffer.from(lib.serializeManifest(manifest));
  writeFileSync(path.join(dir, "runtime-manifest.json"), bytes);
  writeFileSync(path.join(dir, "runtime-manifest.json.sig"), signTauri(bytes, key));
  return { base, dir, data, bytes, file: manifest.artifacts[0].file };
}

function cli(...args: string[]) {
  return spawnSync("node", [VERIFY, ...args], { encoding: "utf8" });
}

// For tests whose server runs in this process, where spawnSync would block it.
function cliAsync(...args: string[]) {
  return new Promise<{ code: number | null; out: string }>((resolve) => {
    const proc = spawn("node", [VERIFY, ...args]);
    let out = "";
    proc.stdout.on("data", (chunk) => {
      out += chunk;
    });
    proc.stderr.on("data", (chunk) => {
      out += chunk;
    });
    proc.on("exit", (code) => resolve({ code, out }));
  });
}

// Serves <base>/<rv>/<name> from disk, or the body `override` returns for it.
async function serveInProcess(base: string, override: (name: string) => Buffer | undefined) {
  const server = createServer((req, res) => {
    const name = path.basename(req.url ?? "");
    const body = override(name) ?? readFileSync(path.join(base, RV, name));
    res.writeHead(200, { "Content-Type": "application/octet-stream" });
    res.end(body);
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

const lines = (sig: string) => Buffer.from(sig, "base64").toString("utf8").split("\n");
const wrap = (text: string) => Buffer.from(text).toString("base64");

describe("desktop runtime signature", () => {
  it("accepts a prehashed signature from a trusted key", () => {
    const key = makeTestKey();
    const message = Buffer.from('{"schema":1}\n');
    const result = verifier.verifySignature(message, signTauri(message, key), [
      verifier.parsePublicKey(key.publicKey),
    ]);
    expect(result.keyId).toBe(key.keyId.toString("hex"));
    expect(result.trustedComment).toContain("file:runtime-manifest.json");
  });

  it("refuses an ED signature relabelled as legacy Ed", () => {
    const key = makeTestKey();
    const message = Buffer.from("x\n");
    const text = lines(signTauri(message, key));
    const blob = Buffer.from(text[1], "base64");
    blob.write("Ed", 0, "latin1");
    text[1] = blob.toString("base64");
    // The relabelled signature would verify the 64-byte digest as a file.
    const digest = createHash("blake2b512").update(message).digest();
    expect(() =>
      verifier.verifySignature(digest, wrap(text.join("\n")), [
        verifier.parsePublicKey(key.publicKey),
      ]),
    ).toThrow(/unsupported minisign signature/);
  });

  it("refuses a signature made with another key under the trusted key's id", () => {
    const trusted = makeTestKey();
    const impostor = { ...makeTestKey(), keyId: trusted.keyId };
    const message = Buffer.from("x\n");
    expect(() =>
      verifier.verifySignature(message, signTauri(message, impostor), [
        verifier.parsePublicKey(trusted.publicKey),
      ]),
    ).toThrow(/does not match the manifest/);
  });

  it("refuses loose base64 and a wrong line count", () => {
    const key = makeTestKey();
    const keys = [verifier.parsePublicKey(key.publicKey)];
    const message = Buffer.from("x\n");
    const sig = signTauri(message, key);
    const text = lines(sig);
    expect(() =>
      verifier.verifySignature(message, `${sig.slice(0, 8)}*${sig.slice(8)}`, keys),
    ).toThrow(/not valid base64/);
    const junkBody = [...text];
    junkBody[1] = `${text[1].slice(0, 4)}!${text[1].slice(4)}`;
    expect(() => verifier.verifySignature(message, wrap(junkBody.join("\n")), keys)).toThrow(
      /not valid base64/,
    );
    expect(() =>
      verifier.verifySignature(message, wrap(`${text.join("\n")}extra\n`), keys),
    ).toThrow(/not a minisign signature/);
    const noUntrusted = [...text];
    noUntrusted[0] = "comment: x";
    expect(() => verifier.verifySignature(message, wrap(noUntrusted.join("\n")), keys)).toThrow(
      /not a minisign signature/,
    );
    const noTrusted = [...text];
    noTrusted[2] = noTrusted[2].replace("trusted comment: ", "trusted: ");
    expect(() => verifier.verifySignature(message, wrap(noTrusted.join("\n")), keys)).toThrow(
      /not a minisign signature/,
    );
  });

  it("rejects a manifest that changed after signing", () => {
    const key = makeTestKey();
    const sig = signTauri(Buffer.from("original\n"), key);
    expect(() =>
      verifier.verifySignature(Buffer.from("changed\n"), sig, [
        verifier.parsePublicKey(key.publicKey),
      ]),
    ).toThrow(/does not match the manifest/);
  });

  it("rejects a signature from a key it doesn't trust", () => {
    const signer = makeTestKey();
    const trusted = makeTestKey();
    const message = Buffer.from("x\n");
    expect(() =>
      verifier.verifySignature(message, signTauri(message, signer), [
        verifier.parsePublicKey(trusted.publicKey),
      ]),
    ).toThrow(/signed by unknown key/);
  });

  it("rejects an edited trusted comment", () => {
    const key = makeTestKey();
    const message = Buffer.from("x\n");
    const text = Buffer.from(signTauri(message, key), "base64")
      .toString("utf8")
      .replace("file:runtime-manifest.json", "file:other.json");
    expect(() =>
      verifier.verifySignature(message, Buffer.from(text).toString("base64"), [
        verifier.parsePublicKey(key.publicKey),
      ]),
    ).toThrow(/trusted comment/);
  });
});

describe("verify-runtime.mjs", () => {
  it("verifies a local directory and the files it lists", async () => {
    const key = makeTestKey();
    const { base, file } = await signedRuntime(key);
    const ok = cli(
      "--base",
      base,
      "--runtime-version",
      RV,
      "--platform",
      "linux-amd64",
      "--pubkey",
      key.publicKey,
    );
    expect(ok.status).toBe(0);
    expect(ok.stdout).toContain(`signature ok (key ${key.keyId.toString("hex")})`);
    expect(ok.stdout).toContain(`manifest ok: ${RV}, 1 artifacts`);
    expect(ok.stdout).toContain(`${file}: 300000 bytes, sha256 ok`);
  });

  it("checks only the roles --role names", async () => {
    const key = makeTestKey();
    const { base, file } = await signedRuntime(key);
    const args = ["--base", base, "--runtime-version", RV, "--platform", "linux-amd64"];
    const tar = cli(...args, "--role", "rootfs-tar", "--pubkey", key.publicKey);
    expect(tar.status).toBe(0);
    expect(tar.stdout).toContain(`${file}: 300000 bytes, sha256 ok`);
    const none = cli(...args, "--role", "rootfs-vhdx", "--pubkey", key.publicKey);
    expect(none.status).toBe(1);
    expect(none.stderr).toContain("no linux-amd64 artifacts for rootfs-vhdx");
  });

  it("refuses a local artifact with one byte flipped", async () => {
    const key = makeTestKey();
    const { base, dir, data, file } = await signedRuntime(key);
    const flipped = Buffer.from(data);
    flipped[1234] ^= 1;
    writeFileSync(path.join(dir, file), flipped);
    const res = cli(
      "--base",
      base,
      "--runtime-version",
      RV,
      "--platform",
      "linux-amd64",
      "--pubkey",
      key.publicKey,
    );
    expect(res.status).toBe(1);
    expect(res.stderr).toContain(`${file} does not match the manifest`);
  });

  it("refuses a manifest changed after signing", async () => {
    const key = makeTestKey();
    const { base, dir, bytes } = await signedRuntime(key);
    writeFileSync(
      path.join(dir, "runtime-manifest.json"),
      bytes.toString("utf8").replace('"pg_major": 17', '"pg_major": 16'),
    );
    const res = cli("--base", base, "--runtime-version", RV, "--pubkey", key.publicKey);
    expect(res.status).toBe(1);
    expect(res.stderr).toContain("the signature does not match the manifest");
    expect(res.stdout).not.toContain("manifest ok");
  });

  it("accepts a signature from the second trusted key (rotation)", async () => {
    const current = makeTestKey();
    const next = makeTestKey();
    const { base } = await signedRuntime(next);
    const res = cli(
      "--base",
      base,
      "--runtime-version",
      RV,
      "--pubkey",
      current.publicKey,
      "--pubkey",
      next.publicKey,
    );
    expect(res.status).toBe(0);
    expect(res.stdout).toContain(`signature ok (key ${next.keyId.toString("hex")})`);
    expect(res.stdout).toContain("artifacts not checked");
  });

  it("refuses a manifest larger than 1 MiB before reading it", async () => {
    const key = makeTestKey();
    const { base, dir } = await signedRuntime(key);
    writeFileSync(path.join(dir, "runtime-manifest.json"), Buffer.alloc(1024 * 1024 + 1, 32));
    const res = cli("--base", base, "--runtime-version", RV, "--pubkey", key.publicKey);
    expect(res.status).toBe(1);
    expect(res.stderr).toContain("larger than 1048576 bytes");
  });

  it("refuses --platform on an http(s) base without --download", async () => {
    const key = makeTestKey();
    const { base } = await signedRuntime(key);
    const url = await serveInProcess(base, () => undefined);
    const args = ["--base", url, "--runtime-version", RV, "--pubkey", key.publicKey];
    const plain = await cliAsync(...args);
    expect(plain.code).toBe(0);
    expect(plain.out).toContain("artifacts not checked");
    const res = await cliAsync(...args, "--platform", "linux-amd64");
    expect(res.code).toBe(1);
    expect(res.out).toContain("needs --download");
  });

  it("refuses a downloaded artifact that doesn't match its sha256 and keeps no part file", async () => {
    const key = makeTestKey();
    const { base, data, file } = await signedRuntime(key);
    const tampered = Buffer.from(data);
    tampered[99] ^= 1;
    const url = await serveInProcess(base, (name) => (name === file ? tampered : undefined));
    const dest = path.join(base, "downloaded");
    const res = await cliAsync(
      "--base",
      url,
      "--runtime-version",
      RV,
      "--platform",
      "linux-amd64",
      "--pubkey",
      key.publicKey,
      "--download",
      dest,
    );
    expect(res.code).toBe(1);
    expect(res.out).toContain(`${file} does not match its sha256`);
    expect(readdirSync(dest)).toEqual([]);
  });

  it("stops a download that runs past the manifest's size", async () => {
    const key = makeTestKey();
    const { base, data, file } = await signedRuntime(key);
    const longer = Buffer.concat([data, randomBytes(50_000)]);
    const url = await serveInProcess(base, (name) => (name === file ? longer : undefined));
    const dest = path.join(base, "downloaded");
    const res = await cliAsync(
      "--base",
      url,
      "--runtime-version",
      RV,
      "--platform",
      "linux-amd64",
      "--pubkey",
      key.publicKey,
      "--download",
      dest,
    );
    expect(res.code).toBe(1);
    expect(res.out).toContain("the server sent more than 300000 bytes");
    expect(existsSync(path.join(dest, `${file}.part`))).toBe(false);
    expect(existsSync(path.join(dest, file))).toBe(false);
  });

  it("refuses a manifest for another runtime version", async () => {
    const key = makeTestKey();
    const { base } = await signedRuntime(key, { folder: "2.4.0-r2" });
    const res = cli("--base", base, "--runtime-version", "2.4.0-r2", "--pubkey", key.publicKey);
    expect(res.status).toBe(1);
    expect(res.stderr).toContain("the manifest is for 2.4.0-r1, not 2.4.0-r2");
  });

  it("refuses a runtime that needs a newer shell", async () => {
    const key = makeTestKey();
    const { base } = await signedRuntime(key);
    const args = ["--base", base, "--runtime-version", RV, "--pubkey", key.publicKey];
    expect(cli(...args, "--shell-version", "0.1.0").status).toBe(0);
    const old = cli(...args, "--shell-version", "0.0.9");
    expect(old.status).toBe(1);
    expect(old.stderr).toContain("needs shell 0.1.0 or later, not 0.0.9");
  });

  it("refuses a signed manifest whose file is a path", async () => {
    const key = makeTestKey();
    const { base, dir, bytes } = await signedRuntime(key);
    const manifest = JSON.parse(bytes.toString("utf8"));
    manifest.artifacts[0].file = "../../escape.tar.zst";
    const evil = Buffer.from(lib.serializeManifest(manifest));
    writeFileSync(path.join(dir, "runtime-manifest.json"), evil);
    writeFileSync(path.join(dir, "runtime-manifest.json.sig"), signTauri(evil, key));
    const res = cli(
      "--base",
      base,
      "--runtime-version",
      RV,
      "--platform",
      "linux-amd64",
      "--pubkey",
      key.publicKey,
    );
    expect(res.status).toBe(1);
    expect(res.stderr).toContain("file must be");
  });

  it("refuses a runtime version that isn't one", () => {
    const key = makeTestKey();
    const res = cli(
      "--base",
      tmpdir(),
      "--runtime-version",
      "../2.4.0-r1",
      "--pubkey",
      key.publicKey,
    );
    expect(res.status).toBe(1);
    expect(res.stderr).toContain("not a runtime version");
  });

  it.skipIf(!hasPython)(
    "downloads over HTTP, resumes after a cut and checks the sha256",
    async () => {
      const key = makeTestKey();
      const { base, data, file } = await signedRuntime(key);
      const child = spawn("python3", [
        "-I",
        SERVER,
        base,
        "--port",
        "0",
        "--bind",
        "127.0.0.1",
        "--drop-once-after",
        "100000",
      ]);
      running.push(child);
      const url = await new Promise<string>((resolve) => {
        let out = "";
        child.stdout?.on("data", (chunk) => {
          out += chunk;
          const match = /http:\/\/127\.0\.0\.1:\d+/.exec(out);
          if (match) resolve(match[0]);
        });
      });
      const dest = path.join(base, "downloaded");
      const res = await new Promise<{ code: number | null; out: string }>((resolve) => {
        const proc = spawn("node", [
          VERIFY,
          "--base",
          url,
          "--runtime-version",
          RV,
          "--platform",
          "linux-amd64",
          "--pubkey",
          key.publicKey,
          "--download",
          dest,
        ]);
        let out = "";
        proc.stdout.on("data", (chunk) => {
          out += chunk;
        });
        proc.stderr.on("data", (chunk) => {
          out += chunk;
        });
        proc.on("exit", (code) => resolve({ code, out }));
      });
      expect(res.out).toMatch(/resumed at \d+/);
      expect(res.out).toContain(`${file}: 300000 bytes, sha256 ok`);
      expect(res.code).toBe(0);
      expect(readFileSync(path.join(dest, file)).equals(data)).toBe(true);
    },
  );
});
