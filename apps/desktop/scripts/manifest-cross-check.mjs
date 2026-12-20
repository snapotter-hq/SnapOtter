// Builds the fixtures for the shell's manifest cross-check test
// (agrees_with_the_reference_verifier in src-tauri/src/manifest.rs): a
// runtime manifest made with Plan 2's runtime-manifest.mjs, plus mutations of
// it, each signed with the locked Tauri signer under a throwaway key and
// paired with the reference verifier's verdict.
//   node apps/desktop/scripts/manifest-cross-check.mjs <out-dir>
// Needs scripts/desktop/*.mjs and docker/desktop/sign-manifest.sh (Plan 2)
// and the signer from docker/desktop/signer's lockfile
// (npm ci --prefix docker/desktop/signer), or TAURI_CLI naming one.
// The key pair is made here and deleted on exit; only the public key is
// written to <out-dir>. Nothing the signer prints is kept.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const manifestCli = path.join(repo, "scripts/desktop/runtime-manifest.mjs");
const verifierPath = path.join(repo, "scripts/desktop/verify-runtime.mjs");
const signScript = path.join(repo, "docker/desktop/sign-manifest.sh");
const tauri =
  process.env.TAURI_CLI || path.join(repo, "docker/desktop/signer/node_modules/.bin/tauri");
for (const need of [manifestCli, verifierPath, signScript]) {
  if (!existsSync(need)) {
    console.error(
      `manifest-cross-check: ${path.relative(repo, need)} is missing (it comes with Plan 2's runtime tooling)`,
    );
    process.exit(1);
  }
}
if (!existsSync(tauri)) {
  console.error(
    `manifest-cross-check: no signer at ${tauri}; run npm ci --prefix docker/desktop/signer`,
  );
  process.exit(1);
}
if (!process.argv[2]) {
  console.error("usage: manifest-cross-check.mjs <out-dir>");
  process.exit(2);
}
const lib = await import(pathToFileURL(manifestCli).href);
const verifier = await import(pathToFileURL(verifierPath).href);
const out = path.resolve(process.argv[2]);
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const keys = mkdtempSync(path.join(tmpdir(), "so-xcheck-keys-"));
const work = mkdtempSync(path.join(tmpdir(), "so-xcheck-work-"));
process.on("exit", () => {
  rmSync(keys, { recursive: true, force: true });
  rmSync(work, { recursive: true, force: true });
});
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => process.exit(1));
const keyFile = path.join(keys, "k.key");
const env = { ...process.env, CI: "true" };
execFileSync(tauri, ["signer", "generate", "--ci", "--force", "--write-keys", keyFile], {
  env,
  stdio: "ignore",
});
const pub = readFileSync(`${keyFile}.pub`, "utf8");
writeFileSync(path.join(out, "test-public-key.txt"), pub);
const trusted = [verifier.parsePublicKey(pub)];

// A real two-platform runtime through the CLI's part and build commands.
const RV = "2.4.0-r1";
const dir = path.join(work, RV);
mkdirSync(dir);
const run = (...args) => execFileSync("node", [manifestCli, ...args], { stdio: "ignore" });
const roles = { "linux-amd64": ["rootfs-tar"], "macos-arm64": ["rootfs-ext4", "kernel", "initrd"] };
for (const [platform, list] of Object.entries(roles)) {
  for (const role of list)
    writeFileSync(path.join(dir, lib.artifactFile(RV, platform, role)), randomBytes(4096));
  run(
    "part",
    "--dir",
    dir,
    "--platform",
    platform,
    "--runtime-version",
    RV,
    "--pg-major",
    "17",
    "--image-digest",
    `sha256:${(platform === "linux-amd64" ? "a" : "b").repeat(64)}`,
    ...list.flatMap((role) => ["--entry", `${role}=9000,10000`]),
  );
}
run(
  "build",
  "--dir",
  dir,
  "--image-version",
  "2.4.0",
  "--revision",
  "1",
  "--image",
  "docker.io/snapotter/snapotter",
  "--index-digest",
  `sha256:${"c".repeat(64)}`,
  "--min-shell-version",
  "0.1.0",
  "--source-revision",
  "0".repeat(40),
  "--built-at",
  "2026-11-12T03:00:00Z",
);
const base = readFileSync(path.join(dir, "runtime-manifest.json"), "utf8");

function signText(text) {
  const d = mkdtempSync(path.join(work, "s-"));
  writeFileSync(path.join(d, "runtime-manifest.json"), text);
  execFileSync("sh", [signScript, d], {
    env: {
      ...env,
      TAURI_SIGNING_PRIVATE_KEY: keyFile,
      TAURI_SIGNING_PRIVATE_KEY_PASSWORD: "",
      TAURI_CLI: tauri,
    },
    stdio: "ignore",
  });
  return readFileSync(path.join(d, "runtime-manifest.json.sig"), "utf8");
}

