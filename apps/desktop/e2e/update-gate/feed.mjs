// A local update feed for the update gate. The packages are the candidate's
// own bytes and latest.json comes from the release pipeline's scripts
// (sign-release.sh), signed with a throwaway key the old test build is told to
// trust. Nothing here can sign for a real release.
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { assemble, DL_BASE, releaseFiles } from "../../../../scripts/desktop/desktop-release.mjs";
import { downgradeVersion, nextVersion } from "../windows/update-fixture.mjs";

const TARGETS = {
  windows: { role: "windows", platforms: ["windows-x86_64-nsis", "windows-x86_64"] },
  macos: { role: "macosUpdater", platforms: ["darwin-aarch64-app", "darwin-aarch64"] },
  appimage: { role: "appimage", platforms: ["linux-x86_64-appimage", "linux-x86_64"] },
  deb: { role: "deb", platforms: ["linux-x86_64-deb"] },
};

/** What the app is served. Every name but `good` is an update that is broken on purpose. */
export const MODES = [
  "good", // the candidate, as the pipeline would publish it
  "tampered", // one byte changed after signing
  "wrong-signer", // signed properly, by a key the app doesn't know
  "older", // a lower version, validly signed for that version
  "relabelled", // the candidate presented as a higher version than it was signed for
  "cut", // the connection drops halfway through the package
  "stalled", // half the package arrives, then nothing more
  "dead", // validly signed, but not a working app
];

const posix = (p) => p.split(path.sep).join("/");

function run(cmd, args, env) {
  const res = spawnSync(cmd, args, { encoding: "utf8", env: { ...process.env, ...env } });
  if (res.error) throw res.error;
  if (res.status !== 0) {
    throw new Error(`${cmd} ${args[0]} failed (${res.status}): ${res.stdout}${res.stderr}`.trim());
  }
  return res.stdout;
}

/** Signs with Tauri's own signer, through sh so the .bin shim works on Windows too. */
function tauri(cli, args, env = {}) {
  const inherited = { ...process.env, CI: "true", ...env };
  delete inherited.TAURI_SIGNING_PRIVATE_KEY;
  const res = spawnSync("sh", [cli, ...args], { encoding: "utf8", env: inherited });
  if (res.error) throw res.error;
  if (res.status !== 0) throw new Error(`tauri ${args[1]} failed: ${res.stdout}${res.stderr}`);
}

function newKey(cli, file) {
  tauri(cli, ["signer", "generate", "--ci", "--force", "--write-keys", posix(file), "-p", ""]);
  return { file, publicKey: readFileSync(`${file}.pub`, "utf8").trim() };
}

function sign(cli, key, file, version) {
  rmSync(`${file}.sig`, { force: true });
  tauri(cli, ["signer", "sign", "--app-version", version, posix(file)], {
    TAURI_SIGNING_PRIVATE_KEY_PATH: posix(key.file),
    TAURI_SIGNING_PRIVATE_KEY_PASSWORD: "",
  });
  return readFileSync(`${file}.sig`, "utf8").trim();
}

/** Flips one byte in the middle, past any header an installer checks for itself. */
export function tamper(bytes) {
  const out = Buffer.from(bytes);
  out[Math.floor(out.length / 2)] ^= 0xff;
  return out;
}

/** The answer each mode gives, from the pipeline's own latest.json. */
export function answers({ latest, format, version, bytes, dead, signatures }) {
  const { platforms } = TARGETS[format];
  const withEntry = (change, entry = {}) => {
    const next = { ...structuredClone(latest), ...change };
    for (const p of platforms) next.platforms[p] = { ...next.platforms[p], ...entry };
    return next;
  };
  const good = { latest, bytes };
  return {
    good,
    tampered: { latest, bytes: tamper(bytes) },
    "wrong-signer": { latest: withEntry({}, { signature: signatures.foreign }), bytes },
    older: {
      latest: withEntry({ version: signatures.lower }, { signature: signatures.older }),
      bytes,
    },
    relabelled: { latest: withEntry({ version: nextVersion(version) }), bytes },
    cut: { ...good, stop: "destroy" },
    stalled: { ...good, stop: "hold" },
    dead: { latest: withEntry({}, { signature: signatures.dead }), bytes: dead },
  };
}

/**
 * Copies the candidate, signs it the way the publish job does, and derives the
 * broken variants. `candidate` may hold only this system's packages (a pull
 * request build); the others are then filled in with placeholders that are
 * never served.
 */
