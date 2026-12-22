// Installs, starts, stops and inspects the desktop app on one system, for the
// update gate. Everything is asserted from outside the app: its log, its
// files and the version the system reports.
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

export const FLEET_MARKER = "snapotter-fleet-test-build";
export const MINUTE = 60_000;

export function sh(cmd, args, options = {}) {
  const res = spawnSync(cmd, args, { encoding: "utf8", maxBuffer: 1 << 26, ...options });
  if (res.error) throw res.error;
  return { status: res.status, out: `${res.stdout ?? ""}${res.stderr ?? ""}`.trim() };
}

export function must(cmd, args, options) {
  const res = sh(cmd, args, options);
  if (res.status !== 0) {
    throw new Error(`${cmd} ${args.join(" ")} failed (${res.status}): ${res.out}`);
  }
  return res.out;
}

/** Polls until `probe` returns something truthy, and says what never happened. */
export async function until(what, probe, timeout = 3 * MINUTE) {
  const deadline = Date.now() + timeout;
  for (;;) {
    const value = await probe();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await delay(250);
  }
}

const sha256 = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");
const read = (file) => (existsSync(file) ? readFileSync(file, "utf8") : "");
const powershell = (command) =>
  must("powershell", ["-NoProfile", "-NonInteractive", "-Command", command]);

/** Per-system pieces. `version()` is what the system says is installed. */
function system(format, work) {
  const xdg = path.join(work, "xdg-data");
  if (format === "appimage") {
    const target = path.join(work, "SnapOtter.AppImage");
    return {
      root: path.join(xdg, "snapotter"),
      env: { XDG_DATA_HOME: xdg },
      command: target,
      process: "snapotter",
      install(file) {
        copyFileSync(file, target);
        chmodSync(target, 0o755);
      },
      // An AppImage is one file, so its content is the version.
      version: () => sha256(target),
      expected: (file) => sha256(file),
      verify() {},
    };
  }
  if (format === "deb") {
    return {
      root: path.join(xdg, "snapotter"),
      env: { XDG_DATA_HOME: xdg },
      command: "/usr/bin/snapotter",
      process: "snapotter",
      install: (file) =>
        must("sudo", ["apt-get", "install", "-y", "--allow-downgrades", path.resolve(file)]),
      version: () => /^Version: (.+)$/mu.exec(must("dpkg", ["-s", "snapotter"]))[1],
      expected: (_file, version) => version,
      verify() {},
    };
  }
  if (format === "macos") {
    const app = "/Applications/SnapOtter.app";
    const plist = path.join(app, "Contents/Info.plist");
    return {
      root: path.join(os.homedir(), "Library/Application Support/SnapOtter"),
      env: {},
      command: path.join(app, "Contents/MacOS/snapotter-desktop"),
      process: "snapotter-desktop",
      installed: () => existsSync(app),
      install(file) {
        const mount = path.join(work, "dmg");
        mkdirSync(mount, { recursive: true });
        must("hdiutil", ["attach", "-nobrowse", "-readonly", "-mountpoint", mount, file]);
        try {
          rmSync(app, { recursive: true, force: true });
          must("ditto", [path.join(mount, "SnapOtter.app"), app]);
        } finally {
          must("hdiutil", ["detach", mount]);
        }
      },
      version: () =>
        must("/usr/libexec/PlistBuddy", ["-c", "Print :CFBundleShortVersionString", plist]),
      expected: (_file, version) => version,
      verify(signed) {
        must("codesign", ["--verify", "--deep", "--strict", app]);
        if (signed) must("spctl", ["--assess", "--type", "execute", "--verbose", app]);
      },
    };
  }
  if (format === "windows") {
    const root = path.join(os.homedir(), "AppData/Local/SnapOtter");
    const exe = path.join(root, "snapotter-desktop.exe");
    return {
      root,
      env: {},
      command: exe,
      process: "snapotter-desktop.exe",
      install: (file) => must(path.resolve(file), ["/S"]),
      version: () =>
        powershell(
          "(Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\SnapOtter').DisplayVersion",
        ),
      expected: (_file, version) => version,
      verify(signed) {
        const status = powershell(
          `(Get-AuthenticodeSignature -LiteralPath '${exe.replaceAll("'", "''")}').Status`,
        );
        if (signed && status !== "Valid") throw new Error(`the updated exe's signature: ${status}`);
      },
    };
  }
  throw new Error(`unknown package format: ${format}`);
}

export class App {
  constructor(format, work, { keepData = false } = {}) {
    this.format = format;
    this.work = work;
    this.windows = format === "windows";
    Object.assign(this, system(format, work));
    this.logFile = path.join(this.root, "logs/shell.log");
    this.config = path.join(this.root, "shell.json");
    if (!keepData && (existsSync(this.root) || this.installed?.())) {
      throw new Error(
        `SnapOtter is already on this machine (${this.root}); this test needs one without it`,
      );
    }
  }

  running() {
    if (this.windows) {
      return sh("tasklist", ["/NH", "/FI", `IMAGENAME eq ${this.process}`]).out.includes(
        this.process,
      );
    }
    return sh("pgrep", ["-x", this.process]).status === 0;
  }

  /** Starts the app with empty logs, so what a test reads is from this launch on. */
  launch(env = {}, args = []) {
    if (this.running()) throw new Error("the app is still running from the previous step");
    for (const name of ["shell.log", "shell.log.1"]) {
      rmSync(path.join(this.root, "logs", name), { force: true });
    }
    const out = openSync(path.join(this.work, "app-output.log"), "a");
    const child = spawn(this.command, args, {
      detached: true,
      stdio: ["ignore", out, out],
      env: { ...process.env, ...this.env, ...env },
    });
    child.on("error", (e) => console.error(`could not start the app: ${e.message}`));
    child.unref();
  }

  currentLog() {
    return read(this.logFile);
  }

  /** The launch before the app restarted itself; empty until it has. */
  previousLog() {
    return read(`${this.logFile}.1`);
  }

  log() {
    return `${this.previousLog()}${this.currentLog()}`;
  }

  waitForLog(pattern, timeout) {
    return until(`${pattern} in shell.log`, () => pattern.exec(this.log()), timeout);
  }

  async stop({ force = false } = {}) {
    if (this.windows) sh("taskkill", ["/F", "/T", "/IM", this.process]);
    else sh("pkill", [force ? "-KILL" : "-TERM", "-x", this.process]);
    await until("the app to exit", () => !this.running(), 3 * MINUTE);
  }

  readConfig() {
    return JSON.parse(readFileSync(this.config, "utf8"));
  }

  /** What went wrong, for the job log. The session token never reaches these files. */
  diagnose() {
    console.log(`--- shell.log (${this.root})\n${this.log() || "(empty)"}`);
    console.log(`--- app output\n${read(path.join(this.work, "app-output.log")).slice(-8000)}`);
    if (existsSync(this.root)) console.log(`--- data folder: ${readdirSync(this.root).join(" ")}`);
  }

  seed(config, sentinel) {
    mkdirSync(this.root, { recursive: true });
    writeFileSync(this.config, `${JSON.stringify(config, null, 2)}\n`);
    writeFileSync(path.join(this.root, sentinel.name), sentinel.text);
  }

  readFile(name) {
    return read(path.join(this.root, name));
  }
}