function referenceVerdict(bytes, sig, rv) {
  try {
    verifier.verifySignature(bytes, sig, trusted);
    const m = JSON.parse(bytes.toString("utf8"));
    const errors = lib.validateManifest(m);
    if (m.runtime_version !== rv) errors.push("rv");
    if (errors.length === 0 && verifier.compareSemver(m.min_shell_version, "0.1.0") > 0)
      errors.push("shell");
    return errors.length === 0 ? "ok" : "reject";
  } catch {
    return "reject";
  }
}

// linux-amd64's optional disk, as build-runtime.sh writes it, after the tar.
const vhdx =
  (extra = {}) =>
  (m) => {
    const tar = m.artifacts[0];
    m.artifacts.splice(1, 0, {
      ...tar,
      role: "rootfs-vhdx",
      file: lib.artifactFile(RV, "linux-amd64", "rootfs-vhdx"),
      fs_uuid: "4b0c7a52-1f3e-5d6a-9b8c-0d1e2f3a4b5c",
      unpacked_sha256: "e".repeat(64),
      ...extra,
    });
  };
const parsed = () => JSON.parse(base);
const json = (m) => lib.serializeManifest(m);
const edit = (f) => {
  const m = parsed();
  f(m);
  return json(m);
};
const sub = (from, to) => {
  if (!base.includes(from)) throw new Error(`base has no ${from}`);
  return base.replace(from, to);
};
const sigLines = (sig) => Buffer.from(sig.trim(), "base64").toString("utf8").split("\n");
const sigWrap = (lines) => Buffer.from(lines.join("\n")).toString("base64");

