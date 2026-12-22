import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const root = process.cwd();
const tsx = path.resolve(root, "apps/api/node_modules/.bin/tsx");

interface MatrixRow {
  cell: string;
  failures?: number;
  ran?: number;
  reason?: string;
  skipped?: { reason: string; toolId: string }[];
  status?: string;
  toolCount?: number;
  toolId?: string;
}

let server: Server | undefined;
let tempDir: string | undefined;

afterEach(async () => {
  if (server) {
    const closing = server;
    server = undefined;
    await new Promise<void>((resolve) => closing.close(() => resolve()));
  }
  if (tempDir) {
    rmSync(tempDir, { force: true, recursive: true });
    tempDir = undefined;
  }
});

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

async function startMock(upscaleCpuMaxMp: number | null) {
  const toolPosts: string[] = [];
  const mock = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (req.method === "POST" && url.pathname === "/api/auth/login") {
      sendJson(res, 200, { token: "test-token" });
      return;
    }
    if (req.method === "GET" && url.pathname === "/api/v1/features") {
      sendJson(res, 200, {
        bundles: [{ id: "upscale-enhance", status: "installed" }],
        upscaleCpuMaxMp,
      });
      return;
    }
    if (req.method === "POST" && url.pathname === "/api/v1/tools/video/upscale-video") {
      toolPosts.push(url.pathname);
      req.resume();
      sendJson(res, 409, {
        code: "UPSCALE_VIDEO_GPU_REQUIRED",
        error: "Video upscaling needs a GPU, and this server has none available.",
      });
      return;
    }
    sendJson(res, 404, { error: "not found" });
  });
  await new Promise<void>((resolve) => mock.listen(0, "127.0.0.1", resolve));
  server = mock;
  const address = mock.address();
  if (!address || typeof address === "string") throw new Error("mock server has no port");
  return { baseUrl: `http://127.0.0.1:${address.port}`, toolPosts };
}

async function runMatrix(baseUrl: string): Promise<MatrixRow[]> {
  tempDir = mkdtempSync(path.join(tmpdir(), "ai-matrix-skip-"));
  const outPath = path.join(tempDir, "results.jsonl");
  const result = await new Promise<{ code: number | null; stderr: string; stdout: string }>(
    (resolve, reject) => {
      const child = spawn(tsx, ["tests/qa/verify-ai-tool-matrix.mts"], {
        cwd: root,
        env: {
          ...process.env,
          QA_BASE_URL: baseUrl,
          QA_USERNAME: "admin",
          QA_PASSWORD: "test-password",
          QA_EXPECT: "installed",
          QA_BUNDLES: "upscale-enhance",
          QA_TOOLS: "upscale-video",
          QA_OUT: outPath,
          QA_JOB_TIMEOUT_MS: "10000",
          QA_REQUEST_TIMEOUT_MS: "10000",
        },
      });
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (chunk) => {
        stdout += chunk.toString();
      });
      child.stderr.on("data", (chunk) => {
        stderr += chunk.toString();
      });
      child.on("error", reject);
      child.on("close", (code) => resolve({ code, stderr, stdout }));
    },
  );
  expect(result.code, `stdout:\n${result.stdout}\nstderr:\n${result.stderr}`).toBe(0);
  return readFileSync(outPath, "utf8")
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as MatrixRow);
}

describe("ai-matrix upscale-video capability skips (#6664)", () => {
  it.each([4, 0])(
    "skips upscale-video on a CPU host reporting upscaleCpuMaxMp=%s without submitting",
    async (limit) => {
      const mock = await startMock(limit);
      const rows = await runMatrix(mock.baseUrl);

      expect(mock.toolPosts).toEqual([]);
      const plan = rows.find((row) => row.cell === "plan");
      expect(plan?.toolCount).toBe(0);
      expect(plan?.skipped).toEqual([
        { reason: expect.stringContaining("requires GPU"), toolId: "upscale-video" },
      ]);
      const summary = rows.find((row) => row.cell === "summary");
      expect(summary).toMatchObject({ failures: 0, ran: 0 });
      expect(summary?.skipped).toEqual([
        { reason: expect.stringContaining("requires GPU"), toolId: "upscale-video" },
      ]);
      expect(rows.some((row) => row.cell === "tool")).toBe(false);
    },
    30_000,
  );

  it("skips upscale-video when a GPU-capable host still refuses with UPSCALE_VIDEO_GPU_REQUIRED", async () => {
    const mock = await startMock(null);
    const rows = await runMatrix(mock.baseUrl);

    expect(mock.toolPosts).toEqual(["/api/v1/tools/video/upscale-video"]);
    const plan = rows.find((row) => row.cell === "plan");
    expect(plan?.toolCount).toBe(1);
    expect(plan?.skipped).toEqual([]);
    const tool = rows.find((row) => row.cell === "tool");
    expect(tool).toMatchObject({
      reason: expect.stringContaining("UPSCALE_VIDEO_GPU_REQUIRED"),
      status: "skipped",
      toolId: "upscale-video",
    });
    const summary = rows.find((row) => row.cell === "summary");
    expect(summary).toMatchObject({ failures: 0, ran: 0 });
    expect(summary?.skipped).toEqual([
      { reason: expect.stringContaining("UPSCALE_VIDEO_GPU_REQUIRED"), toolId: "upscale-video" },
    ]);
  }, 30_000);
});
