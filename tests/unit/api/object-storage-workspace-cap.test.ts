import { existsSync } from "node:fs";
import { chmod, mkdir, mkdtemp, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import { env } from "../../../apps/api/src/config.js";
import {
  assertLocalCapacity,
  computeWorkspaceUsedBytes,
  deleteObject,
  deletePrefix,
  isOverWorkspaceCap,
  putObject,
  putObjectStream,
  setWorkspaceReclaimer,
  workspaceHeadroomBytes,
} from "../../../apps/api/src/lib/object-storage.js";

const isRoot = typeof process.getuid === "function" && process.getuid() === 0;

// Lets a test hold a workspace walk at one file, to interleave it with a delete.
const statGate = vi.hoisted(() => ({
  before: null as ((path: string) => Promise<void>) | null,
}));

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  const stat = (async (...args: Parameters<typeof actual.stat>) => {
    await statGate.before?.(String(args[0]));
    return actual.stat(...args);
  }) as typeof actual.stat;
  return { ...actual, stat, default: { ...actual, stat } };
});

describe("isOverWorkspaceCap", () => {
  it("is disabled (never over) when maxGb is 0", () => {
    expect(isOverWorkspaceCap(999 * 1024 ** 3, 0)).toBe(false);
  });

  it("is false when usage is under the cap", () => {
    expect(isOverWorkspaceCap(5 * 1024 ** 3, 10)).toBe(false);
  });

  it("is true when usage exceeds the cap", () => {
    expect(isOverWorkspaceCap(11 * 1024 ** 3, 10)).toBe(true);
  });
});

describe("computeWorkspaceUsedBytes", () => {
  let root = "";
  afterEach(async () => {
    if (root) await rm(root, { recursive: true, force: true });
    root = "";
  });

  it("sums file sizes across uploads/ and outputs/ job dirs", async () => {
    root = await mkdtemp(join(tmpdir(), "snapotter-wscap-"));
    await mkdir(join(root, "uploads", "job1"), { recursive: true });
    await mkdir(join(root, "outputs", "job2"), { recursive: true });
    await writeFile(join(root, "uploads", "job1", "a.bin"), Buffer.alloc(1000));
    await writeFile(join(root, "outputs", "job2", "b.bin"), Buffer.alloc(2000));
    expect(await computeWorkspaceUsedBytes(root)).toBe(3000);
  });

  it("returns 0 for an empty or missing workspace", async () => {
    root = await mkdtemp(join(tmpdir(), "snapotter-wscap-"));
    expect(await computeWorkspaceUsedBytes(root)).toBe(0);
    expect(await computeWorkspaceUsedBytes(join(root, "nope"))).toBe(0);
  });

  it.skipIf(isRoot)(
    "propagates a permission fault when a prefix root or job directory is unreadable (#2753)",
    async () => {
      root = await mkdtemp(join(tmpdir(), "snapotter-wscap-perm-"));
      const jobDir = join(root, "outputs", "job1");
      await mkdir(jobDir, { recursive: true });
      await writeFile(join(jobDir, "big.bin"), Buffer.alloc(2048));

      await chmod(jobDir, 0o000);
      try {
        await expect(computeWorkspaceUsedBytes(root)).rejects.toMatchObject({
          code: expect.stringMatching(/^(EACCES|EPERM)$/),
        });
      } finally {
        await chmod(jobDir, 0o755).catch(() => {});
      }

      const outputsRoot = join(root, "outputs");
      await chmod(outputsRoot, 0o000);
      try {
        await expect(computeWorkspaceUsedBytes(root)).rejects.toMatchObject({
          code: expect.stringMatching(/^(EACCES|EPERM)$/),
        });
      } finally {
        await chmod(outputsRoot, 0o755).catch(() => {});
      }
    },
  );

  it("propagates non-ENOENT readdir and stat faults while ignoring ENOENT mid-walk (#2753)", async () => {
    root = await mkdtemp(join(tmpdir(), "snapotter-wscap-eio-"));
    await mkdir(join(root, "uploads", "kept-job"), { recursive: true });
    await mkdir(join(root, "uploads", "vanished-job"), { recursive: true });
    await mkdir(join(root, "uploads", "fault-job"), { recursive: true });
    await writeFile(join(root, "uploads", "kept-job", "kept.bin"), Buffer.alloc(1200));
    await writeFile(join(root, "uploads", "kept-job", "vanished.bin"), Buffer.alloc(500));
    await writeFile(join(root, "uploads", "kept-job", "fault.bin"), Buffer.alloc(300));

    const prefixEio = Object.assign(new Error("EIO: i/o error, scandir prefix"), {
      code: "EIO",
      syscall: "scandir",
    });
    const jobDirEio = Object.assign(new Error("EIO: i/o error, scandir job"), {
      code: "EIO",
      syscall: "scandir",
    });
    const vanishedDir = Object.assign(new Error("ENOENT: no such file or directory, scandir"), {
      code: "ENOENT",
      syscall: "scandir",
    });
    const vanishedFile = Object.assign(new Error("ENOENT: no such file or directory, stat"), {
      code: "ENOENT",
      syscall: "stat",
    });
    const statEio = Object.assign(new Error("EIO: i/o error, stat"), {
      code: "EIO",
      syscall: "stat",
    });

    let failPrefixReaddir = true;
    let failJobDirReaddir = false;
    let failStat = false;

    vi.resetModules();
    vi.doMock("node:fs/promises", async (importOriginal) => {
      const actual = await importOriginal<typeof import("node:fs/promises")>();
      return {
        ...actual,
        readdir: async (p: Parameters<typeof actual.readdir>[0]) => {
          const pathStr = String(p);
          if (failPrefixReaddir && pathStr.endsWith("/uploads")) throw prefixEio;
          if (pathStr.endsWith("/vanished-job")) throw vanishedDir;
          if (failJobDirReaddir && pathStr.endsWith("/fault-job")) throw jobDirEio;
          return actual.readdir(p);
        },
        stat: async (p: Parameters<typeof actual.stat>[0]) => {
          const pathStr = String(p);
          if (pathStr.endsWith("/vanished.bin")) throw vanishedFile;
          if (failStat && pathStr.endsWith("/fault.bin")) throw statEio;
          return actual.stat(p);
        },
      };
    });

    try {
      const isolatedStorage = await import("../../../apps/api/src/lib/object-storage.js");
      await expect(isolatedStorage.computeWorkspaceUsedBytes(root)).rejects.toBe(prefixEio);

      failPrefixReaddir = false;
      failJobDirReaddir = true;
      await expect(isolatedStorage.computeWorkspaceUsedBytes(root)).rejects.toBe(jobDirEio);

      failJobDirReaddir = false;
      expect(await isolatedStorage.computeWorkspaceUsedBytes(root)).toBe(1500);

      failStat = true;
      await expect(isolatedStorage.computeWorkspaceUsedBytes(root)).rejects.toBe(statEio);
    } finally {
      vi.doUnmock("node:fs/promises");
      vi.resetModules();
    }
  });
});

