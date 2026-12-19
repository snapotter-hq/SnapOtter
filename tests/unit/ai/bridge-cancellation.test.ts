import { type ChildProcess, spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { existsSync } from "node:fs";
import { Writable } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("node:child_process", () => ({ spawn: vi.fn() }));

interface MockProcess {
  process: ChildProcess;
  stdinWrites: string[];
  stdout: EventEmitter;
  stderr: EventEmitter;
  emit: (event: string, ...args: unknown[]) => void;
}

function createMockProcess(): MockProcess {
  const stdinWrites: string[] = [];
  const stdin = new Writable({
    write(chunk, _encoding, callback) {
      stdinWrites.push(chunk.toString());
      callback();
    },
  });
  const stdout = new EventEmitter();
  const stderr = new EventEmitter();
  const process = new EventEmitter() as unknown as ChildProcess;
  Object.assign(process, {
    stdin,
    stdout,
    stderr,
    pid: 12345,
    killed: false,
    kill: vi.fn(() => {
      (process as { killed: boolean }).killed = true;
      return true;
    }),
  });
  return {
    process,
    stdinWrites,
    stdout,
    stderr,
    emit: (event, ...args) => process.emit(event, ...args),
  };
}

describe("Python bridge cancellation", () => {
  let shutdownDispatcher: (() => void) | undefined;

  beforeEach(() => {
    vi.resetModules();
    vi.mocked(spawn).mockReset();
    delete process.env.PROCESSING_TIMEOUT_S;
  });

  afterEach(() => {
    shutdownDispatcher?.();
    shutdownDispatcher = undefined;
    delete process.env.PROCESSING_TIMEOUT_S;
    vi.restoreAllMocks();
  });

  it("aborts and terminates a per-request Python process even when timeouts are unlimited", async () => {
    process.env.PROCESSING_TIMEOUT_S = "0";
    const dispatcher = createMockProcess();
    const request = createMockProcess();
    vi.mocked(spawn).mockReturnValueOnce(dispatcher.process).mockReturnValueOnce(request.process);

    const bridge = await import("../../../packages/ai/src/bridge.js");
    shutdownDispatcher = bridge.shutdownDispatcher;
    const controller = new AbortController();
    const result = bridge.runPythonWithProgress("test.py", [], { signal: controller.signal });

    controller.abort("job canceled");
    request.stdout.emit("data", Buffer.from('{"success":true}\n'));
    request.emit("close", 0, null);

    await expect(result).rejects.toMatchObject({ name: "AbortError" });
    expect(request.process.kill).toHaveBeenCalledWith("SIGTERM");
  });

  it("aborts a dispatcher request without killing the shared dispatcher and ignores its stale response", async () => {
    const dispatcher = createMockProcess();
    vi.mocked(spawn).mockReturnValue(dispatcher.process);

    const bridge = await import("../../../packages/ai/src/bridge.js");
    shutdownDispatcher = bridge.shutdownDispatcher;
    const ready = bridge.initDispatcher();
    dispatcher.stderr.emit("data", Buffer.from('{"ready":true,"gpu":false}\n'));
    await ready;

    const controller = new AbortController();
    const result = bridge.runPythonWithProgress("test.py", [], { signal: controller.signal });
    const request = JSON.parse(dispatcher.stdinWrites.at(-1) ?? "{}") as {
      id?: string;
      _cancelFile?: string;
    };
    expect(request.id).toBeTruthy();
    expect(typeof request._cancelFile).toBe("string");

    controller.abort("job canceled");
    await expect(result).rejects.toMatchObject({ name: "AbortError" });
    expect(dispatcher.process.kill).not.toHaveBeenCalled();
    expect(bridge.getDispatcherStatus()).toMatchObject({ running: true, ready: true });
    expect(existsSync(request._cancelFile as string)).toBe(true);

    // The canceled request's response arrives later; it is dropped, cleans up
    // the sentinel, and does not count as a script failure.
    dispatcher.stdout.emit(
      "data",
      Buffer.from(
        `${JSON.stringify({ id: request.id, exitCode: 1, stdout: '{"success":false,"error":"canceled"}' })}\n`,
      ),
    );
    expect(existsSync(request._cancelFile as string)).toBe(false);
    expect(bridge.getDispatcherStatus()).toMatchObject({
      running: true,
      ready: true,
      consecutiveCrashes: 0,
      consecutiveScriptFailures: 0,
    });

    // The same child serves the next request.
    const next = bridge.runPythonWithProgress("next.py", []);
    const nextRequest = JSON.parse(dispatcher.stdinWrites.at(-1) ?? "{}") as { id?: string };
    dispatcher.stdout.emit(
      "data",
      Buffer.from(
        `${JSON.stringify({ id: nextRequest.id, exitCode: 0, stdout: '{"success":true}' })}\n`,
      ),
    );
    await expect(next).resolves.toMatchObject({ stdout: '{"success":true}' });
    expect(spawn).toHaveBeenCalledTimes(1);
  });

  it("terminates only the active ENOENT fallback attempt when cancellation races startup", async () => {
    const dispatcher = createMockProcess();
    const missingVenvPython = createMockProcess();
    const fallbackPython = createMockProcess();
    vi.mocked(spawn)
      .mockReturnValueOnce(dispatcher.process)
      .mockReturnValueOnce(missingVenvPython.process)
      .mockReturnValueOnce(fallbackPython.process);

    const bridge = await import("../../../packages/ai/src/bridge.js");
    shutdownDispatcher = bridge.shutdownDispatcher;
    const controller = new AbortController();
    const result = bridge.runPythonWithProgress("test.py", [], { signal: controller.signal });

    const enoent = Object.assign(new Error("spawn ENOENT"), { code: "ENOENT" });
    missingVenvPython.emit("error", enoent);
    controller.abort("job canceled");
    fallbackPython.stdout.emit("data", Buffer.from('{"success":true}\n'));
    fallbackPython.emit("close", 0, null);
    missingVenvPython.emit("close", null, "SIGTERM");

    await expect(result).rejects.toMatchObject({ name: "AbortError" });
    expect(fallbackPython.process.kill).toHaveBeenCalledWith("SIGTERM");
    expect(missingVenvPython.process.kill).not.toHaveBeenCalled();
  });

  it("forwards signal from runDocsScript to the docs dispatcher run", async () => {
    const dispatcher = createMockProcess();
    const request = createMockProcess();
    vi.mocked(spawn).mockReturnValueOnce(dispatcher.process).mockReturnValueOnce(request.process);

    const bridge = await import("../../../packages/ai/src/bridge.js");
    const controller = new AbortController();
    const result = bridge.runDocsScript(
      "doc_html_pdf",
      { path: "/in.html", out: "/out.pdf", mode: "html" },
      { signal: controller.signal, timeoutMs: 120_000 },
    );

    controller.abort("job canceled");
    request.stdout.emit("data", Buffer.from('{"ok":true}\n'));
    request.emit("close", 0, null);

    await expect(result).rejects.toMatchObject({ name: "AbortError" });
    expect(request.process.kill).toHaveBeenCalledWith("SIGTERM");
    await bridge.shutdownDocsDispatcher();
  });

  it("runDocsScript passes undefined options when opts is omitted or empty, and maps timeoutMs/signal individually", async () => {
    const bridge = await import("../../../packages/ai/src/bridge.js");
    const runSpy = vi
      .spyOn(bridge.getDocsDispatcher(), "run")
      .mockResolvedValue({ stdout: '{"ok":true}', stderr: "" });

    await bridge.runDocsScript("doc_pagecount", { path: "/a.pdf" });
    expect(runSpy).toHaveBeenLastCalledWith("doc_pagecount.py", ['{"path":"/a.pdf"}'], undefined);

    await bridge.runDocsScript("doc_pagecount", { path: "/a.pdf" }, {});
    expect(runSpy).toHaveBeenLastCalledWith("doc_pagecount.py", ['{"path":"/a.pdf"}'], undefined);

    await bridge.runDocsScript("doc_pagecount", { path: "/a.pdf" }, { timeoutMs: 45_000 });
    expect(runSpy).toHaveBeenLastCalledWith("doc_pagecount.py", ['{"path":"/a.pdf"}'], {
      timeout: 45_000,
    });

    const ac = new AbortController();
    await bridge.runDocsScript("doc_pagecount", { path: "/a.pdf" }, { signal: ac.signal });
    expect(runSpy).toHaveBeenLastCalledWith("doc_pagecount.py", ['{"path":"/a.pdf"}'], {
      signal: ac.signal,
    });

    await bridge.shutdownDocsDispatcher();
  });

  it("keeps the shared docs dispatcher alive when a sibling docs request aborts", async () => {
    const docsDispatcherProc = createMockProcess();
    vi.mocked(spawn).mockReturnValue(docsDispatcherProc.process);

    const bridge = await import("../../../packages/ai/src/bridge.js");
    const ready = bridge.getDocsDispatcher().init();
    docsDispatcherProc.stderr.emit("data", Buffer.from('{"ready":true,"gpu":false}\n'));
    await ready;

    const canceledAc = new AbortController();
    const siblingAc = new AbortController();
    const canceledRun = bridge.runDocsScript(
      "doc_sign",
      { input: "/a.pdf", output: "/a-out.pdf", signatures: ["s.png"], placements: [] },
      { signal: canceledAc.signal },
    );
    const siblingRun = bridge.runDocsScript(
      "doc_pagecount",
      { path: "/b.pdf" },
      { signal: siblingAc.signal },
    );
    expect(docsDispatcherProc.stdinWrites).toHaveLength(2);
    const [canceledRequest, siblingRequest] = docsDispatcherProc.stdinWrites.map(
      (line) => JSON.parse(line) as { id?: string },
    );

    canceledAc.abort("user canceled job A");
    await expect(canceledRun).rejects.toMatchObject({ name: "AbortError" });
    expect(docsDispatcherProc.process.kill).not.toHaveBeenCalled();
    expect(bridge.getDocsDispatcher().getStatus()).toMatchObject({ running: true, ready: true });

    docsDispatcherProc.stdout.emit(
      "data",
      Buffer.from(
        `${JSON.stringify({ id: canceledRequest?.id, exitCode: 1, stdout: '{"success":false,"error":"canceled"}' })}\n`,
      ),
    );
    docsDispatcherProc.stdout.emit(
      "data",
      Buffer.from(
        `${JSON.stringify({ id: siblingRequest?.id, exitCode: 0, stdout: '{"pages":5}' })}\n`,
      ),
    );

    await expect(siblingRun).resolves.toBe('{"pages":5}');
    expect(spawn).toHaveBeenCalledTimes(1);
    expect(bridge.getDocsDispatcher().getStatus()).toMatchObject({
      running: true,
      ready: true,
      consecutiveCrashes: 0,
      consecutiveScriptFailures: 0,
    });
    await bridge.shutdownDocsDispatcher();
  });

  it("discards the cancel sentinel when the child closes after a cancel", async () => {
    const dispatcher = createMockProcess();
    vi.mocked(spawn).mockReturnValue(dispatcher.process);

    const bridge = await import("../../../packages/ai/src/bridge.js");
    shutdownDispatcher = bridge.shutdownDispatcher;
    const ready = bridge.initDispatcher();
    dispatcher.stderr.emit("data", Buffer.from('{"ready":true,"gpu":false}\n'));
    await ready;

    const controller = new AbortController();
    const result = bridge.runPythonWithProgress("test.py", [], { signal: controller.signal });
    const request = JSON.parse(dispatcher.stdinWrites.at(-1) ?? "{}") as { _cancelFile?: string };
    const cancelFile = request._cancelFile as string;

    controller.abort("job canceled");
    await expect(result).rejects.toMatchObject({ name: "AbortError" });
    expect(existsSync(cancelFile)).toBe(true);

    dispatcher.emit("close", 0, null);
    expect(existsSync(cancelFile)).toBe(false);
    expect(bridge.getDispatcherStatus()).toMatchObject({
      running: false,
      ready: false,
      consecutiveCrashes: 0,
    });
  });

  it("kills the shared dispatcher when a canceled script never answers within the grace period", async () => {
    vi.useFakeTimers();
    try {
      const dispatcher = createMockProcess();
      vi.mocked(spawn).mockReturnValue(dispatcher.process);

      const bridge = await import("../../../packages/ai/src/bridge.js");
      shutdownDispatcher = bridge.shutdownDispatcher;
      const ready = bridge.initDispatcher();
      dispatcher.stderr.emit("data", Buffer.from('{"ready":true,"gpu":false}\n'));
      await vi.advanceTimersByTimeAsync(60);
      await ready;

      const controller = new AbortController();
      const result = bridge.runPythonWithProgress("test.py", [], { signal: controller.signal });
      const request = JSON.parse(dispatcher.stdinWrites.at(-1) ?? "{}") as {
        _cancelFile?: string;
      };
      const cancelFile = request._cancelFile as string;

      controller.abort("job canceled");
      await expect(result).rejects.toMatchObject({ name: "AbortError" });
      expect(dispatcher.process.kill).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(30_000);
      expect(dispatcher.process.kill).toHaveBeenCalledWith("SIGTERM");
      expect(existsSync(cancelFile)).toBe(false);
      expect(bridge.getDispatcherStatus()).toMatchObject({
        running: false,
        ready: false,
        consecutiveCrashes: 0,
      });

      dispatcher.emit("close", null, "SIGTERM");
      expect(bridge.getDispatcherStatus().consecutiveCrashes).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
