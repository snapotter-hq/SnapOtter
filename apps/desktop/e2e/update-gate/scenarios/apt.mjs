// The .deb: the app can't replace itself without root, so it links to the
// download page and apt does the update. The repository is made by the real
// apt-repo.sh, into a folder instead of the bucket and with a throwaway key.
import { randomUUID } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { MINUTE, must, sh } from "../app.mjs";
import { tamper } from "../feed.mjs";
import { assertStillThere, connect, makeSomething } from "../library.mjs";

export const CASES = ["tampered", "cut", "wrong-signer", "older", "good"];
export const SERVES = CASES;
const LIST = "/etc/apt/sources.list.d/snapotter-update-gate.list";
/** apt-repo.sh insists on bucket settings; folder-bucket.sh never uses them. */
const BUCKET_SETTINGS = ["R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET"];

function newAptKey(work, name) {
  const home = path.join(work, `gpg-${name}`);
  rmSync(home, { recursive: true, force: true });
  mkdirSync(home, { mode: 0o700 });
  const env = { ...process.env, GNUPGHOME: home };
  const gpg = ["--batch", "--pinentry-mode", "loopback", "--passphrase", ""];
  const user = `Update gate ${name}`;
  must("gpg", [...gpg, "--quick-generate-key", user, "rsa3072", "sign", "0"], { env });
  const armored = must("gpg", [...gpg, "--armor", "--export-secret-keys"], { env });
  const file = path.join(work, `${name}.asc`);
  writeFileSync(file, `${must("gpg", ["--batch", "--armor", "--export"], { env })}\n`);
  const listed = must("gpg", ["--batch", "--with-colons", "--list-keys"], { env });
  const [, fingerprint] = /^fpr:(?:[^:]*:){8}([0-9A-F]{40}):/mu.exec(listed);
  sh("gpgconf", ["--kill", "gpg-agent"], { env });
  return { armored, file, fingerprint };
}

/** Publishes one .deb with apt-repo.sh and returns the repository folder. */
function publish({ repo, work, name, deb, version, key }) {
  const dir = path.join(work, `apt-${name}`);
  const input = path.join(dir, "in");
  const bucket = path.join(dir, "bucket");
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(input, { recursive: true });
  mkdirSync(bucket);
  copyFileSync(deb, path.join(input, `snapotter_${version}_amd64.deb`));
  must("bash", [path.join(repo, "scripts/desktop/apt-repo.sh"), input, version, "production"], {
    env: {
      ...process.env,
      ...Object.fromEntries(BUCKET_SETTINGS.map((setting) => [setting, randomUUID()])),
      AWS: path.join(repo, "apps/desktop/e2e/update-gate/folder-bucket.sh"),
      BUCKET_DIR: bucket,
      // It reads back what it uploaded from the public address.
      SNAPOTTER_DL_BASE: pathToFileURL(bucket).href,
      APT_GPG_PRIVATE_KEY: key.armored,
      APT_KEY_FPR: key.fingerprint,
    },
  });
  return path.join(bucket, "apt");
}

/** `apt update` for this repository alone, then the upgrade a user would run. */
function upgrade(source, keyFile) {
  const line = `deb [arch=amd64 signed-by=${keyFile}] ${source} stable main\n`;
  must("sudo", ["tee", LIST], { input: line });
  // The work folder can be private, so apt reads the key and the files as root.
  const only = [
    `Dir::Etc::sourcelist=${LIST}`,
    "Dir::Etc::sourceparts=-",
    "APT::Sandbox::User=root",
  ];
  const options = only.flatMap((option) => ["-o", option]);
  must("sudo", ["apt-get", "clean"]);
  const update = sh("sudo", ["apt-get", "update", ...options]);
  const install = sh("sudo", [
    "apt-get",
    "install",
    "-y",
    "--only-upgrade",
    ...options,
    "snapotter",
  ]);
  const out = `${update.out}\n${install.out}`;
  console.log(out);
  return out;
}

export async function run(ctx) {
  const { app, feed, step, cases, repo, work } = ctx;
  let made;

  if (ctx.engine) {
    await step("the old version installs the engine and saves a file", async () => {
      const session = path.join(ctx.work, "session.json");
      app.launch({ ...ctx.env, SNAPOTTER_TEST_SESSION_FILE: session }, ["--resume-setup"]);
      made = await makeSomething(await connect(app, session, 45 * MINUTE), repo);
      await app.stop();
    });
  }

  await step("the app finds the update and downloads nothing by itself", async () => {
    feed.serve("good");
    app.launch(ctx.env);
    await app.waitForLog(/updates: .* is available/u);
    await app.stop();
    if (feed.packageRequested()) throw new Error("a .deb install downloaded the package itself");
    ctx.assertOld();
  });

  const updated = async () => {
    ctx.assertNew();
    // None of the test's settings: this is the app a user has.
    app.launch();
    await ctx.assertRunsAsNew();
    if (made) await assertStillThere(app, made);
    await app.stop();
  };

  if (ctx.live) {
    await step("good: apt upgrades from the staged repository", async () => {
      const res = await fetch(`${ctx.live.apt}/snapotter.asc`);
      if (!res.ok) throw new Error(`the staged apt key answered ${res.status}`);
      const file = path.join(work, "staged.asc");
      writeFileSync(file, await res.text());
      upgrade(ctx.live.apt, file);
      await updated();
    });
    return { made };
  }

  const key = newAptKey(work, "trusted");
  const name = `snapotter_${ctx.version}_amd64.deb`;
  const deb = path.join(ctx.candidate, name);
  const genuine = (folder, signer = key) =>
    publish({ repo, work, name: folder, deb, version: ctx.version, key: signer });
  /** A genuine repository whose .deb was changed after the index was signed. */
  const damaged = (folder, change) => {
    const dir = genuine(folder);
    writeFileSync(path.join(dir, "pool/main/s/snapotter", name), change(readFileSync(deb)));
    return dir;
  };
  const sources = {
    good: () => genuine("good"),
    tampered: () => damaged("tampered", tamper),
    cut: () => damaged("cut", (bytes) => bytes.subarray(0, Math.floor(bytes.length / 2))),
    "wrong-signer": () => genuine("wrong-signer", newAptKey(work, "foreign")),
    older: () => publish({ repo, work, name: "older", deb: ctx.old, version: ctx.oldVersion, key }),
  };
  const source = (c) => `file:${sources[ctx.served(c)]()}`;

  const reasons = {
    tampered: /Hash Sum mismatch|unexpected size/iu,
    cut: /unexpected size|Hash Sum mismatch/iu,
    "wrong-signer": /NO_PUBKEY|not signed/iu,
  };
  for (const c of cases.filter((c) => c in reasons)) {
    await step(`${c}: apt refuses it, and the old version stays`, async () => {
      const out = upgrade(source(c), key.file);
      ctx.assertOld();
      const reason = reasons[c].exec(out);
      if (!reason) throw new Error("apt changed nothing, but not because of the package");
      return reason[0];
    });
  }
  if (cases.includes("good")) {
    await step("good: apt upgrades, the new version starts and keeps its data", async () => {
      upgrade(source("good"), key.file);
      await updated();
    });
  }
  if (cases.includes("older")) {
    await step("older: apt doesn't go back a version", async () => {
      ctx.assertNew();
      upgrade(source("older"), key.file);
      ctx.assertNew();
    });
  }
  must("sudo", ["rm", "-f", LIST]);
  return { made };
}
