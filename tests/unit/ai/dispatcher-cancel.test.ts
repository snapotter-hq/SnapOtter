import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Regression guard for #6432: cancelling one request on the shared dispatcher
// must stop that script cooperatively instead of SIGTERMing the whole process,
// so queued and next requests keep the warm Python child.

const here = dirname(fileURLToPath(import.meta.url));
const pythonDir = resolve(here, "../../../packages/ai/python");
const suffix = `${process.pid}_${Date.now()}`;
const probeScript = `zzz_dispatcher_cancel_probe_${suffix}`;
const probePath = resolve(pythonDir, `${probeScript}.py`);
const mainWrapper = `zzz_dispatcher_cancel_main_${suffix}`;
const mainWrapperPath = resolve(pythonDir, `${mainWrapper}.py`);

const HANG_BOUND_MS = 3_000;

const probeSource = `"""Throwaway probe written by tests/unit/ai/dispatcher-cancel.test.ts."""
import json
import sys
import time

print("[cancel-probe] started", file=sys.stderr, flush=True)
try:
    deadline = time.time() + 30
    while time.time() < deadline:
        time.sleep(0.05)
except KeyboardInterrupt:
    print("[cancel-probe] interrupted", file=sys.stderr, flush=True)
    raise
print(json.dumps({"success": True, "finished": True}))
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

describe("sidecar dispatcher cooperative cancel (#6432)", () => {
  it.runIf(pythonAvailable())(
    "cancels one request without killing the shared dispatcher",
    async () => {
      const cancelFile = join(tmpdir(), `snapotter-ai-cancel-${randomUUID()}.flag`);
      const { proc, stdout, stderr } = startDispatcher();
      try {
        await withinBound(waitForLine(stderr, '"ready"'), "dispatcher readiness");

        proc.stdin?.write(
          `${JSON.stringify({ id: "slow", script: probeScript, args: [], _cancelFile: cancelFile })}\n`,
        );
        await withinBound(waitForLine(stderr, "[cancel-probe] started"), "probe start");
        writeFileSync(cancelFile, "1");

        const response = JSON.parse(await withinBound(stdout.next(), "canceled response"));
        expect(response.id).toBe("slow");
        expect(response.exitCode).toBe(1);
        expect(JSON.parse(response.stdout)).toEqual({ success: false, error: "canceled" });
        expect(existsSync(cancelFile)).toBe(false);
        expect(proc.exitCode).toBeNull();

        proc.stdin?.write(`${JSON.stringify({ id: "after", script: "doc_health", args: [] })}\n`);
        const next = JSON.parse(await withinBound(stdout.next(), "next request response"));
        expect(next.id).toBe("after");
        expect(next.exitCode).toBe(0);
        expect(JSON.parse(next.stdout)).toEqual({ ok: true });
        expect(proc.exitCode).toBeNull();
      } finally {
        kill(proc);
        rmSync(cancelFile, { force: true });
      }
    },
  );
});
