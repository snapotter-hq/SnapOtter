// Appended to updater.mjs with its main() cut off (updates.sh).
const PHASE = process.env.DEB_PHASE;
const BEFORE = join(RUN, "deb-before.json");
const version = () => shOk("dpkg-query", ["-W", "-f", "${Version}", "snapotter"]);
const profile = () => execFileSync("sudo", ["cat", "/sys/kernel/security/apparmor/profiles"], { encoding: "utf8" }).split("\n").filter((l) => /snapotter/u.test(l)).join("; ");
const sudo = (args) => { try { return execFileSync("sudo", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }); } catch (e) { return `FAILED ${e.status}: ${e.stdout}${e.stderr}`; } };

async function main() {
  const { DEB_NEW, OPENED } = process.env;
  const port = 18499;
  const fixture = buildUpdateFixture({ repo: REPO, dir: join(DIR, "fixture"), installer: UPDATE_APP, currentVersion: "2.4.0", port, target: APPIMAGE_TARGET });
  // A real latest.json lists the .deb under its own key.
  const latest = JSON.parse(readFileSync(join(fixture.dir, "good/latest.json"), "utf8"));
  latest.platforms["linux-x86_64-deb"] = latest.platforms["linux-x86_64"];
  const { writeFileSync } = await import("node:fs");
  writeFileSync(join(fixture.dir, "good/latest.json"), JSON.stringify(latest));
  const hits = [];
  const server = await serve(fixture.dir, port, hits);
  try {
    const { from } = await checkAgainst(fixture.endpoints.good, fixture.publicKey, OFFERED);
    check("the .deb is offered the update", true, `installed ${version()}`);
    const before = await state();
    await clickDialog("Update available", 2, "deb-offer");
    await waitFor("the browser to be asked", () => existsSync(OPENED), 20_000).catch(() => {});
    const url = existsSync(OPENED) ? readFileSync(OPENED, "utf8").trim() : "nothing opened";
    check("the button opens the download page", url === "https://snapotter.com/download", url);
    check("the app downloads no package itself", hits.every((h) => h.endsWith("latest.json")), hits.join(" "));
    check("nothing was installed", version() === "2.4.0" && !logSince(from).includes("installed 2.4.1"));

    console.log("--- upgrade while the app runs");
    const pids = appPids();
    console.log(DEB_NEW ? sudo(["dpkg", "-i", DEB_NEW]) : sudo(["env", "DEBIAN_FRONTEND=noninteractive", "apt-get", "install", "-y", "--only-upgrade", "snapotter"]));
    check("the package is 2.4.1", version() === "2.4.1", version());
    check("the running app survived the upgrade", appPids().join() === pids.join());
    check("its data still answers", (await state().catch((e) => e.message)) === before);
    check("the AppArmor profile is loaded", profile() !== "", profile());
    await quit();
    const old = appPids();
    const again = await checkAgainst(fixture.endpoints.good, fixture.publicKey, /updates: (up to date|\S+ is available|check failed)[^\n]*/u);
    check("the new version starts and is up to date", old.length === 0 && again.line === "updates: up to date", again.line);
    const after = await state();
    check("settings, instance and results survive", after === before, after);
    await quit();
    check("quit leaves no runtime behind", shOk("pgrep", ["-u", UID, "-f", "desktop-linux-init"]) === "");
  } finally {
    server.close();
  }
}

try {
  await main();
} catch (e) {
  check("the phase ran to the end", false, e.message);
  shOk("import", ["-window", "root", join(EVIDENCE, `deb-${PHASE}-failure.png`)]);
  for (const p of appPids()) shOk("kill", ["-TERM", p]);
}
console.log(`deb ${PHASE}: ${failed === 0 ? "ALL PASSED" : `${failed} FAILED`}`);
process.exit(failed === 0 ? 0 : 1);