// assertLocalCapacity wires the aggregate size cap and the free-space floor to
// the real WORKSPACE_PATH. Each test picks a base timestamp far past any prior
// one so its first check recomputes rather than reusing a cached total from an
// earlier test.
describe("assertLocalCapacity capacity guard", () => {
  const originalWorkspace = env.WORKSPACE_PATH;
  const originalMaxGb = env.MAX_WORKSPACE_SIZE_GB;
  let root = "";
  let nowBase = 1_000_000_000_000;

  afterEach(async () => {
    vi.restoreAllMocks();
    (env as { WORKSPACE_PATH: string }).WORKSPACE_PATH = originalWorkspace;
    (env as { MAX_WORKSPACE_SIZE_GB: number }).MAX_WORKSPACE_SIZE_GB = originalMaxGb;
    if (root) await rm(root, { recursive: true, force: true });
    root = "";
    // Advance the base well past the 30s cache window for the next test.
    nowBase += 10 * 60_000;
  });

  it("returns without error when the workspace root does not exist yet", async () => {
    (env as { WORKSPACE_PATH: string }).WORKSPACE_PATH = join(
      tmpdir(),
      `snapotter-absent-${process.pid}-${Date.now()}`,
    );
    (env as { MAX_WORKSPACE_SIZE_GB: number }).MAX_WORKSPACE_SIZE_GB = 0.000001;
    await expect(assertLocalCapacity()).resolves.toBeUndefined();
  });

  it("passes when usage is under the configured aggregate cap", async () => {
    root = await mkdtemp(join(tmpdir(), "snapotter-cap-under-"));
    await mkdir(join(root, "uploads", "job1"), { recursive: true });
    await writeFile(join(root, "uploads", "job1", "a.bin"), Buffer.alloc(4096));
    (env as { WORKSPACE_PATH: string }).WORKSPACE_PATH = root;
    (env as { MAX_WORKSPACE_SIZE_GB: number }).MAX_WORKSPACE_SIZE_GB = 10;
    vi.spyOn(Date, "now").mockReturnValue(nowBase);

    await expect(assertLocalCapacity()).resolves.toBeUndefined();
  });

  it("does not enforce the aggregate cap when MAX_WORKSPACE_SIZE_GB is 0", async () => {
    root = await mkdtemp(join(tmpdir(), "snapotter-cap-off-"));
    await mkdir(join(root, "outputs", "job1"), { recursive: true });
    await writeFile(join(root, "outputs", "job1", "big.bin"), Buffer.alloc(2 * 1024 * 1024));
    (env as { WORKSPACE_PATH: string }).WORKSPACE_PATH = root;
    (env as { MAX_WORKSPACE_SIZE_GB: number }).MAX_WORKSPACE_SIZE_GB = 0;
    vi.spyOn(Date, "now").mockReturnValue(nowBase);

    // Cap disabled: even a tiny disk must not 503 on the cap path. statfs on a
    // real temp dir reports the (ample) host free space, so the floor passes too.
    await expect(assertLocalCapacity()).resolves.toBeUndefined();
  });

  it("throws a 503 when aggregate usage exceeds the cap", async () => {
    root = await mkdtemp(join(tmpdir(), "snapotter-cap-over-"));
    await mkdir(join(root, "outputs", "job1"), { recursive: true });
    // 2 MiB of files; cap of 0.001 GB (~1 MiB) is exceeded.
    await writeFile(join(root, "outputs", "job1", "big.bin"), Buffer.alloc(2 * 1024 * 1024));
    (env as { WORKSPACE_PATH: string }).WORKSPACE_PATH = root;
    (env as { MAX_WORKSPACE_SIZE_GB: number }).MAX_WORKSPACE_SIZE_GB = 0.001;
    vi.spyOn(Date, "now").mockReturnValue(nowBase);

    await expect(assertLocalCapacity()).rejects.toMatchObject({
      statusCode: 503,
      message: expect.stringMatching(/storage limit/i),
    });
  });

  it("classifies the cap error as an operational SafeError, not a bug", async () => {
    root = await mkdtemp(join(tmpdir(), "snapotter-cap-class-"));
    await mkdir(join(root, "outputs", "job1"), { recursive: true });
    await writeFile(join(root, "outputs", "job1", "big.bin"), Buffer.alloc(2 * 1024 * 1024));
    (env as { WORKSPACE_PATH: string }).WORKSPACE_PATH = root;
    (env as { MAX_WORKSPACE_SIZE_GB: number }).MAX_WORKSPACE_SIZE_GB = 0.001;
    vi.spyOn(Date, "now").mockReturnValue(nowBase);

    // "Disk full" is the canonical operational condition in error-report.ts.
    // As a plain Error it lands in Sentry as a bug-class event (NODE-5Y).
    // The code is what the error handler forwards to clients, and the
    // message must name the two knobs an operator can turn (#1161).
    await expect(assertLocalCapacity()).rejects.toMatchObject({
      isSafeMessage: true,
      kind: "operational",
      statusCode: 503,
      code: "workspace-cap",
      message: expect.stringMatching(/MAX_WORKSPACE_SIZE_GB[\s\S]*FILE_MAX_AGE_HOURS/),
    });
  });

  it("tells a single-file request how to lift the cap, not to send fewer files (#4416)", async () => {
    root = await mkdtemp(join(tmpdir(), "snapotter-cap-msg-"));
    await mkdir(join(root, "outputs", "job1"), { recursive: true });
    await writeFile(join(root, "outputs", "job1", "big.bin"), Buffer.alloc(2 * 1024 * 1024));
    (env as { WORKSPACE_PATH: string }).WORKSPACE_PATH = root;
    (env as { MAX_WORKSPACE_SIZE_GB: number }).MAX_WORKSPACE_SIZE_GB = 0.001;
    vi.spyOn(Date, "now").mockReturnValue(nowBase);

    const err = await assertLocalCapacity().then(
      () => null,
      (e: Error) => e,
    );
    expect(err?.message).not.toMatch(/fewer files/i);
    expect(err?.message).toMatch(/MAX_WORKSPACE_SIZE_GB to 0/);
  });

  it("reuses the cached workspace total within the cache window", async () => {
    root = await mkdtemp(join(tmpdir(), "snapotter-cap-cache-"));
    await mkdir(join(root, "outputs", "job1"), { recursive: true });
    const big = join(root, "outputs", "job1", "big.bin");
    await writeFile(big, Buffer.alloc(2 * 1024 * 1024));
    (env as { WORKSPACE_PATH: string }).WORKSPACE_PATH = root;
    (env as { MAX_WORKSPACE_SIZE_GB: number }).MAX_WORKSPACE_SIZE_GB = 0.001;
    // Freeze time so both calls fall inside the 30s window.
    vi.spyOn(Date, "now").mockReturnValue(nowBase);

    // First call computes the real total (2 MiB) and trips the cap.
    await expect(assertLocalCapacity()).rejects.toMatchObject({ statusCode: 503 });

    // Delete every file so a fresh recompute would report 0 bytes and pass. The
    // second call still trips the cap, proving it read the cached total, not disk.
    await unlink(big);
    expect(existsSync(big)).toBe(false);
    await expect(assertLocalCapacity()).rejects.toMatchObject({ statusCode: 503 });
  });

  it("forgets the cached total when an object is deleted through the store", async () => {
    root = await mkdtemp(join(tmpdir(), "snapotter-cap-invalidate-"));
    await mkdir(join(root, "outputs", "job1"), { recursive: true });
    await writeFile(join(root, "outputs", "job1", "big.bin"), Buffer.alloc(2 * 1024 * 1024));
    (env as { WORKSPACE_PATH: string }).WORKSPACE_PATH = root;
    (env as { MAX_WORKSPACE_SIZE_GB: number }).MAX_WORKSPACE_SIZE_GB = 0.001;
    vi.spyOn(Date, "now").mockReturnValue(nowBase);

    await expect(assertLocalCapacity()).rejects.toMatchObject({ statusCode: 503 });

    // The batch route deletes what it stored when ingress fails so the next
    // request can go through; a cached "full" for 30 s after that would
    // refuse the retry the message asked for (#1161).
    await deleteObject("outputs/job1/big.bin");
    await expect(assertLocalCapacity()).resolves.toBeUndefined();
  });

  it("counts a finished batch child's freed input immediately, so the rest of the batch still writes (#4179)", async () => {
    root = await mkdtemp(join(tmpdir(), "snapotter-cap-batch-input-"));
    await mkdir(join(root, "uploads", "batch1-f0"), { recursive: true });
    await writeFile(join(root, "uploads", "batch1-f0", "big.bin"), Buffer.alloc(2 * 1024 * 1024));
    (env as { WORKSPACE_PATH: string }).WORKSPACE_PATH = root;
    (env as { MAX_WORKSPACE_SIZE_GB: number }).MAX_WORKSPACE_SIZE_GB = 0.001;
    vi.spyOn(Date, "now").mockReturnValue(nowBase);

    // The uploaded input alone trips the cap before the child can write.
    await expect(assertLocalCapacity()).rejects.toMatchObject({ statusCode: 503 });

    // processBatchChild reclaims exactly this prefix once the child is
    // terminal. The cap must see the freed space inside its cache window, or
    // every later child in the batch keeps failing on a total that is stale.
    await deletePrefix("uploads/batch1-f0");
    await expect(assertLocalCapacity()).resolves.toBeUndefined();
  });

  it.skipIf(isRoot)(
    "surfaces a 503 storage-not-writable SafeError and does not cache 0 when an outputs dir is unreadable (#2753)",
    async () => {
      root = await mkdtemp(join(tmpdir(), "snapotter-cap-unreadable-"));
      const jobDir = join(root, "outputs", "job1");
      await mkdir(jobDir, { recursive: true });
      await writeFile(join(jobDir, "big.bin"), Buffer.alloc(2 * 1024 * 1024));
      (env as { WORKSPACE_PATH: string }).WORKSPACE_PATH = root;
      (env as { MAX_WORKSPACE_SIZE_GB: number }).MAX_WORKSPACE_SIZE_GB = 0.001;
      vi.spyOn(Date, "now").mockReturnValue(nowBase);

      await chmod(jobDir, 0o000);
      try {
        const expectedFault = {
          isSafeMessage: true,
          kind: "operational",
          statusCode: 503,
          code: "storage-not-writable",
          cause: expect.objectContaining({
            code: expect.stringMatching(/^(EACCES|EPERM)$/),
          }),
        };
        await expect(assertLocalCapacity()).rejects.toMatchObject(expectedFault);
        await expect(putObject("uploads/job2/in.bin", Buffer.from("x"))).rejects.toMatchObject(
          expectedFault,
        );
        await expect(
          putObjectStream("uploads/job2/in.bin", Readable.from([Buffer.from("x")])),
        ).rejects.toMatchObject(expectedFault);
      } finally {
        await chmod(jobDir, 0o755).catch(() => {});
      }

      // Within the same 30s cache window, restoring permissions must still trip
      // workspace-cap because the failed walk did not cache 0 bytes.
      await expect(assertLocalCapacity()).rejects.toMatchObject({
        isSafeMessage: true,
        kind: "operational",
        statusCode: 503,
        code: "workspace-cap",
      });
    },
  );

  it("surfaces a 503 storage-write-failed SafeError on simulated EIO in assertLocalCapacity, putObject, putObjectStream, and workspaceHeadroomBytes (#2753)", async () => {
    root = await mkdtemp(join(tmpdir(), "snapotter-cap-eio-"));
    await mkdir(join(root, "outputs", "job1"), { recursive: true });
    await writeFile(join(root, "outputs", "job1", "big.bin"), Buffer.alloc(2 * 1024 * 1024));

    const scandirEio = Object.assign(new Error("EIO: i/o error, scandir"), {
      code: "EIO",
      syscall: "scandir",
    });

    vi.resetModules();
    vi.doMock("node:fs/promises", async (importOriginal) => {
      const actual = await importOriginal<typeof import("node:fs/promises")>();
      return {
        ...actual,
        readdir: async () => {
          throw scandirEio;
        },
      };
    });

    try {
      const isolatedConfig = await import("../../../apps/api/src/config.js");
      const prevWs = isolatedConfig.env.WORKSPACE_PATH;
      const prevCap = isolatedConfig.env.MAX_WORKSPACE_SIZE_GB;
      (isolatedConfig.env as { WORKSPACE_PATH: string }).WORKSPACE_PATH = root;
      (isolatedConfig.env as { MAX_WORKSPACE_SIZE_GB: number }).MAX_WORKSPACE_SIZE_GB = 0.001;
      try {
        const isolatedStorage = await import("../../../apps/api/src/lib/object-storage.js");
        const expectedFault = {
          isSafeMessage: true,
          kind: "operational",
          statusCode: 503,
          code: "storage-write-failed",
          cause: scandirEio,
        };
        await expect(isolatedStorage.assertLocalCapacity()).rejects.toMatchObject(expectedFault);
        await expect(
          isolatedStorage.putObject("uploads/job2/in.bin", Buffer.from("x")),
        ).rejects.toMatchObject(expectedFault);
        await expect(
          isolatedStorage.putObjectStream("uploads/job2/in.bin", Readable.from([Buffer.from("x")])),
        ).rejects.toMatchObject(expectedFault);
        await expect(isolatedStorage.workspaceHeadroomBytes()).rejects.toMatchObject(expectedFault);
      } finally {
        (isolatedConfig.env as { WORKSPACE_PATH: string }).WORKSPACE_PATH = prevWs;
        (isolatedConfig.env as { MAX_WORKSPACE_SIZE_GB: number }).MAX_WORKSPACE_SIZE_GB = prevCap;
      }
    } finally {
      vi.doUnmock("node:fs/promises");
      vi.resetModules();
    }
  });
});

