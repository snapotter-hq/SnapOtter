// What the macOS VM's guest scripts add on top of Plan 2's overlay test:
// the clock, the test-only control commands, the swap disk and /tmp on the
// data disk. Runs the Python helpers through python3, so it needs no VM.
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const GUEST = path.join(process.cwd(), "docker/desktop/overlay/macos-arm64/opt/snapotter-vm");
const LISTENER = path.join(GUEST, "stop_listener.py");
const DISKS = path.join(GUEST, "disks.sh");
const INIT = readFileSync(path.join(GUEST, "vm-init.sh"), "utf8");
const ENTRYPOINT = readFileSync(path.join(process.cwd(), "docker/entrypoint.sh"), "utf8");
const ENTRYPOINT_LIB = path.join(process.cwd(), "docker/entrypoint-lib.sh");
// The image's sh is dash; macOS's sh -n is bash in POSIX mode, which accepts more.
const SH = spawnSync("dash", ["-c", ":"]).status === 0 ? "dash" : "sh";

const made: string[] = [];
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function scratch(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "so-vm-guest-"));
  made.push(dir);
  return dir;
}

/** A fake /sys/block: one directory per disk with serial, ro and size files. */
function fakeSysBlock(
  disks: Record<string, { serial: string; ro?: string; size?: string }>,
): string {
  const dir = scratch();
  for (const [name, d] of Object.entries(disks)) {
    mkdirSync(path.join(dir, name));
    writeFileSync(path.join(dir, name, "serial"), `${d.serial}\n`);
    if (d.ro !== undefined) writeFileSync(path.join(dir, name, "ro"), `${d.ro}\n`);
    if (d.size !== undefined) writeFileSync(path.join(dir, name, "size"), `${d.size}\n`);
  }
  return dir;
}

/** Sources disks.sh against a fake /sys/block and runs one snippet. */
function disks(sysBlock: string, snippet: string): { status: number | null; stdout: string } {
  const res = spawnSync(SH, ["-c", `. "$1"\n${snippet}`, "sh", DISKS], {
    encoding: "utf8",
    env: { PATH: process.env.PATH, SYS_BLOCK: sysBlock },
  });
  return { status: res.status, stdout: res.stdout };
}

/** Evaluates one Python expression against the listener module, with JSON args. */
function call(expr: string, args: unknown[] = []): unknown {
  const code = [
    "import importlib.util, json, sys",
    "spec = importlib.util.spec_from_file_location('l', sys.argv[1])",
    "m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)",
    "args = json.loads(sys.argv[2])",
    `print(json.dumps(${expr}))`,
  ].join("\n");
  // -B: importing the listener must not leave a __pycache__ in the overlay,
  // which would ship (and build-runtime.sh refuses a dirty overlay).
  const res = spawnSync("python3", ["-I", "-B", "-c", code, LISTENER, JSON.stringify(args)], {
    encoding: "utf8",
  });
  if (res.status !== 0) throw new Error(`python3 failed: ${res.stderr}`);
  return JSON.parse(res.stdout);
}

// A fake clock: time() is 1793000000.0 (late 2026) and clock_settime records what it was asked.
const FAKE =
  "type('C', (), {'CLOCK_REALTIME': 0, 'set': None, 'time': staticmethod(lambda: 1793000000.0), 'clock_settime': classmethod(lambda c, k, t: setattr(c, 'set', t))})";

describe("stop_listener settime", () => {
  it("sets the clock when it drifted by a second or more", () => {
    expect(call(`(lambda c: [m.settime('1793000005000', c), c.set])(${FAKE})`)).toEqual([
      "ok drift_ms=5000\n",
      1793000005.0,
    ]);
  });

  it("leaves a clock within a second alone", () => {
    expect(call(`(lambda c: [m.settime('1793000000400', c), c.set])(${FAKE})`)).toEqual([
      "ok drift_ms=400\n",
      null,
    ]);
  });

  it("refuses anything but unix milliseconds", () => {
    expect(call(`m.settime('soon', ${FAKE})`)).toBe("error: settime wants unix milliseconds\n");
  });

  it("is reachable through handle", () => {
    expect(call("m.handle('settime x')[0]")).toBe("error: settime wants unix milliseconds\n");
  });
});

describe("stop_listener test-only commands", () => {
  const on = { test_control: true, ignore_stop: false, port: "1349" };

  it("are off unless the boot asked for them", () => {
    expect(call("m.handle('mem')[0]")).toBe("unknown command 'mem'\n");
    expect(call("m.handle('fill 1')[0]")).toBe("unknown command 'fill 1'\n");
  });

  it("answer when the boot asked for them", () => {
    expect(call("m.handle('fill x', args[0])[0]", [on])).toBe("error: fill wants MiB\n");
  });

  it("can ignore a stop, for the HardStop test", () => {
    expect(call("m.handle('stop', args[0])", [{ ...on, ignore_stop: true }])).toEqual([
      "ignored\n",
      null,
    ]);
  });
});

