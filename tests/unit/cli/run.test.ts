import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runCli } from "../../../packages/cli/src/cli.js";
import type { Io } from "../../../packages/cli/src/reporter.js";
import { type MockHandler, type MockServer, startMockServer } from "./mock-server.js";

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
  dir = await mkdtemp(join(tmpdir(), "snapotter-cli-run-"));
  await writeFile(join(dir, "photo.png"), Buffer.from("SOURCE-PIXELS"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

function connectionArgs(server: MockServer): string[] {
  return ["--url", server.url, "--api-key", "si_test", "--config", join(dir, "config.json")];
}

function downloadHandler(filename = "out.png", bytes = "RESULT-PIXELS"): MockHandler {
  return (request) => {
    if (request.method === "POST") {
      return {
        status: 200,
        body: JSON.stringify({
          jobId: "job-1",
          downloadUrl: `/api/v1/download/job-1/${filename}`,
          originalSize: 13,
          processedSize: 13,
        }),
      };
    }
    if (request.url === `/api/v1/download/job-1/${filename}`) {
      return { status: 200, body: Buffer.from(bytes) };
    }
    return { status: 404, body: JSON.stringify({ error: "not found" }) };
  };
}

describe("snapotter run", () => {
  it("uploads a file with settings, then downloads the result", async () => {
    const server = await startMockServer(downloadHandler());
    try {
      const h = harness(dir);
      const code = await runCli(
        ["run", "resize", "photo.png", "-s", '{"width":800}', ...connectionArgs(server)],
        h.io,
      );

      expect(code).toBe(0);
      expect(h.stdout().trim()).toBe(join(dir, "out.png"));
      expect(await readFile(join(dir, "out.png"), "utf8")).toBe("RESULT-PIXELS");

      const post = server.requests[0];
      expect(post.headers.authorization).toBe("Bearer si_test");
      expect(post.headers["content-type"]).toMatch(/multipart\/form-data/);
      const body = post.body.toString("utf8");
      expect(body).toContain('name="settings"');
      expect(body).toContain('{"width":800}');
      expect(body).toContain('filename="photo.png"');
    } finally {
      await server.close();
    }
  });

  it("follows a 202 job and reports progress", async () => {
    let polls = 0;
    const server = await startMockServer((request) => {
      if (request.method === "POST") {
        return {
          status: 202,
          body: JSON.stringify({
            jobId: "job-2",
            async: true,
            statusUrl: "/api/v1/jobs/job-2",
            progressUrl: "/api/v1/jobs/job-2/progress",
          }),
        };
      }
      if (request.url === "/api/v1/jobs/job-2") {
        polls += 1;
        if (polls === 1) {
          return {
            status: 200,
            body: JSON.stringify({
              jobId: "job-2",
              status: "processing",
              progress: { percent: 40, stage: "Resizing" },
            }),
          };
        }
        return {
          status: 200,
          body: JSON.stringify({
            jobId: "job-2",
            status: "completed",
            progress: { percent: 100 },
            result: { downloadUrl: "/api/v1/download/job-2/small.jpg" },
          }),
        };
      }
      if (request.url === "/api/v1/download/job-2/small.jpg") {
        return { status: 200, body: Buffer.from("SMALL") };
      }
      return { status: 404, body: "{}" };
    });

    try {
      const h = harness(dir);
      const code = await runCli(["run", "resize", "photo.png", ...connectionArgs(server)], h.io);
      expect(code).toBe(0);
      expect(h.stderr()).toContain("Queued job job-2");
      expect(h.stderr()).toContain("Processing 40% Resizing");
      expect(h.stdout().trim()).toBe(join(dir, "small.jpg"));
      expect(await readFile(join(dir, "small.jpg"), "utf8")).toBe("SMALL");
      expect(polls).toBe(2);
    } finally {
      await server.close();
    }
  });

  it("exits 6 with the server's message when a job fails", async () => {
    const server = await startMockServer((request) => {
      if (request.method === "POST") {
        return { status: 202, body: JSON.stringify({ jobId: "job-3", async: true }) };
      }
      return {
        status: 200,
        body: JSON.stringify({
          jobId: "job-3",
          status: "failed",
          error: { message: "Image is corrupt", code: "IMAGE_UNREADABLE" },
        }),
      };
    });
    try {
      const h = harness(dir);
      const code = await runCli(["run", "resize", "photo.png", ...connectionArgs(server)], h.io);
      expect(code).toBe(6);
      expect(h.stderr()).toContain("Image is corrupt");
      expect(h.stderr()).toContain("snapotter job job-3");
    } finally {
      await server.close();
    }
  });

  it("times out with the job id to resume from", async () => {
    const server = await startMockServer((request) => {
      if (request.method === "POST") {
        return { status: 202, body: JSON.stringify({ jobId: "job-4", async: true }) };
      }
      return {
        status: 200,
        body: JSON.stringify({ jobId: "job-4", status: "processing", progress: { percent: 10 } }),
      };
    });
    try {
      const h = harness(dir);
      const started = Date.now();
      const code = await runCli(
        ["run", "resize", "photo.png", "--timeout", "1", ...connectionArgs(server)],
        h.io,
      );
      expect(code).toBe(7);
      expect(Date.now() - started).toBeGreaterThanOrEqual(1000);
      expect(h.stderr()).toContain("Timed out");
      expect(h.stderr()).toContain("job-4");
    } finally {
      await server.close();
    }
  });

  it("explains a 401 and exits 4", async () => {
    const server = await startMockServer(() => ({
      status: 401,
      body: JSON.stringify({ error: "Authentication required", code: "AUTH_REQUIRED" }),
    }));
    try {
      const h = harness(dir);
      const code = await runCli(["run", "resize", "photo.png", ...connectionArgs(server)], h.io);
      expect(code).toBe(4);
      expect(h.stderr()).toContain("API key was rejected");
      expect(h.stderr()).toContain("Authentication required");
      expect(h.stderr()).toContain("API key");
    } finally {
      await server.close();
    }
  });

  it("prints one JSON object and keeps stderr clear in --json mode", async () => {
    const server = await startMockServer((request) => {
      if (request.method === "POST") {
        return {
          status: 200,
          body: JSON.stringify({
            jobId: "job-5",
            downloadUrl: "/api/v1/download/job-5/out.png",
            warnings: ["Colors were clipped"],
            extra: "payload",
          }),
        };
      }
      return { status: 200, body: Buffer.from("JSON-BYTES") };
    });
    try {
      const h = harness(dir);
      const code = await runCli(
        ["run", "resize", "photo.png", "--json", ...connectionArgs(server)],
        h.io,
      );
      expect(code).toBe(0);
      expect(h.stderr()).toBe("");
      const parsed = JSON.parse(h.stdout()) as Record<string, unknown>;
      expect(parsed.jobId).toBe("job-5");
      expect(parsed.output).toBe(join(dir, "out.png"));
      expect(parsed.warnings).toEqual(["Colors were clipped"]);
      expect(parsed.result).toMatchObject({ extra: "payload" });
    } finally {
      await server.close();
    }
  });

  it("keeps a deployment path prefix on every API call", async () => {
    const seen: string[] = [];
    const server = await startMockServer((request) => {
      seen.push(request.url);
      if (request.method === "POST") {
        return {
          status: 200,
          body: JSON.stringify({
            jobId: "job-prefix",
            downloadUrl: "/api/v1/download/job-prefix/out.png",
          }),
        };
      }
      return { status: 200, body: Buffer.from("PREFIXED") };
    });
    try {
      const h = harness(dir);
      const code = await runCli(
        [
          "run",
          "resize",
          "photo.png",
          "--url",
          `${server.url}/snapotter`,
          "--api-key",
          "si_test",
          "--config",
          join(dir, "config.json"),
        ],
        h.io,
      );
      expect(code).toBe(0);
      expect(seen).toEqual([
        "/snapotter/api/v1/tools/image/resize",
        "/snapotter/api/v1/download/job-prefix/out.png",
      ]);
      expect(await readFile(join(dir, "out.png"), "utf8")).toBe("PREFIXED");
    } finally {
      await server.close();
    }
  });

  it("reads settings from @file", async () => {
    const server = await startMockServer(downloadHandler());
    try {
      await writeFile(join(dir, "settings.json"), '{"quality":55}');
      const h = harness(dir);
      const code = await runCli(
        ["run", "compress", "photo.png", "-s", "@settings.json", ...connectionArgs(server)],
        h.io,
      );
      expect(code).toBe(0);
      expect(server.requests[0].body.toString("utf8")).toContain('{"quality":55}');
    } finally {
      await server.close();
    }
  });

  it("sends every input as its own file part", async () => {
    const server = await startMockServer(downloadHandler());
    try {
      await writeFile(join(dir, "second.png"), Buffer.from("MORE"));
      const h = harness(dir);
      await runCli(["run", "resize", "photo.png", "second.png", ...connectionArgs(server)], h.io);
      const body = server.requests[0].body.toString("utf8");
      expect(body.match(/name="file"/g)).toHaveLength(2);
      expect(body).toContain('filename="second.png"');
    } finally {
      await server.close();
    }
  });

  it("refuses to overwrite without --force", async () => {
    const server = await startMockServer(downloadHandler());
    try {
      await writeFile(join(dir, "out.png"), "OLD");
      const h = harness(dir);
      const refused = await runCli(
        ["run", "resize", "photo.png", "-o", "out.png", ...connectionArgs(server)],
        h.io,
      );
      expect(refused).toBe(2);
      expect(h.stderr()).toContain("already exists");
      expect(await readFile(join(dir, "out.png"), "utf8")).toBe("OLD");

      const forced = await runCli(
        ["run", "resize", "photo.png", "-o", "out.png", "--force", ...connectionArgs(server)],
        h.io,
      );
      expect(forced).toBe(0);
      expect(await readFile(join(dir, "out.png"), "utf8")).toBe("RESULT-PIXELS");
    } finally {
      await server.close();
    }
  });

  it("writes into an output directory when -o names one", async () => {
    const server = await startMockServer(downloadHandler("rendered.webp", "WEBP"));
    try {
      await mkdir(join(dir, "results"));
      const h = harness(dir);
      const code = await runCli(
        ["run", "resize", "photo.png", "-o", "results", ...connectionArgs(server)],
        h.io,
      );
      expect(code).toBe(0);
      expect(h.stdout().trim()).toBe(join(dir, "results", "rendered.webp"));
    } finally {
      await server.close();
    }
  });

  it("reports a data-only result without pretending a file was saved", async () => {
    const server = await startMockServer(() => ({
      status: 200,
      body: JSON.stringify({ jobId: "job-6", info: { frames: 12 } }),
    }));
    try {
      const h = harness(dir);
      const code = await runCli(["run", "gif-tools", "photo.png", ...connectionArgs(server)], h.io);
      expect(code).toBe(0);
      expect(h.stdout()).toContain("returns data, not a file");
    } finally {
      await server.close();
    }
  });

  it("runs through a pipeline without a tool id", async () => {
    const server = await startMockServer(downloadHandler());
    try {
      const h = harness(dir);
      const pipeline = '{"steps":[{"toolId":"resize","settings":{"width":10}}]}';
      const code = await runCli(
        ["run", "--pipeline", pipeline, "photo.png", ...connectionArgs(server)],
        h.io,
      );
      expect(code).toBe(0);
      expect(server.requests[0].url).toBe("/api/v1/pipeline/execute");
      expect(server.requests[0].body.toString("utf8")).toContain('name="pipeline"');
    } finally {
      await server.close();
    }
  });
});

describe("snapotter job", () => {
  it("downloads a finished job when -o is given", async () => {
    const server = await startMockServer((request) => {
      if (request.url === "/api/v1/jobs/job-7") {
        return {
          status: 200,
          body: JSON.stringify({
            jobId: "job-7",
            status: "completed",
            progress: { percent: 100 },
            result: { downloadUrl: "/api/v1/download/job-7/out.png" },
          }),
        };
      }
      return { status: 200, body: Buffer.from("JOB-BYTES") };
    });
    try {
      const h = harness(dir);
      const code = await runCli(
        ["job", "job-7", "-o", "from-job.png", ...connectionArgs(server)],
        h.io,
      );
      expect(code).toBe(0);
      expect(h.stdout()).toContain(join(dir, "from-job.png"));
      expect(await readFile(join(dir, "from-job.png"), "utf8")).toBe("JOB-BYTES");
    } finally {
      await server.close();
    }
  });

  it("waits for a job and prints the download URL without -o", async () => {
    let polls = 0;
    const server = await startMockServer((request) => {
      if (request.url !== "/api/v1/jobs/job-8") return { status: 404, body: "{}" };
      polls += 1;
      if (polls <= 2) {
        return {
          status: 200,
          body: JSON.stringify({
            jobId: "job-8",
            status: "processing",
            progress: { percent: 50 },
          }),
        };
      }
      return {
        status: 200,
        body: JSON.stringify({
          jobId: "job-8",
          status: "completed",
          result: { downloadUrl: "/api/v1/download/job-8/out.png" },
        }),
      };
    });
    try {
      const h = harness(dir);
      const code = await runCli(["job", "job-8", "--wait", ...connectionArgs(server)], h.io);
      expect(code).toBe(0);
      expect(h.stdout()).toContain("/api/v1/download/job-8/out.png");
    } finally {
      await server.close();
    }
  });

  it("exits 6 for a job that already failed", async () => {
    const server = await startMockServer(() => ({
      status: 200,
      body: JSON.stringify({ jobId: "job-9", status: "failed", error: { message: "boom" } }),
    }));
    try {
      const h = harness(dir);
      const code = await runCli(["job", "job-9", ...connectionArgs(server)], h.io);
      expect(code).toBe(6);
      expect(h.stderr()).toContain("boom");
    } finally {
      await server.close();
    }
  });
});

describe("snapotter tools", () => {
  it("lists the catalog, filtered by section", async () => {
    const h = harness(dir);
    expect(await runCli(["tools", "--section", "image", "--json"], h.io)).toBe(0);
    const tools = JSON.parse(h.stdout()) as Array<{ id: string; section: string }>;
    expect(tools.some((tool) => tool.id === "resize")).toBe(true);
    expect(tools.every((tool) => tool.section === "image")).toBe(true);
  });

  it("rejects an unknown section", async () => {
    const h = harness(dir);
    expect(await runCli(["tools", "--section", "nope"], h.io)).toBe(2);
  });
});