// The batch route asks for the remaining headroom before it reads an upload,
// so a batch that cannot fit is refused from its Content-Length instead of
// being buffered whole and failing at the first store (#1161).
describe("workspaceHeadroomBytes", () => {
  const originalWorkspace = env.WORKSPACE_PATH;
  const originalMaxGb = env.MAX_WORKSPACE_SIZE_GB;
  let root = "";
  let nowBase = 2_000_000_000_000;

  afterEach(async () => {
    vi.restoreAllMocks();
    (env as { WORKSPACE_PATH: string }).WORKSPACE_PATH = originalWorkspace;
    (env as { MAX_WORKSPACE_SIZE_GB: number }).MAX_WORKSPACE_SIZE_GB = originalMaxGb;
    if (root) await rm(root, { recursive: true, force: true });
    root = "";
    nowBase += 10 * 60_000;
  });

  it("is null when the cap is disabled", async () => {
    root = await mkdtemp(join(tmpdir(), "snapotter-headroom-off-"));
    (env as { WORKSPACE_PATH: string }).WORKSPACE_PATH = root;
    (env as { MAX_WORKSPACE_SIZE_GB: number }).MAX_WORKSPACE_SIZE_GB = 0;
    vi.spyOn(Date, "now").mockReturnValue(nowBase);

    expect(await workspaceHeadroomBytes()).toBeNull();
  });

  it("is null on the S3 backend, where the local cap does not apply", async () => {
    const originalMode = env.STORAGE_MODE;
    (env as { STORAGE_MODE: string }).STORAGE_MODE = "s3";
    (env as { MAX_WORKSPACE_SIZE_GB: number }).MAX_WORKSPACE_SIZE_GB = 1;
    try {
      expect(await workspaceHeadroomBytes()).toBeNull();
    } finally {
      (env as { STORAGE_MODE: string }).STORAGE_MODE = originalMode;
    }
  });

  it("is null before the workspace root exists", async () => {
    (env as { WORKSPACE_PATH: string }).WORKSPACE_PATH = join(
      tmpdir(),
      `snapotter-headroom-absent-${process.pid}-${Date.now()}`,
    );
    (env as { MAX_WORKSPACE_SIZE_GB: number }).MAX_WORKSPACE_SIZE_GB = 1;
    vi.spyOn(Date, "now").mockReturnValue(nowBase);

    expect(await workspaceHeadroomBytes()).toBeNull();
  });

  it("is the cap minus the bytes already stored", async () => {
    root = await mkdtemp(join(tmpdir(), "snapotter-headroom-"));
    await mkdir(join(root, "uploads", "job1"), { recursive: true });
    await writeFile(join(root, "uploads", "job1", "a.bin"), Buffer.alloc(4096));
    (env as { WORKSPACE_PATH: string }).WORKSPACE_PATH = root;
    (env as { MAX_WORKSPACE_SIZE_GB: number }).MAX_WORKSPACE_SIZE_GB = 1;
    vi.spyOn(Date, "now").mockReturnValue(nowBase);

    expect(await workspaceHeadroomBytes()).toBe(1024 ** 3 - 4096);
  });

  it("never goes below zero once the cap is already exceeded", async () => {
    root = await mkdtemp(join(tmpdir(), "snapotter-headroom-over-"));
    await mkdir(join(root, "outputs", "job1"), { recursive: true });
    await writeFile(join(root, "outputs", "job1", "big.bin"), Buffer.alloc(2 * 1024 * 1024));
    (env as { WORKSPACE_PATH: string }).WORKSPACE_PATH = root;
    (env as { MAX_WORKSPACE_SIZE_GB: number }).MAX_WORKSPACE_SIZE_GB = 0.001;
    vi.spyOn(Date, "now").mockReturnValue(nowBase);

    expect(await workspaceHeadroomBytes()).toBe(0);
  });

  it.skipIf(isRoot)(
    "surfaces a 503 storage-not-writable SafeError instead of reporting full headroom when a job dir is unreadable (#2753)",
    async () => {
      root = await mkdtemp(join(tmpdir(), "snapotter-headroom-unreadable-"));
      const jobDir = join(root, "outputs", "job1");
      await mkdir(jobDir, { recursive: true });
      await writeFile(join(jobDir, "big.bin"), Buffer.alloc(2 * 1024 * 1024));
      (env as { WORKSPACE_PATH: string }).WORKSPACE_PATH = root;
      (env as { MAX_WORKSPACE_SIZE_GB: number }).MAX_WORKSPACE_SIZE_GB = 0.001;
      vi.spyOn(Date, "now").mockReturnValue(nowBase);

      await chmod(jobDir, 0o000);
      try {
        await expect(workspaceHeadroomBytes()).rejects.toMatchObject({
          isSafeMessage: true,
          kind: "operational",
          statusCode: 503,
          code: "storage-not-writable",
          cause: expect.objectContaining({
            code: expect.stringMatching(/^(EACCES|EPERM)$/),
          }),
        });
      } finally {
        await chmod(jobDir, 0o755).catch(() => {});
      }

      // Failed walk was not cached as 0: once readable again in the same window,
      // headroom reflects the 2 MiB on disk.
      expect(await workspaceHeadroomBytes()).toBe(0);
    },
  );
});

