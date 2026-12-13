import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runCli } from "../../../packages/cli/src/cli.js";
import type { Io } from "../../../packages/cli/src/reporter.js";
import { type MockServer, startMockServer } from "./mock-server.js";

interface Harness {
  io: Io;
  stdout: () => string;
  stderr: () => string;
}

function harness(cwd: string, env: NodeJS.ProcessEnv = {}): Harness {
  let out = "";
  let err = "";
  return {
    io: {
      stdout: (text) => {
        out += text;
      },
      stderr: (text) => {
        err += text;
      },
      env,
      cwd,
    },
    stdout: () => out,
    stderr: () => err,
  };
}

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "snapotter-cli-batch-"));
  await writeFile(join(dir, "a.png"), Buffer.from("A-PIXELS"));
  await writeFile(join(dir, "b.png"), Buffer.from("B-PIXELS"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

function connectionArgs(server: MockServer): string[] {
  return ["--url", server.url, "--api-key", "si_test", "--config", join(dir, "config.json")];
}

const ZIP_BYTES = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0x01, 0x02, 0x03]);

function zipHeaders(results: Record<string, string>, errors: Record<string, unknown> = {}) {
  return {
    "content-type": "application/zip",
    "content-disposition": 'attachment; filename="compressed.zip"',
    "x-job-id": "job-batch-1",
    "x-file-results": encodeURIComponent(JSON.stringify(results)),
    "x-file-errors": encodeURIComponent(JSON.stringify(errors)),
    "x-file-notes": encodeURIComponent(JSON.stringify({})),
  };
}

