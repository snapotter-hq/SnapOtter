import { chmodSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ENGINE_CRASHED_CODE,
  engineCrashError,
  engineCrashSignal,
  isEngineCrash,
  wrapWithMemoryLimit,
} from "../../../packages/shared/src/server/subprocess-limit.js";
import { SafeError } from "../../../packages/shared/src/tool-errors.js";

const KEY = "SUBPROCESS_MEMORY_LIMIT_MB";
const orig = process.env[KEY];

/**
 * The preflight calls fs directly, so the test substitutes the two probes with
 * wrappers that delegate to the real built-in unless an override is installed.
 * That surfaces an errno a real filesystem will not produce on demand.
 */
const fsState = vi.hoisted(() => ({
  statSync: null as null | ((path: string) => { isFile: () => boolean }),
  accessSync: null as null | ((path: string, mode?: number) => void),
}));

vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();
  return {
    ...actual,
    statSync: ((...args: Parameters<typeof actual.statSync>) =>
      fsState.statSync
        ? fsState.statSync(String(args[0]))
        : actual.statSync(...args)) as typeof actual.statSync,
    accessSync: ((...args: Parameters<typeof actual.accessSync>) =>
      fsState.accessSync
        ? fsState.accessSync(String(args[0]), args[1])
        : actual.accessSync(...args)) as typeof actual.accessSync,
  };
});

interface FsOverrides {
  statSync?: (path: string) => { isFile: () => boolean };
  accessSync?: (path: string, mode?: number) => void;
}

function fakeFs(overrides: FsOverrides = {}) {
  const previous = {
    statSync: fsState.statSync,
    accessSync: fsState.accessSync,
  };
  fsState.statSync = overrides.statSync ?? (() => ({ isFile: () => true }));
  fsState.accessSync = overrides.accessSync ?? (() => {});
  return {
    mockRestore() {
      fsState.statSync = previous.statSync;
      fsState.accessSync = previous.accessSync;
    },
  };
}

/**
 * #1310: under the shim the shell starts fine and a bad binary path only
 * surfaces as exit 126/127, so the errno-coded spawn failure callers key on
 * (ENOENT, EACCES) never happens. The wrapper has to reproduce it itself.
 */
describe("wrapWithMemoryLimit preflight", () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "snapotter-subprocess-limit-"));
    process.env[KEY] = "64";
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    if (orig === undefined) delete process.env[KEY];
    else process.env[KEY] = orig;
  });

  it("throws ENOENT for a path that does not exist, as a direct spawn would", () => {
    const missing = join(dir, "not-qpdf");
    expect(() => wrapWithMemoryLimit(missing, ["--check"])).toThrow(
      expect.objectContaining({ code: "ENOENT", message: expect.stringContaining(missing) }),
    );
  });

  it("throws EACCES for a file without the execute bit and for a directory", () => {
    const plain = join(dir, "qpdf");
    writeFileSync(plain, "#!/bin/sh\n");
    chmodSync(plain, 0o644);
    expect(() => wrapWithMemoryLimit(plain, [])).toThrow(
      expect.objectContaining({ code: "EACCES" }),
    );
    expect(() => wrapWithMemoryLimit(dir, [])).toThrow(expect.objectContaining({ code: "EACCES" }));
  });

  /**
   * #1396: a symlink loop is not a missing file or a permission problem. The
   * preflight has to surface the errno a direct spawn would so the operator
   * looks in the right place.
   */
  it("throws ELOOP for a symlink loop, as a direct spawn would", () => {
    const loop = join(dir, "loop");
    symlinkSync("loop", loop);
    expect(() => wrapWithMemoryLimit(loop, [])).toThrow(
      expect.objectContaining({ code: "ELOOP", message: expect.stringContaining(loop) }),
    );
  });

  /**
   * #1396: the execute probe used to flatten every failure to EACCES. A real
   * symlink loop fails statSync first, so stub the builtin fs to reach the
   * probe and give it an I/O error.
   */
  it("propagates the errno of a failed execute probe instead of always saying EACCES", () => {
    const ioError = Object.assign(new Error("EIO: i/o error, access"), { code: "EIO" });
    const spy = fakeFs({
      accessSync: () => {
        throw ioError;
      },
    });
    try {
      expect(() => wrapWithMemoryLimit(join(dir, "qpdf"), [])).toThrow(
        expect.objectContaining({ code: "EIO" }),
      );
    } finally {
      spy.mockRestore();
    }
  });

  it("falls back to EACCES when the execute probe fails without a code", () => {
    const spy = fakeFs({
      accessSync: () => {
        throw new Error("probe failed without an errno");
      },
    });
    try {
      expect(() => wrapWithMemoryLimit(join(dir, "qpdf"), [])).toThrow(
        expect.objectContaining({ code: "EACCES" }),
      );
    } finally {
      spy.mockRestore();
    }
  });

  it("falls back to ENOENT when the stat fails without a code", () => {
    const spy = fakeFs({
      statSync: () => {
        throw new Error("stat failed without an errno");
      },
    });
    try {
      expect(() => wrapWithMemoryLimit(join(dir, "qpdf"), [])).toThrow(
        expect.objectContaining({ code: "ENOENT" }),
      );
    } finally {
      spy.mockRestore();
    }
  });

  it("wraps an executable path", () => {
    const exe = join(dir, "qpdf");
    writeFileSync(exe, "#!/bin/sh\n");
    chmodSync(exe, 0o755);
    const [bin, args] = wrapWithMemoryLimit(exe, ["--check"]);
    expect(bin).toBe("/bin/sh");
    expect(args.slice(4)).toEqual([exe, "--check"]);
  });

  it("leaves a bare command name to the shell's PATH lookup", () => {
    const [, args] = wrapWithMemoryLimit("definitely-not-on-path-1310", ["-v"]);
    expect(args.slice(4)).toEqual(["definitely-not-on-path-1310", "-v"]);
  });

  it("does not probe when the limit is off", () => {
    delete process.env[KEY];
    const missing = join(dir, "not-qpdf");
    expect(wrapWithMemoryLimit(missing, ["--check"])).toEqual([missing, ["--check"]]);
  });
});