describe("disks.sh", () => {
  const SWAP = { serial: "snapotter-swap", ro: "0", size: "4194304" };

  it("finds a disk by its serial, whatever its vd letter", () => {
    const sys = fakeSysBlock({
      vda: { serial: "snapotter-root" },
      vdc: { serial: "snapotter-swap" },
    });
    expect(disks(sys, "disk_by_serial snapotter-swap")).toEqual({
      status: 0,
      stdout: "/dev/vdc\n",
    });
    expect(disks(sys, "disk_by_serial snapotter-data").status).toBe(1);
  });

  it("accepts a small writable swap disk, up to 4 GiB", () => {
    expect(disks(fakeSysBlock({ vdc: SWAP }), "swap_disk_ok /dev/vdc").status).toBe(0);
    const max = fakeSysBlock({ vdc: { ...SWAP, size: "8388608" } });
    expect(disks(max, "swap_disk_ok /dev/vdc").status).toBe(0);
  });

  it("refuses a read-only, oversized, empty or unreadable disk", () => {
    for (const bad of [
      { ...SWAP, ro: "1" },
      { ...SWAP, size: "8388609" },
      { ...SWAP, size: "536870912" },
      { ...SWAP, size: "0" },
      { ...SWAP, size: "x" },
      { serial: "snapotter-swap", ro: "0" },
      { serial: "snapotter-swap", size: "4194304" },
    ]) {
      expect(
        disks(fakeSysBlock({ vdc: bad }), "swap_disk_ok /dev/vdc").status,
        JSON.stringify(bad),
      ).toBe(1);
    }
  });

  it("refuses a disk whose serial isn't snapotter-swap, like the library", () => {
    const sys = fakeSysBlock({ vdb: { serial: "snapotter-data", ro: "0", size: "4194304" } });
    expect(disks(sys, "swap_disk_ok /dev/vdb").status).toBe(1);
    expect(disks(sys, "swap_disk_ok /dev/vdz").status).toBe(1);
  });
});

describe("entrypoint.sh data sweep", () => {
  /** Runs chown_data_entries with a chown stand-in that logs its arguments. */
  function sweep(entries: string[], extra = ""): string[] {
    const dir = scratch();
    const data = path.join(dir, "data");
    const bin = path.join(dir, "bin");
    mkdirSync(bin);
    for (const e of entries) mkdirSync(path.join(data, e), { recursive: true });
    const log = path.join(dir, "chown.log");
    writeFileSync(
      path.join(bin, "chown"),
      `#!/bin/sh\nfor a in "$@"; do printf '%s\\n' "$a"; done >> "${log}"\n`,
    );
    chmodSync(path.join(bin, "chown"), 0o755);
    const res = spawnSync(
      SH,
      ["-c", `. "$1"\nchown_data_entries "$2" ${extra}`, "sh", ENTRYPOINT_LIB, data],
      {
        encoding: "utf8",
        env: { PATH: `${bin}:${process.env.PATH}` },
      },
    );
    expect(res.status, res.stderr).toBe(0);
    return readFileSync(log, "utf8")
      .trim()
      .split("\n")
      .filter((a) => a.startsWith(data))
      .map((a) => path.relative(data, a))
      .sort();
  }

  it("never hands the VM's /tmp (.vm-tmp) to the API's user", () => {
    expect(sweep(["files", "logs", ".vm-tmp"])).toEqual(["files", "logs"]);
  });

  it("keeps the embedded carve-outs passed to it", () => {
    expect(sweep(["files", "postgres", ".vm-tmp"], "! -name postgres")).toEqual(["files"]);
  });

  it("sweeps /data through chown_data_entries in both modes", () => {
    expect(ENTRYPOINT.match(/chown_data_entries \/data/g)).toHaveLength(2);
    expect(ENTRYPOINT).not.toMatch(/chown -R snapotter:snapotter \/data\b/);
    expect(ENTRYPOINT).not.toMatch(/find \/data [^\n]*-exec chown/);
  });
});

describe("vm-init.sh", () => {
  it("parses as POSIX sh", () => {
    for (const file of ["vm-init.sh", "disks.sh"]) {
      expect(spawnSync(SH, ["-n", path.join(GUEST, file)]).status, file).toBe(0);
    }
  });

  it("finds every disk by its serial", () => {
    for (const serial of ["snapotter-root", "snapotter-data", "snapotter-swap", "snapotter-env"]) {
      expect(INIT).toContain(`disk_by_serial ${serial}`);
    }
  });

  it("keeps swap off the data disk and /tmp on it", () => {
    expect(INIT).not.toContain(".swapfile");
    expect(INIT).toContain("mount --bind /data/.vm-tmp /tmp");
    expect(INIT).not.toMatch(/mount -t tmpfs[^\n]* \/tmp\b/);
  });

  it("mounts /data with discard and raises the open-file limit", () => {
    expect(INIT).toMatch(/mount -t ext4 -o [^ ]*discard[^ ]* "\$data" \/data/);
    expect(INIT).toContain("ulimit -n 1048576");
  });

  it("never uses set -e, because PID 1 exiting panics the kernel", () => {
    expect(INIT).not.toMatch(/^\s*set -[a-z]*e/m);
  });
});
