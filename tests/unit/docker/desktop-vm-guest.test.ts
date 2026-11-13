// What the macOS VM's guest scripts add on top of Plan 2's overlay test:
// the clock, the test-only control commands, the swap disk and /tmp on the
// data disk. Runs the Python helpers through python3, so it needs no VM.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const GUEST = path.join(process.cwd(), "docker/desktop/overlay/macos-arm64/opt/snapotter-vm");
const LISTENER = path.join(GUEST, "stop_listener.py");
const INIT = readFileSync(path.join(GUEST, "vm-init.sh"), "utf8");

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

describe("vm-init.sh", () => {
  it("parses as POSIX sh", () => {
    expect(spawnSync("sh", ["-n", path.join(GUEST, "vm-init.sh")]).status).toBe(0);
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