export async function buildFeed({ repo, candidate, version, oldVersion, format, work }) {
  const dir = path.join(work, "release");
  rmSync(work, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const wanted = Object.values(releaseFiles(version));
  for (const name of wanted) {
    const from = path.join(candidate, name);
    if (existsSync(from)) copyFileSync(from, path.join(dir, name));
    else writeFileSync(path.join(dir, name), `placeholder for ${name}\n`);
  }
  const { role } = TARGETS[format];
  const file = path.join(dir, releaseFiles(version)[role]);
  if (!existsSync(path.join(candidate, path.basename(file)))) {
    throw new Error(`the candidate has no ${path.basename(file)}`);
  }

  const cli = posix(path.join(repo, "apps/desktop/node_modules/.bin/tauri"));
  const keys = path.join(work, "keys");
  mkdirSync(keys);
  const current = newKey(cli, path.join(keys, "current"));
  const next = newKey(cli, path.join(keys, "next"));
  const foreign = newKey(cli, path.join(keys, "foreign"));
  const trusted = path.join(work, "trusted.json");
  writeFileSync(trusted, JSON.stringify({ current: current.publicKey, next: next.publicKey }));

  await assemble({ dir, version, target: "production" });
  run(
    "sh",
    [posix(path.join(repo, "scripts/desktop/sign-release.sh")), posix(dir), version, "production"],
    {
      TAURI_SIGNING_PRIVATE_KEY: posix(current.file),
      TAURI_SIGNING_PRIVATE_KEY_PASSWORD: "",
      TAURI_CLI: cli,
      RELEASE_KEYS: posix(trusted),
    },
  );
  const latest = JSON.parse(readFileSync(path.join(dir, "latest.json"), "utf8"));
  const bytes = readFileSync(file);

  const extra = path.join(work, "extra");
  mkdirSync(extra);
  const copy = path.join(extra, path.basename(file));
  copyFileSync(file, copy);
  const lower = downgradeVersion(oldVersion);
  const signatures = {
    foreign: sign(cli, foreign, copy, version),
    older: sign(cli, current, copy, lower),
    lower,
  };
  const dead = Buffer.from("not an app\n".repeat(1000));
  writeFileSync(copy, dead);
  signatures.dead = sign(cli, current, copy, version);
  rmSync(keys, { recursive: true, force: true });

  return {
    file,
    publicKey: current.publicKey,
    answers: answers({ latest, format, version, bytes, dead, signatures }),
  };
}

/**
 * Serves one mode at a time. `requests` lists what the app asked for since the
 * last `serve`, and `halfway` resolves once half the package has gone out.
 */
export async function startFeed(feed) {
  let mode = null;
  let requests = [];
  let reached = () => {};
  let halfway = Promise.resolve();
  const held = new Set();
  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    requests.push(url.pathname);
    const answer = feed.answers[mode];
    if (!answer) return res.writeHead(503).end();
    if (url.pathname === "/latest.json") {
      const body = JSON.stringify(answer.latest).replaceAll(DL_BASE, `http://${req.headers.host}`);
      return res.writeHead(200, { "content-type": "application/json" }).end(body);
    }
    if (path.posix.basename(url.pathname) !== path.basename(feed.file)) {
      return res.writeHead(404).end();
    }
    const { bytes, stop } = answer;
    res.writeHead(200, { "content-length": bytes.length });
    if (!stop) return res.end(bytes);
    res.write(bytes.subarray(0, Math.floor(bytes.length / 2)), () => {
      reached();
      if (stop === "destroy") res.destroy();
      else held.add(res);
    });
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address();
  const release = () => {
    for (const res of held) res.destroy();
    held.clear();
  };
  return {
    endpoint: `http://127.0.0.1:${port}/latest.json`,
    publicKey: feed.publicKey,
    serve(next) {
      if (!MODES.includes(next)) throw new Error(`unknown feed mode: ${next}`);
      release();
      mode = next;
      requests = [];
      halfway = new Promise((resolve) => {
        reached = resolve;
      });
    },
    halfway: () => halfway,
    /** Whether the package itself was asked for. */
    packageRequested: () => requests.some((p) => p !== "/latest.json"),
    close() {
      release();
      server.closeAllConnections();
      return new Promise((resolve) => server.close(resolve));
    },
  };
}