describe("snapotter batch", () => {
  it("posts every input as a files part and saves the ZIP from the 200", async () => {
    const server = await startMockServer((request) => {
      if (request.url === "/api/v1/tools/image/compress/batch") {
        return {
          status: 200,
          headers: zipHeaders({ 0: "a.png", 1: "b.png" }, { 1: { error: "Too large" } }),
          body: ZIP_BYTES,
        };
      }
      return { status: 404, body: JSON.stringify({ error: "not found" }) };
    });
    try {
      const h = harness(dir);
      const code = await runCli(
        ["batch", "compress", "a.png", "b.png", "-s", '{"quality":80}', ...connectionArgs(server)],
        h.io,
      );

      expect(code).toBe(0);
      expect(h.stdout().trim()).toBe(join(dir, "compressed.zip"));
      expect(await readFile(join(dir, "compressed.zip"))).toEqual(ZIP_BYTES);

      const post = server.requests[0];
      expect(post.method).toBe("POST");
      expect(post.headers.authorization).toBe("Bearer si_test");
      const body = post.body.toString("utf8");
      expect(body.match(/name="files"/g)).toHaveLength(2);
      expect(body).toContain('filename="a.png"');
      expect(body).toContain('filename="b.png"');
      expect(body).toContain('{"quality":80}');
      expect(h.stderr()).toContain("Too large");
    } finally {
      await server.close();
    }
  });

  it("prints the job, output, and per-file outcome as JSON", async () => {
    const server = await startMockServer(() => ({
      status: 200,
      headers: zipHeaders({ 0: "a.png", 1: "b.png" }),
      body: ZIP_BYTES,
    }));
    try {
      const h = harness(dir);
      const code = await runCli(
        ["batch", "compress", "a.png", "b.png", "--json", ...connectionArgs(server)],
        h.io,
      );
      expect(code).toBe(0);
      expect(h.stderr()).toBe("");
      const parsed = JSON.parse(h.stdout()) as Record<string, unknown>;
      expect(parsed.jobId).toBe("job-batch-1");
      expect(parsed.status).toBe("completed");
      expect(parsed.output).toBe(join(dir, "compressed.zip"));
      expect(parsed.bytes).toBe(ZIP_BYTES.length);
      expect(parsed.fileResults).toEqual({ 0: "a.png", 1: "b.png" });
    } finally {
      await server.close();
    }
  });

  it("follows a 202 batch job and downloads the ZIP", async () => {
    let polls = 0;
    const server = await startMockServer((request) => {
      if (request.url === "/api/v1/tools/image/compress/batch") {
        return {
          status: 202,
          body: JSON.stringify({
            jobId: "job-batch-2",
            async: true,
            statusUrl: "/api/v1/jobs/job-batch-2",
          }),
        };
      }
      if (request.url === "/api/v1/jobs/job-batch-2") {
        polls += 1;
        if (polls === 1) {
          return {
            status: 200,
            body: JSON.stringify({
              jobId: "job-batch-2",
              status: "processing",
              progress: { percent: 50, stage: "Compressing" },
            }),
          };
        }
        return {
          status: 200,
          body: JSON.stringify({
            jobId: "job-batch-2",
            status: "completed",
            result: {
              downloadUrl: "/api/v1/download/job-batch-2/compressed.zip",
              zipFilename: "compressed.zip",
              fileResults: { 0: "a.png", 1: "b.png" },
            },
          }),
        };
      }
      if (request.url === "/api/v1/download/job-batch-2/compressed.zip") {
        return { status: 200, body: ZIP_BYTES };
      }
      return { status: 404, body: "{}" };
    });
    try {
      const h = harness(dir);
      const code = await runCli(
        ["batch", "compress", "a.png", "b.png", ...connectionArgs(server)],
        h.io,
      );
      expect(code).toBe(0);
      expect(h.stderr()).toContain("Queued batch job job-batch-2");
      expect(await readFile(join(dir, "compressed.zip"))).toEqual(ZIP_BYTES);
      expect(polls).toBe(2);
    } finally {
      await server.close();
    }
  });

  it("includes library files by id, uploading their stored name and bytes", async () => {
    const server = await startMockServer((request) => {
      if (request.url === "/api/v1/files/lib-1") {
        return {
          status: 200,
          body: JSON.stringify({
            file: { id: "lib-1", originalName: "from-library.png", mimeType: "image/png", size: 9 },
            versions: [],
          }),
        };
      }
      if (request.url === "/api/v1/files/lib-1/download") {
        return { status: 200, body: Buffer.from("LIB-BYTES") };
      }
      if (request.url === "/api/v1/tools/image/compress/batch") {
        return {
          status: 200,
          headers: zipHeaders({ 0: "from-library.png" }),
          body: ZIP_BYTES,
        };
      }
      return { status: 404, body: JSON.stringify({ error: "not found" }) };
    });
    try {
      const h = harness(dir);
      const code = await runCli(
        ["batch", "compress", "--library", "lib-1", ...connectionArgs(server)],
        h.io,
      );
      expect(code).toBe(0);
      const post = server.requests.find((r) => r.url.endsWith("/batch"));
      expect(post?.body.toString("utf8")).toContain('filename="from-library.png"');
      expect(post?.body.toString("utf8")).toContain("LIB-BYTES");
    } finally {
      await server.close();
    }
  });

  it("exits 6 when the batch job fails", async () => {
    const server = await startMockServer((request) => {
      if (request.url === "/api/v1/tools/image/compress/batch") {
        return { status: 202, body: JSON.stringify({ jobId: "job-batch-3", async: true }) };
      }
      return {
        status: 200,
        body: JSON.stringify({
          jobId: "job-batch-3",
          status: "failed",
          error: { message: "Queue is full", code: "QUEUE_FULL" },
        }),
      };
    });
    try {
      const h = harness(dir);
      const code = await runCli(["batch", "compress", "a.png", ...connectionArgs(server)], h.io);
      expect(code).toBe(6);
      expect(h.stderr()).toContain("Queue is full");
    } finally {
      await server.close();
    }
  });

  it("requires a tool and at least one input", async () => {
    const missingTool = harness(dir);
    expect(await runCli(["batch"], missingTool.io)).toBe(2);
    expect(missingTool.stderr()).toContain("No tool given");

    const noInputs = harness(dir);
    expect(await runCli(["batch", "compress"], noInputs.io)).toBe(2);
    expect(noInputs.stderr()).toContain("No input");
  });

  it("rejects --save-mode, which the ZIP answer cannot honour", async () => {
    const h = harness(dir);
    expect(await runCli(["batch", "compress", "a.png", "--save-mode", "new"], h.io)).toBe(2);
    expect(h.stderr()).toContain("--save-mode does not apply");
  });
});