// [name, manifest text, expected rv, optional sig mutation]
const cases = [
  ["base", base, RV],
  ["base_compact", JSON.stringify(parsed()), RV],
  ["wrong_rv", base, "2.4.0-r2"],
  [
    "linux_only",
    edit((m) => (m.artifacts = m.artifacts.filter((a) => a.platform === "linux-amd64"))),
    RV,
  ],
  [
    "mac_only",
    edit((m) => (m.artifacts = m.artifacts.filter((a) => a.platform === "macos-arm64"))),
    RV,
  ],
  ["schema2", edit((m) => (m.schema = 2)), RV],
  ["unknown_top", edit((m) => (m.extra = 1)), RV],
  ["proto_top", sub('"schema": 1,', '"schema": 1, "__proto__": {},'), RV],
  ["unknown_artifact", edit((m) => (m.artifacts[0].x = 1)), RV],
  ["missing_pg", edit((m) => delete m.pg_major), RV],
  ["file_traversal", edit((m) => (m.artifacts[0].file = "../x.tar.zst")), RV],
  [
    "file_other_rv",
    edit((m) => (m.artifacts[0].file = lib.artifactFile("2.4.0-r2", "linux-amd64", "rootfs-tar"))),
    RV,
  ],
  [
    "sha_upper",
    edit((m) => (m.artifacts[0].sha256 = m.artifacts[0].sha256.toUpperCase().replace(/^./, "A"))),
    RV,
  ],
  ["size_zero", edit((m) => (m.artifacts[0].size = 0)), RV],
  ["size_float", sub('"size": 4096', '"size": 4096.5'), RV],
  ["size_exp", sub('"size": 4096', '"size": 4.096e3'), RV],
  ["size_unsafe", edit((m) => (m.artifacts[0].size = 2 ** 53)), RV],
  ["size_max_safe", edit((m) => (m.artifacts[0].size = 2 ** 53 - 1)), RV],
  ["pg_low", edit((m) => (m.pg_major = 9)), RV],
  [
    "rv_r0",
    edit((m) => {
      m.runtime_version = "2.4.0-r0";
    }),
    "2.4.0-r0",
  ],
  ["image_upper", edit((m) => (m.image = "Docker.io/x")), RV],
  ["built_at_feb30", edit((m) => (m.built_at = "2026-02-30T00:00:00Z")), RV],
  ["built_at_millis", edit((m) => (m.built_at = "2026-11-12T03:00:00.000Z")), RV],
  ["built_at_leap", edit((m) => (m.built_at = "2024-02-29T23:59:59Z")), RV],
  ["min_shell_newer", edit((m) => (m.min_shell_version = "0.2.0")), RV],
  ["min_shell_leading0", edit((m) => (m.min_shell_version = "0.01.0")), RV],
  [
    "mac_incomplete",
    edit((m) => (m.artifacts = m.artifacts.filter((a) => a.role !== "kernel"))),
    RV,
  ],
  ["mac_mixed_images", edit((m) => (m.artifacts[3].image_digest = `sha256:${"d".repeat(64)}`)), RV],
  ["dup_artifact", edit((m) => m.artifacts.push(m.artifacts[0])), RV],
  ["role_wrong_platform", edit((m) => (m.artifacts[0].role = "kernel")), RV],
  ["platform_unknown", edit((m) => (m.artifacts[0].platform = "constructor")), RV],
  ["empty_artifacts", edit((m) => (m.artifacts = [])), RV],
  ["top_array", "[1]\n", RV],
  ["source_rev_short", edit((m) => (m.source_revision = "abc")), RV],
  ["index_digest_bad", edit((m) => (m.image_index_digest = "sha256:1")), RV],
  ["vhdx", edit(vhdx()), RV],
  ["vhdx_no_uuid", edit(vhdx({ fs_uuid: undefined })), RV],
  ["vhdx_upper_uuid", edit(vhdx({ fs_uuid: "4B0C7A52-1F3E-5D6A-9B8C-0D1E2F3A4B5C" })), RV],
  ["vhdx_short_hash", edit(vhdx({ unpacked_sha256: "e" })), RV],
  ["vhdx_on_mac", edit(vhdx({ platform: "macos-arm64" })), RV],
  [
    "vhdx_without_tar",
    edit((m) => {
      vhdx()(m);
      m.artifacts.splice(0, 1);
    }),
    RV,
  ],
  ["vhdx_other_image", edit(vhdx({ image_digest: `sha256:${"d".repeat(64)}` })), RV],
  [
    "uuid_on_tar",
    edit((m) => (m.artifacts[0].fs_uuid = "4b0c7a52-1f3e-5d6a-9b8c-0d1e2f3a4b5c")),
    RV,
  ],
  // Signature-level cases over the untouched manifest.
  [
    "sig_legacy_label",
    base,
    RV,
    (l) => {
      const b = Buffer.from(l[1], "base64");
      b.write("Ed", 0, "latin1");
      l[1] = b.toString("base64");
    },
  ],
  [
    "sig_comment_changed",
    base,
    RV,
    (l) => {
      l[2] = "trusted comment: timestamp:1\tfile:x";
    },
  ],
  [
    "sig_global_flipped",
    base,
    RV,
    (l) => {
      const b = Buffer.from(l[3], "base64");
      b[0] ^= 1;
      l[3] = b.toString("base64");
    },
  ],
  [
    "sig_extra_line",
    base,
    RV,
    (l) => {
      l.splice(4, 0, "extra");
    },
  ],
  [
    "sig_missing_global",
    base,
    RV,
    (l) => {
      l.splice(3, 1);
    },
  ],
  [
    "sig_crlf",
    base,
    RV,
    (l) => {
      for (let i = 0; i < l.length; i++) l[i] = `${l[i]}\r`;
    },
  ],
  [
    "sig_loose_b64",
    base,
    RV,
    (l) => {
      l[1] = ` ${l[1]}`;
    },
  ],
  [
    "sig_keyid_changed",
    base,
    RV,
    (l) => {
      const b = Buffer.from(l[1], "base64");
      b[2] ^= 1;
      l[1] = b.toString("base64");
    },
  ],
];

const STRICTER = new Set(["size_exp"]);
const verdicts = [];
for (const [name, text, rv, mutate] of cases) {
  let sig = signText(text);
  if (mutate) {
    const l = sigLines(sig);
    mutate(l);
    sig = sigWrap(l);
  }
  writeFileSync(path.join(out, `${name}.json`), text);
  writeFileSync(path.join(out, `${name}.json.sig`), sig);
  // Sizes written as floats or exponents are plain numbers to JSON.parse,
  // but the shell takes integers only (Plan 2 L1 review): it must refuse.
  const verdict = referenceVerdict(Buffer.from(text), sig, rv);
  verdicts.push(`${name} ${STRICTER.has(name) && verdict === "ok" ? "stricter" : verdict} ${rv}`);
}
// A signature over different bytes: the tampered file signed, the base served.
const otherSig = signText(base.replace("4096", "4097"));
writeFileSync(path.join(out, "sig_other_bytes.json"), base);
writeFileSync(path.join(out, "sig_other_bytes.json.sig"), otherSig);
verdicts.push(`sig_other_bytes ${referenceVerdict(Buffer.from(base), otherSig, RV)} ${RV}`);
writeFileSync(path.join(out, "verdicts.txt"), `${verdicts.join("\n")}\n`);
console.log(verdicts.join("\n"));
