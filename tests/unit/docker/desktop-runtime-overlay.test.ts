import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const root = process.cwd();
const SHIMS = path.join(root, "docker/desktop/overlay/linux-amd64/opt/snapotter-desktop/shim");
const GUEST = path.join(root, "docker/desktop/overlay/macos-arm64/opt/snapotter-vm");
const SH_FILES = [
  `${SHIMS}/s6-setuidgid`,
  `${SHIMS}/chown`,
  `${SHIMS}/install`,
  `${SHIMS}/halt`,
  `${GUEST}/vm-init.sh`,
  `${GUEST}/launch-env.sh`,
  `${GUEST}/disks.sh`,
  "docker/desktop/kernel/pins.sh",
  "docker/desktop/kernel/build-initrd.sh",
];
const PY_FILES = [
  `${GUEST}/vm-net.py`,
  `${GUEST}/stop_listener.py`,
  "docker/desktop/vm/vsock-cmd.py",
];
const EXECUTABLE = [
  "docker/desktop/overlay/linux-amd64/opt/snapotter-desktop/shim/s6-setuidgid",
  "docker/desktop/overlay/linux-amd64/opt/snapotter-desktop/shim/chown",
  "docker/desktop/overlay/linux-amd64/opt/snapotter-desktop/shim/install",
  "docker/desktop/overlay/linux-amd64/opt/snapotter-desktop/shim/halt",
  "docker/desktop/overlay/macos-arm64/opt/snapotter-vm/vm-init.sh",
  "docker/desktop/overlay/macos-arm64/opt/snapotter-vm/vm-net.py",
  "docker/desktop/overlay/macos-arm64/opt/snapotter-vm/stop_listener.py",
  "docker/desktop/build-kernel.sh",
];
const made: string[] = [];
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("desktop runtime overlay", () => {
  it("has shell scripts that parse", () => {
    for (const file of [...SH_FILES, "docker/desktop/build-kernel.sh"]) {
      const shell = file.endsWith("build-kernel.sh") ? "bash" : "sh";
      expect(spawnSync(shell, ["-n", path.resolve(root, file)]).status, file).toBe(0);
    }
  });

  it("has Python scripts that parse", () => {
    for (const file of PY_FILES) {
      const res = spawnSync("python3", [
        "-I",
        "-c",
        "import ast, sys; ast.parse(open(sys.argv[1]).read())",
        path.resolve(root, file),
      ]);
      expect(res.status, file).toBe(0);
    }
  });

  it("keeps every installed script executable in git", () => {
    const listing = execFileSync("git", ["ls-files", "-s", ...EXECUTABLE], { encoding: "utf8" });
    const modes = listing
      .trim()
      .split("\n")
      .map((line) => line.split(/\s+/)[0]);
    expect(modes).toEqual(EXECUTABLE.map(() => "100755"));
  });

  it("install shim drops the owner and group and keeps the mode", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "so-desktop-shim-"));
    made.push(dir);
    const target = path.join(dir, "run", "postgresql");
    const res = spawnSync("sh", [
      `${SHIMS}/install`,
      "-d",
      "-o",
      "postgres",
      "-g",
      "postgres",
      "-m",
      "2775",
      target,
    ]);
    expect(res.status, res.stderr?.toString()).toBe(0);
    expect(statSync(target).mode & 0o7777).toBe(0o2775);
  });

  it("s6-setuidgid shim runs the program as the caller", () => {
    const res = spawnSync("sh", [`${SHIMS}/s6-setuidgid`, "postgres", "printf", "ran"], {
      encoding: "utf8",
    });
    expect(res.stdout).toBe("ran");
  });

  it("chown shim succeeds and changes nothing", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "so-desktop-shim-"));
    made.push(dir);
    const file = path.join(dir, "f");
    writeFileSync(file, "x");
    const before = statSync(file).uid;
    expect(spawnSync("sh", [`${SHIMS}/chown`, "-R", "postgres:postgres", file]).status).toBe(0);
    expect(statSync(file).uid).toBe(before);
  });

  it("stop listener answers ping and stop, and nothing else", () => {
    const probe = [
      "import importlib.util, json, sys",
      "spec = importlib.util.spec_from_file_location('l', sys.argv[1])",
      "m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)",
      "import signal",
      "print(json.dumps([int(signal.SIGUSR1), [[r, s is not None and int(s)] for r, s in (m.handle('ping'), m.handle('stop'), m.handle('diag'))]]))",
    ].join("\n");
    // -B: importing the listener must not leave a __pycache__ in the overlay,
    // which would ship (and build-runtime.sh refuses a dirty overlay).
    const res = spawnSync("python3", ["-I", "-B", "-c", probe, `${GUEST}/stop_listener.py`], {
      encoding: "utf8",
    });
    const [sigusr1, replies] = JSON.parse(res.stdout);
    expect(replies).toEqual([
      ["pong\n", false],
      ["ok\n", sigusr1],
      ["unknown command 'diag'\n", false],
    ]);
  });

  // The pid file is absolute, so never run this where a real launcher left one.
  it.skipIf(existsSync("/run/snapotter-launcher.pid"))(
    "halt shim refuses without a launcher pid",
    () => {
      const res = spawnSync("sh", [`${SHIMS}/halt`], { encoding: "utf8" });
      expect(res.status).toBe(1);
      expect(res.stderr).toContain("no launcher pid");
    },
  );
});