describe("wrapWithMemoryLimit", () => {
  afterEach(() => {
    if (orig === undefined) delete process.env[KEY];
    else process.env[KEY] = orig;
  });

  it("returns the command unchanged when the limit is unset (default)", () => {
    delete process.env[KEY];
    expect(wrapWithMemoryLimit("ffmpeg", ["-i", "a.mp4"])).toEqual(["ffmpeg", ["-i", "a.mp4"]]);
  });

  it("returns the command unchanged when the limit is 0 or non-numeric", () => {
    process.env[KEY] = "0";
    expect(wrapWithMemoryLimit("gs", ["-dSAFER"])).toEqual(["gs", ["-dSAFER"]]);
    process.env[KEY] = "not-a-number";
    expect(wrapWithMemoryLimit("gs", ["-dSAFER"])).toEqual(["gs", ["-dSAFER"]]);
  });

  it("wraps in an ulimit -v sh shim (limit in KB) when a positive MB limit is set", () => {
    process.env[KEY] = "512";
    const [bin, args] = wrapWithMemoryLimit("ffmpeg", ["-i", "in.mp4", "out.mp4"]);
    expect(bin).toBe("/bin/sh");
    expect(args[0]).toBe("-c");
    expect(args[1]).toContain("ulimit -v");
    expect(args[1]).toContain('exec "$@"');
    // sh -c <script> sh <kb> <realbin> <realargs...>
    expect(args.slice(2)).toEqual(["sh", String(512 * 1024), "ffmpeg", "-i", "in.mp4", "out.mp4"]);
  });

  it("passes user args positionally so a crafted arg is never re-parsed by the shell", () => {
    process.env[KEY] = "256";
    const [, args] = wrapWithMemoryLimit("gs", ["-sOutputFile=/x/$(whoami).pdf"]);
    // The metacharacter-laden value is a positional param, not part of the script body.
    expect(args[1]).not.toContain("whoami");
    expect(args).toContain("-sOutputFile=/x/$(whoami).pdf");
  });
});

describe("engine crash classification (#4684)", () => {
  it.each(["SIGSEGV", "SIGBUS", "SIGFPE", "SIGABRT", "SIGTRAP", "SIGSYS", "SIGILL"] as const)(
    "treats a %s exit as a crash",
    (signal) => {
      expect(engineCrashSignal(null, signal)).toBe(signal);
    },
  );

  it("leaves SIGKILL, SIGTERM, a numeric exit, and a clean exit to the other branches", () => {
    expect(engineCrashSignal(null, "SIGKILL")).toBeNull();
    expect(engineCrashSignal(null, "SIGTERM")).toBeNull();
    expect(engineCrashSignal(null, null)).toBeNull();
    expect(engineCrashSignal(139, "SIGSEGV")).toBeNull();
    expect(engineCrashSignal(0, null)).toBeNull();
  });

  it("builds a constant-message bug SafeError with the signal and output tail on the cause", () => {
    const err = engineCrashError(
      "The thing crashed.",
      "thing",
      "SIGSEGV",
      `${"x".repeat(2000)}tail\n`,
    );
    expect(err).toBeInstanceOf(SafeError);
    expect(err).toMatchObject({
      message: "The thing crashed.",
      kind: "bug",
      code: ENGINE_CRASHED_CODE,
      statusCode: 500,
    });
    expect((err as { syscall?: unknown }).syscall).toBeUndefined();
    const cause = err.cause as Error & { signal?: string };
    expect(cause.signal).toBe("SIGSEGV");
    expect(cause.message.startsWith("thing exited SIGSEGV: ")).toBe(true);
    expect(cause.message.endsWith("tail")).toBe(true);
    expect(cause.message.length).toBeLessThan(1100);
  });

  it("marks SIGILL operational and drops the colon when there is no output", () => {
    const err = engineCrashError("The thing crashed.", "thing", "SIGILL", "  \n");
    expect(err.kind).toBe("operational");
    expect((err.cause as Error).message).toBe("thing exited SIGILL");
  });

  it("recognises a crash by its marker and code, and nothing else", () => {
    const err = engineCrashError("The thing crashed.", "thing", "SIGABRT", "");
    expect(isEngineCrash(err)).toBe(true);
    expect(
      isEngineCrash(
        Object.assign(new Error("copy"), { isSafeMessage: true, code: "ENGINE_CRASHED" }),
      ),
    ).toBe(true);
    expect(isEngineCrash(new SafeError("other", { code: "timeout" }))).toBe(false);
    expect(isEngineCrash(Object.assign(new Error("x"), { code: "ENGINE_CRASHED" }))).toBe(false);
    expect(isEngineCrash(null)).toBe(false);
  });
});