describe("on-demand reclaim when the cap trips (#5926)", () => {
  const originalWorkspace = env.WORKSPACE_PATH;
  const originalMaxGb = env.MAX_WORKSPACE_SIZE_GB;
  let root = "";
  let nowBase = 2_000_000_000_000;

  async function fillWorkspace(): Promise<string> {
    root = await mkdtemp(join(tmpdir(), "snapotter-cap-reclaim-"));
    await mkdir(join(root, "outputs", "job1"), { recursive: true });
    await writeFile(join(root, "outputs", "job1", "big.bin"), Buffer.alloc(2 * 1024 * 1024));
    (env as { WORKSPACE_PATH: string }).WORKSPACE_PATH = root;
    (env as { MAX_WORKSPACE_SIZE_GB: number }).MAX_WORKSPACE_SIZE_GB = 0.001;
    vi.spyOn(Date, "now").mockReturnValue(nowBase);
    return join(root, "outputs", "job1");
  }

  afterEach(async () => {
    setWorkspaceReclaimer(null);
    statGate.before = null;
    vi.restoreAllMocks();
    (env as { WORKSPACE_PATH: string }).WORKSPACE_PATH = originalWorkspace;
    (env as { MAX_WORKSPACE_SIZE_GB: number }).MAX_WORKSPACE_SIZE_GB = originalMaxGb;
    if (root) await rm(root, { recursive: true, force: true });
    root = "";
    nowBase += 10 * 60_000;
  });

  it("lets the write through when the sweep frees enough space", async () => {
    const jobDir = await fillWorkspace();
    const reclaimer = vi.fn(async () => {
      await rm(jobDir, { recursive: true, force: true });
    });
    setWorkspaceReclaimer(reclaimer);

    await expect(assertLocalCapacity()).resolves.toBeUndefined();
    expect(reclaimer).toHaveBeenCalledTimes(1);
  });

  it("still refuses with workspace-cap when the sweep frees nothing", async () => {
    await fillWorkspace();
    const reclaimer = vi.fn(async () => {});
    setWorkspaceReclaimer(reclaimer);

    await expect(assertLocalCapacity()).rejects.toMatchObject({
      statusCode: 503,
      code: "workspace-cap",
    });
    expect(reclaimer).toHaveBeenCalledTimes(1);
  });

  it("keeps the cap error when the sweep itself throws", async () => {
    await fillWorkspace();
    setWorkspaceReclaimer(async () => {
      throw new Error("db down");
    });

    await expect(assertLocalCapacity()).rejects.toMatchObject({ code: "workspace-cap" });
  });

  it("does not sweep again inside the cooldown, and sweeps once the cooldown has passed", async () => {
    await fillWorkspace();
    const reclaimer = vi.fn(async () => {});
    setWorkspaceReclaimer(reclaimer);

    await expect(assertLocalCapacity()).rejects.toMatchObject({ code: "workspace-cap" });
    vi.spyOn(Date, "now").mockReturnValue(nowBase + 31_000);
    await expect(assertLocalCapacity()).rejects.toMatchObject({ code: "workspace-cap" });
    expect(reclaimer).toHaveBeenCalledTimes(1);

    vi.spyOn(Date, "now").mockReturnValue(nowBase + 61_000);
    await expect(assertLocalCapacity()).rejects.toMatchObject({ code: "workspace-cap" });
    expect(reclaimer).toHaveBeenCalledTimes(2);
  });

  it("lets the write through when the sweep frees the space and then fails", async () => {
    const jobDir = await fillWorkspace();
    const reclaimer = vi.fn(async () => {
      await rm(jobDir, { recursive: true, force: true });
      throw new Error("db down");
    });
    setWorkspaceReclaimer(reclaimer);

    await expect(assertLocalCapacity()).resolves.toBeUndefined();
    expect(reclaimer).toHaveBeenCalledTimes(1);
  });

  it("does not let a walk that began before the sweep finished put its stale total back", async () => {
    root = await mkdtemp(join(tmpdir(), "snapotter-cap-reclaim-"));
    const expired = join(root, "uploads", "expired");
    await mkdir(expired, { recursive: true });
    await writeFile(join(expired, "big.bin"), Buffer.alloc(2 * 1024 * 1024));
    await mkdir(join(root, "outputs", "keep"), { recursive: true });
    await writeFile(join(root, "outputs", "keep", "small.bin"), Buffer.alloc(1024));
    (env as { WORKSPACE_PATH: string }).WORKSPACE_PATH = root;
    (env as { MAX_WORKSPACE_SIZE_GB: number }).MAX_WORKSPACE_SIZE_GB = 0.001;
    vi.spyOn(Date, "now").mockReturnValue(nowBase);

    let late: Promise<void> = Promise.resolve();
    let releaseLateWalk: () => void = () => {};
    setWorkspaceReclaimer(async () => {
      // The sweep's first delete drops the cached total, so a write that
      // arrives now measures the workspace itself instead of joining in.
      await deletePrefix("outputs/already-gone");
      const pausedAtLastFile = new Promise<void>((reached) => {
        statGate.before = async (path) => {
          if (!path.endsWith("small.bin")) return;
          statGate.before = null;
          reached();
          await new Promise<void>((resolve) => {
            releaseLateWalk = resolve;
          });
        };
      });
      late = assertLocalCapacity();
      late.catch(() => {});
      // uploads/ is walked first, so the expired file is already counted.
      await pausedAtLastFile;
      await rm(expired, { recursive: true, force: true });
    });

    await expect(assertLocalCapacity()).resolves.toBeUndefined();
    releaseLateWalk();
    await expect(late).resolves.toBeUndefined();
    await expect(assertLocalCapacity()).resolves.toBeUndefined();
  });

  it("keeps writers waiting on the current sweep when a replaced one finishes late", async () => {
    const jobDir = await fillWorkspace();
    let finishOld: () => void = () => {};
    const old = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finishOld = resolve;
        }),
    );
    setWorkspaceReclaimer(old);
    const first = assertLocalCapacity();
    first.catch(() => {});
    await vi.waitFor(() => expect(old).toHaveBeenCalledTimes(1));

    let finishCurrent: () => void = () => {};
    const current = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finishCurrent = resolve;
        }),
    );
    setWorkspaceReclaimer(current);
    const second = assertLocalCapacity();
    await vi.waitFor(() => expect(current).toHaveBeenCalledTimes(1));

    finishOld();
    await expect(first).rejects.toMatchObject({ code: "workspace-cap" });

    const third = assertLocalCapacity();
    await rm(jobDir, { recursive: true, force: true });
    finishCurrent();
    await expect(second).resolves.toBeUndefined();
    await expect(third).resolves.toBeUndefined();
    expect(current).toHaveBeenCalledTimes(1);
  });

  it("makes concurrent writers wait for the one sweep, and lets them all through once it frees space", async () => {
    const jobDir = await fillWorkspace();
    // With the total already cached, all three reach the sweep before the
    // first one's reclaimer call is observed below.
    await workspaceHeadroomBytes();
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const reclaimer = vi.fn(async () => {
      await gate;
      await rm(jobDir, { recursive: true, force: true });
    });
    setWorkspaceReclaimer(reclaimer);

    const writers = Promise.allSettled([
      assertLocalCapacity(),
      assertLocalCapacity(),
      assertLocalCapacity(),
    ]);
    await vi.waitFor(() => expect(reclaimer).toHaveBeenCalled());
    release();
    const results = await writers;

    // A writer that skipped the in-flight sweep instead of joining it would
    // re-measure a still-full workspace and be refused.
    expect(reclaimer).toHaveBeenCalledTimes(1);
    expect(results.map((r) => r.status)).toEqual(["fulfilled", "fulfilled", "fulfilled"]);
  });

  describe("workspaceHeadroomBytes with the size a caller needs", () => {
    it("sweeps before answering when the bytes would not fit", async () => {
      const jobDir = await fillWorkspace();
      const reclaimer = vi.fn(async () => {
        await rm(jobDir, { recursive: true, force: true });
      });
      setWorkspaceReclaimer(reclaimer);

      expect(await workspaceHeadroomBytes(4096)).toBe(0.001 * 1024 ** 3);
      expect(reclaimer).toHaveBeenCalledTimes(1);
    });

    it("answers zero when the sweep frees nothing", async () => {
      await fillWorkspace();
      const reclaimer = vi.fn(async () => {});
      setWorkspaceReclaimer(reclaimer);

      expect(await workspaceHeadroomBytes(4096)).toBe(0);
      expect(reclaimer).toHaveBeenCalledTimes(1);
    });

    it("does not sweep when the bytes fit", async () => {
      await fillWorkspace();
      (env as { MAX_WORKSPACE_SIZE_GB: number }).MAX_WORKSPACE_SIZE_GB = 1;
      const reclaimer = vi.fn(async () => {});
      setWorkspaceReclaimer(reclaimer);

      expect(await workspaceHeadroomBytes(4096)).toBe(1024 ** 3 - 2 * 1024 * 1024);
      expect(reclaimer).not.toHaveBeenCalled();
    });

    it("does not sweep when the bytes fit exactly", async () => {
      await fillWorkspace();
      (env as { MAX_WORKSPACE_SIZE_GB: number }).MAX_WORKSPACE_SIZE_GB =
        (2 * 1024 * 1024 + 4096) / 1024 ** 3;
      const reclaimer = vi.fn(async () => {});
      setWorkspaceReclaimer(reclaimer);

      expect(await workspaceHeadroomBytes(4096)).toBe(4096);
      expect(reclaimer).not.toHaveBeenCalled();
    });

    it("does not sweep for a caller that only asks how much room is left", async () => {
      await fillWorkspace();
      const reclaimer = vi.fn(async () => {});
      setWorkspaceReclaimer(reclaimer);

      expect(await workspaceHeadroomBytes()).toBe(0);
      expect(reclaimer).not.toHaveBeenCalled();
    });
  });
});