describe("vm-init launch env", () => {
  // launch-env.sh with stand-ins for vm-init's fail (power off) and say.
  const LOAD = [
    'fail() { echo "FATAL: $*"; exit 1; }',
    'say() { echo "$*"; }',
    `. "${GUEST}/launch-env.sh"`,
    'load_launch_env "$1"',
    'printf "desktop=%s token=%s\n" "$SNAPOTTER_DESKTOP" "$SNAPOTTER_DESKTOP_TOKEN"',
  ].join("\n");
  function load(content: string | null) {
    const dir = mkdtempSync(path.join(tmpdir(), "so-desktop-env-"));
    made.push(dir);
    const file = path.join(dir, "env.img");
    if (content !== null)
      writeFileSync(file, Buffer.concat([Buffer.from(content), Buffer.alloc(4096)]));
    return spawnSync("sh", ["-c", LOAD, "sh", file], {
      encoding: "utf8",
      env: { PATH: process.env.PATH },
    });
  }

  it("exports NUL-padded KEY=VALUE lines verbatim", () => {
    const res = load("SNAPOTTER_DESKTOP=1\nSNAPOTTER_DESKTOP_TOKEN=a b$(id)`id`*\n");
    expect(res.status, res.stdout).toBe(0);
    expect(res.stdout).toBe("launch env: 2 variables\ndesktop=1 token=a b$(id)`id`*\n");
  });

  it("fails closed when the disk can't be read", () => {
    const res = load(null);
    expect(res.status).toBe(1);
    expect(res.stdout).toContain("FATAL: read launch env disk");
  });

  it("fails closed when the disk holds no variables", () => {
    const res = load("");
    expect(res.status).toBe(1);
    expect(res.stdout).toContain("FATAL: launch env disk is empty");
  });

  it.each(["PATH", "IFS", "LD_PRELOAD", "LD_LIBRARY_PATH"])("refuses to set %s", (key) => {
    const res = load(`SNAPOTTER_DESKTOP=1\n${key}=/tmp/x\n`);
    expect(res.status).toBe(1);
    expect(res.stdout).toContain(`FATAL: launch env may not set ${key}`);
  });

  it("refuses a line that isn't KEY=VALUE", () => {
    const res = load("snapotter_desktop=1\n");
    expect(res.status).toBe(1);
    expect(res.stdout).toContain("is not KEY=VALUE");
  });
});
