import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Regression guard for #5800: the persistent sidecar runs scripts in its own
// process space, so a script that reads fd 0 used to reach the dispatcher's
// request stream. A read there blocks on (or swallows) the next request line,
// and the request loop waits forever for input a grandchild consumed. These
// tests drive the real dispatcher over real pipes and pin two contracts: a
// dispatched script never sees the request stream, and the dispatcher exits
// once its stdin closes.

const here = dirname(fileURLToPath(import.meta.url));
const pythonDir = resolve(here, "../../../packages/ai/python");
// The dispatcher resolves scripts relative to its own directory, so the probe
// has to live beside dispatcher.py. test_sidecar_wire.py writes a throwaway
// script the same way.
const probeScript = "zzz_dispatcher_stdin_probe";
const probePath = resolve(pythonDir, `${probeScript}.py`);
// The allowlist is the sidecar's security boundary, so the throwaway probe is
// let in the same way test_sidecar_wire.py does it: a wrapper imports the real
// dispatcher, widens ALLOWED_SCRIPTS for this process only, and runs its loop.
const mainWrapper = "zzz_dispatcher_stdin_main";
const mainWrapperPath = resolve(pythonDir, `${mainWrapper}.py`);

// A dispatched script holds the request loop, so the bound has to cover the
// whole handshake. A hang here means the dispatcher is wedged, which is the
// bug: fail with a message instead of hanging the fork. Kept well under
// vitest's 30s test timeout so a wedged child reports which wait timed out.
const HANG_BOUND_MS = 8_000;

const probeSource = `"""Throwaway probe written by tests/unit/ai/dispatcher-stdin.test.ts.

Runs inside the real dispatcher and reports whether the dispatcher's request
stream on fd 0 is reachable while a script runs.
"""
import json
import os
import select
import sys


def _stdin_is_null_device():
    try:
        devnull = os.stat(os.devnull)
        stdin = os.fstat(0)
    except OSError:
        return False
    return (stdin.st_dev, stdin.st_ino) == (devnull.st_dev, devnull.st_ino)


# Tell the test the script is running, so it can queue a second request while
# this one holds the loop.
print("[stdin-probe] started", file=sys.stderr, flush=True)

# select() only polls file descriptors on POSIX; on Windows it takes sockets,
# and os.read() on a text-mode fd can fail. Neither changes the assertion the
# test makes, so treat both as "nothing to read".
try:
    readable = bool(select.select([0], [], [], 2.0)[0])
except (OSError, ValueError):
    readable = False
data = b""
if readable:
    try:
        data = os.read(0, 4096)
    except OSError:
        data = b""
print(json.dumps({
    "stdinReadable": readable,
    "stdinBytes": len(data),
    "stdinIsNullDevice": _stdin_is_null_device(),
}))
`;

function pythonAvailable(): boolean {
  try {
    execFileSync("python3", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

interface LineFeed {
  next(): Promise<string>;
}

/** Split a byte stream into lines, buffering lines that arrive before a reader. */
function lineFeed(stream: NodeJS.ReadableStream): LineFeed {
  const buffered: string[] = [];
  const waiters: Array<(line: string) => void> = [];
  let partial = "";
  stream.setEncoding("utf8");
  stream.on("data", (chunk: string) => {
    partial += chunk;
    const parts = partial.split("\n");
    partial = parts.pop() ?? "";
    for (const part of parts) {
      const waiter = waiters.shift();
      if (waiter) waiter(part);
      else buffered.push(part);
    }
  });
  return {
    next() {
      const line = buffered.shift();
      if (line !== undefined) return Promise.resolve(line);
      return new Promise((resolveLine) => waiters.push(resolveLine));
    },
  };
}

async function withinBound<T>(promise: Promise<T>, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`timed out after ${HANG_BOUND_MS}ms waiting for ${what}`)),
          HANG_BOUND_MS,
        );
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function startDispatcher(): { proc: ChildProcess; stdout: LineFeed; stderr: LineFeed } {
  const proc = spawn("python3", [mainWrapperPath], {
    stdio: ["pipe", "pipe", "pipe"],
    env: { ...process.env, DISPATCHER_PROFILE: "docs" },
  });
  return {
    proc,
    stdout: lineFeed(proc.stdout as NodeJS.ReadableStream),
    stderr: lineFeed(proc.stderr as NodeJS.ReadableStream),
  };
}

async function waitForLine(feed: LineFeed, match: string): Promise<void> {
  for (;;) {
    const line = await feed.next();
    if (line.includes(match)) return;
  }
}

function send(proc: ChildProcess, id: string, script: string): void {
  proc.stdin?.write(`${JSON.stringify({ id, script, args: [] })}\n`);
}

function kill(proc: ChildProcess): void {
  if (proc.exitCode === null && proc.signalCode === null) proc.kill("SIGKILL");
}

beforeAll(() => {
  writeFileSync(probePath, probeSource);
  writeFileSync(
    mainWrapperPath,
    `import dispatcher\n\ndispatcher.ALLOWED_SCRIPTS = set(dispatcher.ALLOWED_SCRIPTS) | {"${probeScript}"}\ndispatcher.main()\n`,
  );
});

afterAll(() => {
  rmSync(probePath, { force: true });
  rmSync(mainWrapperPath, { force: true });
});

describe("sidecar dispatcher stdin (#5800)", () => {
  it.runIf(pythonAvailable())("withholds the request stream from a dispatched script", async () => {
    const { proc, stdout, stderr } = startDispatcher();
    try {
      await withinBound(waitForLine(stderr, '"ready"'), "dispatcher readiness");

      send(proc, "probe", probeScript);
      await withinBound(waitForLine(stderr, "[stdin-probe] started"), "probe script start");
      // Queued while the probe holds the loop, so it really is pending in the
      // pipe (or not, when fd 0 is isolated) while the probe looks at stdin.
      send(proc, "after-probe", "doc_pagecount");

      const probeResponse = JSON.parse(await withinBound(stdout.next(), "probe response"));
      expect(probeResponse.id).toBe("probe");
      const probe = JSON.parse(probeResponse.stdout);
      expect(probe.stdinBytes).toBe(0);
      expect(probe.stdinIsNullDevice).toBe(true);

      // The queued request survives: nothing consumed it out of the pipe.
      const queuedResponse = JSON.parse(
        await withinBound(stdout.next(), "queued request response"),
      );
      expect(queuedResponse.id).toBe("after-probe");
    } finally {
      kill(proc);
    }
  });

  it.runIf(pythonAvailable())("exits once its stdin closes", async () => {
    const { proc, stderr } = startDispatcher();
    try {
      const exited = new Promise<number>((resolveExit) => {
        proc.once("exit", (code) => resolveExit(code ?? -1));
      });
      await withinBound(waitForLine(stderr, '"ready"'), "dispatcher readiness");
      proc.stdin?.end();
      expect(await withinBound(exited, "dispatcher exit after stdin closes")).toBe(0);
    } finally {
      kill(proc);
    }
  });
});
