import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { PassThrough } from "node:stream";
import { TOOLS } from "@snapotter/shared";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import type { McpApiResponse, McpApiTransport } from "../../../apps/api/src/mcp/backend.js";
import { describeCatalogTool, listCatalogTools } from "../../../apps/api/src/mcp/catalog.js";
import { parseMcpCliArgs } from "../../../apps/api/src/mcp/cli.js";
import {
  createMcpServer,
  runStdioLoop,
  SUPPORTED_MCP_PROTOCOL_VERSIONS,
} from "../../../apps/api/src/mcp/server.js";
import { createHttpClientTransport } from "../../../apps/api/src/mcp/stdio-transport.js";
import { zodToJsonSchema } from "../../../apps/api/src/mcp/zod-json-schema.js";

interface CallToolResultPayload {
  content: Array<{ type: string; text: string }>;
  isError?: boolean;
}

function jsonResponse(status: number, data: unknown): McpApiResponse {
  return {
    status,
    headers: new Headers({ "content-type": "application/json" }),
    body: Buffer.from(JSON.stringify(data), "utf8"),
  };
}

function binaryResponse(status: number, bytes: Buffer, contentType: string): McpApiResponse {
  return {
    status,
    headers: new Headers({ "content-type": contentType }),
    body: bytes,
  };
}

function parseToolText(result: unknown): { isError: boolean; data: Record<string, unknown> } {
  const payload = result as CallToolResultPayload;
  expect(Array.isArray(payload.content)).toBe(true);
  expect(payload.content[0]?.type).toBe("text");
  return {
    isError: Boolean(payload.isError),
    data: JSON.parse(payload.content[0].text) as Record<string, unknown>,
  };
}

describe("MCP server protocol and catalog", () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) await rm(dir, { recursive: true, force: true });
    }
  });

  function stubTransport(
    mode: "http" | "stdio",
    handler?: McpApiTransport["request"],
    extras?: Partial<McpApiTransport>,
  ): McpApiTransport {
    return {
      mode,
      request:
        handler ??
        (async () => {
          throw new Error("Unexpected backend request");
        }),
      ...extras,
    };
  }

  it("negotiates MCP initialize for 2024-11-05 and 2025-03-26 and handles notifications and ping", async () => {
    const server = createMcpServer(stubTransport("http"));

    for (const version of SUPPORTED_MCP_PROTOCOL_VERSIONS) {
      const initRes = await server.handlePayload({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: version,
          capabilities: {},
          clientInfo: { name: "test-client", version: "1.0.0" },
        },
      });
      expect(initRes).toMatchObject({
        jsonrpc: "2.0",
        id: 1,
        result: {
          protocolVersion: version,
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: "snapotter-mcp" },
        },
      });
    }

    // Unknown protocol versions negotiate to the server's latest supported version
    const fallbackInit = await server.handlePayload({
      jsonrpc: "2.0",
      id: "init-future",
      method: "initialize",
      params: { protocolVersion: "2099-01-01" },
    });
    expect(fallbackInit).toMatchObject({
      jsonrpc: "2.0",
      id: "init-future",
      result: { protocolVersion: "2025-03-26" },
    });

    // Notifications produce no response frame
    const notif = await server.handlePayload({
      jsonrpc: "2.0",
      method: "notifications/initialized",
    });
    expect(notif).toBeNull();

    const ping = await server.handlePayload({
      jsonrpc: "2.0",
      id: 2,
      method: "ping",
    });
    expect(ping).toEqual({ jsonrpc: "2.0", id: 2, result: {} });
  });

  it("handles JSON-RPC parse errors, invalid requests, unknown methods, and batches", async () => {
    const server = createMcpServer(stubTransport("http"));

    const badJson = await server.handleRawJson("{not-json");
    expect(badJson).toMatchObject({
      jsonrpc: "2.0",
      id: null,
      error: { code: -32700 },
    });

    const badReq = await server.handlePayload({ jsonrpc: "1.0", id: 5, method: "ping" });
    expect(badReq).toMatchObject({
      jsonrpc: "2.0",
      id: 5,
      error: { code: -32600 },
    });

    const emptyBatch = await server.handlePayload([]);
    expect(emptyBatch).toMatchObject({
      jsonrpc: "2.0",
      id: null,
      error: { code: -32600 },
    });

    const unknownMethod = await server.handlePayload({
      jsonrpc: "2.0",
      id: 6,
      method: "nonexistent/method",
    });
    expect(unknownMethod).toMatchObject({
      jsonrpc: "2.0",
      id: 6,
      error: { code: -32601 },
    });

    const unknownTool = await server.handlePayload({
      jsonrpc: "2.0",
      id: 7,
      method: "tools/call",
      params: { name: "not_a_mcp_tool", arguments: {} },
    });
    expect(unknownTool).toMatchObject({
      jsonrpc: "2.0",
      id: 7,
      error: { code: -32602 },
    });

    // Mixed batch with notification and requests returns responses only for requests
    const batch = await server.handlePayload([
      { jsonrpc: "2.0", method: "notifications/initialized" },
      { jsonrpc: "2.0", id: "a", method: "ping" },
    ]);
    expect(batch).toEqual([{ jsonrpc: "2.0", id: "a", result: {} }]);
  });

  it("exposes concise meta-tools in tools/list instead of dumping 200+ catalog tools", async () => {
    const httpServer = createMcpServer(stubTransport("http"));
    const listRes = (await httpServer.handlePayload({
      jsonrpc: "2.0",
      id: 10,
      method: "tools/list",
    })) as {
      result: {
        tools: Array<{ name: string; inputSchema: { properties: Record<string, unknown> } }>;
      };
    };

    const names = listRes.result.tools.map((t) => t.name);
    expect(names).toEqual([
      "snapotter_list_tools",
      "snapotter_describe_tool",
      "snapotter_run_tool",
      "snapotter_list_files",
      "snapotter_upload_file",
      "snapotter_list_pipelines",
      "snapotter_run_pipeline",
    ]);

    // HTTP mode does not advertise local filesystem path arguments
    const httpRunTool = listRes.result.tools.find((t) => t.name === "snapotter_run_tool");
    expect(httpRunTool?.inputSchema.properties).not.toHaveProperty("filePath");
    expect(httpRunTool?.inputSchema.properties).not.toHaveProperty("outputPath");

    // Stdio mode advertises local filesystem path arguments
    const stdioServer = createMcpServer(stubTransport("stdio"));
    const stdioListRes = (await stdioServer.handlePayload({
      jsonrpc: "2.0",
      id: 11,
      method: "tools/list",
    })) as {
      result: {
        tools: Array<{ name: string; inputSchema: { properties: Record<string, unknown> } }>;
      };
    };
    const stdioRunTool = stdioListRes.result.tools.find((t) => t.name === "snapotter_run_tool");
    expect(stdioRunTool?.inputSchema.properties).toHaveProperty("filePath");
    expect(stdioRunTool?.inputSchema.properties).toHaveProperty("outputPath");
  });

  it("filters tools by modality, category, and query in snapotter_list_tools", async () => {
    const audioOnly = listCatalogTools({ modality: "audio" });
    expect(audioOnly.total).toBeGreaterThan(5);
    expect(audioOnly.tools.every((t) => t.modality === "audio")).toBe(true);
    expect(audioOnly.tools[0]).toEqual(
      expect.objectContaining({
        id: expect.any(String),
        section: "audio",
        modality: "audio",
        category: expect.any(String),
        acceptedInputs: expect.any(Array),
        executionHint: expect.stringMatching(/^(fast|long)$/),
      }),
    );

    const byCategory = listCatalogTools({ category: "pdf-organize" });
    expect(byCategory.total).toBeGreaterThan(0);
    expect(byCategory.tools.every((t) => t.category === "pdf-organize")).toBe(true);

    const byQuery = listCatalogTools({ query: "resize image", limit: 10 });
    expect(byQuery.tools.some((t) => t.id === "resize")).toBe(true);
    expect(byQuery.count).toBeLessThanOrEqual(10);
  });

  it("derives settings JSON Schema and AI bundle metadata for every catalog tool", async () => {
    const resize = await describeCatalogTool("resize");
    expect(resize.id).toBe("resize");
    expect(resize.section).toBe("image");
    expect(resize.aiBundle).toBeNull();
    expect(resize.settingsSchema).toMatchObject({
      type: "object",
      properties: expect.objectContaining({
        width: expect.objectContaining({ type: "number" }),
        height: expect.objectContaining({ type: "number" }),
      }),
    });

    const removeBg = await describeCatalogTool("remove-background", {
      isBundleInstalled: () => false,
    });
    expect(removeBg.aiBundle).toMatchObject({
      bundleId: "background-removal",
      installed: false,
    });

    const qr = await describeCatalogTool("qr-generate");
    expect(qr.inputContract.requiresFile).toBe(false);
    expect(qr.inputContract.requestEncoding).toBe("application/json");
    expect(qr.settingsSchema).toMatchObject({
      type: "object",
      properties: expect.objectContaining({
        text: expect.objectContaining({ type: "string" }),
      }),
    });

    // Every tool in TOOLS resolves without throwing and produces an object JSON Schema
    for (const tool of TOOLS) {
      const described = await describeCatalogTool(tool.id);
      expect(described.id).toBe(tool.id);
      expect(described.settingsSchema.type).toBe("object");
    }
  });

  it("rejects filePath, filePaths, and outputPath on HTTP mode to prevent LFI", async () => {
    let backendCalled = false;
    const server = createMcpServer(
      stubTransport("http", async () => {
        backendCalled = true;
        return jsonResponse(200, {});
      }),
    );

    for (const call of [
      {
        name: "snapotter_run_tool",
        arguments: { toolId: "resize", filePath: "/etc/passwd", settings: { width: 100 } },
      },
      {
        name: "snapotter_run_tool",
        arguments: { toolId: "merge-pdf", filePaths: ["/etc/hosts", "/etc/passwd"] },
      },
      {
        name: "snapotter_run_tool",
        arguments: {
          toolId: "qr-generate",
          settings: { text: "hi" },
          outputPath: "/tmp/pwned.png",
        },
      },
      {
        name: "snapotter_upload_file",
        arguments: { filePath: "/etc/shadow" },
      },
      {
        name: "snapotter_run_pipeline",
        arguments: { pipelineId: "pipe-1", filePath: "/etc/passwd" },
      },
    ]) {
      const res = (await server.handlePayload({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: call,
      })) as { result: unknown };
      const parsed = parseToolText(res.result);
      expect(parsed.isError).toBe(true);
      expect(parsed.data.code).toBe("VALIDATION_ERROR");
      expect(parsed.data.reason).toBe("local_path_forbidden");
    }
    expect(backendCalled).toBe(false);
  });

  it("stages public HTTP URL inputs through /api/v1/fetch-urls after passing SSRF validation", async () => {
    const calls: string[] = [];
    const transport = stubTransport("http", async ({ method, path }) => {
      calls.push(`${method} ${path}`);
      if (method === "POST" && path === "/api/v1/fetch-urls") {
        return jsonResponse(200, {
          results: [
            {
              success: true,
              url: "http://93.184.216.34/banner.png",
              filename: "banner.png",
              contentType: "image/png",
              size: 4,
              downloadUrl: "/api/v1/download/fetch-1/banner.png",
            },
          ],
        });
      }
      if (method === "GET" && path === "/api/v1/download/fetch-1/banner.png") {
        return binaryResponse(200, Buffer.from([137, 80, 78, 71]), "image/png");
      }
      if (method === "POST" && path === "/api/v1/files/upload") {
        return jsonResponse(201, {
          files: [{ id: "file-url-1", originalName: "custom.png", mimeType: "image/png", size: 4 }],
        });
      }
      return jsonResponse(404, { error: "Not found" });
    });

    const server = createMcpServer(transport);
    const res = (await server.handlePayload({
      jsonrpc: "2.0",
      id: 19,
      method: "tools/call",
      params: {
        name: "snapotter_upload_file",
        arguments: {
          url: "http://93.184.216.34/banner.png",
          filename: "custom.png",
        },
      },
    })) as { result: unknown };

    const parsed = parseToolText(res.result);
    expect(parsed.isError).toBe(false);
    expect(parsed.data.fileId).toBe("file-url-1");
    expect(calls).toEqual([
      "POST /api/v1/fetch-urls",
      "GET /api/v1/download/fetch-1/banner.png",
      "POST /api/v1/files/upload",
    ]);
  });

  it("blocks private, loopback, link-local metadata, and non-HTTP URLs via SSRF guard", async () => {
    const server = createMcpServer(stubTransport("http"));

    for (const blockedUrl of [
      "http://127.0.0.1:13490/api/v1/settings",
      "http://169.254.169.254/latest/meta-data/",
      "http://10.0.0.5/internal.png",
      "http://192.168.1.1/admin.png",
      "http://[::1]:8080/secret.png",
      "http://[::ffff:127.0.0.1]/secret.png",
      "file:///etc/passwd",
    ]) {
      const runRes = (await server.handlePayload({
        jsonrpc: "2.0",
        id: 20,
        method: "tools/call",
        params: {
          name: "snapotter_run_tool",
          arguments: { toolId: "resize", url: blockedUrl, settings: { width: 64 } },
        },
      })) as { result: unknown };
      const parsedRun = parseToolText(runRes.result);
      expect(parsedRun.isError, blockedUrl).toBe(true);
      expect(String(parsedRun.data.error), blockedUrl).toMatch(
        /private|reserved|HTTP and HTTPS|Invalid URL/i,
      );

      const uploadRes = (await server.handlePayload({
        jsonrpc: "2.0",
        id: 21,
        method: "tools/call",
        params: {
          name: "snapotter_upload_file",
          arguments: { url: blockedUrl },
        },
      })) as { result: unknown };
      const parsedUpload = parseToolText(uploadRes.result);
      expect(parsedUpload.isError, blockedUrl).toBe(true);
    }
  });

  it("uploads local file in stdio mode, polls 202 async job to completion, saves outputPath and library file", async () => {
    const dir = await mkdtemp(join(tmpdir(), "mcp-stdio-test-"));
    tempDirs.push(dir);
    const inputPath = join(dir, "sample.wav");
    const outputPath = join(dir, "out", "transcript.txt");
    await writeFile(inputPath, Buffer.from("RIFF....WAVEfmt ", "utf8"));

    let jobPolls = 0;
    const seenRequests: Array<{ method: string; path: string; auth: string | null }> = [];

    const transport = createHttpClientTransport({
      baseUrl: "https://snapotter.internal:8443/subpath",
      apiKey: "si_test_secret_key",
      cwd: dir,
      fetchImpl: async (input, init) => {
        const url = new URL(String(input));
        const headers = new Headers(init?.headers);
        seenRequests.push({
          method: init?.method ?? "GET",
          path: `${url.pathname}${url.search}`,
          auth: headers.get("authorization"),
        });

        if (url.pathname === "/subpath/api/v1/tools/audio/transcribe-audio") {
          const ct = headers.get("content-type") ?? "";
          expect(ct).toContain("multipart/form-data; boundary=");
          return new Response(
            JSON.stringify({
              jobId: "job-async-1",
              async: true,
              statusUrl: "/api/v1/jobs/job-async-1",
            }),
            { status: 202, headers: { "content-type": "application/json" } },
          );
        }

        if (url.pathname === "/subpath/api/v1/jobs/job-async-1") {
          jobPolls++;
          if (jobPolls === 1) {
            return new Response(
              JSON.stringify({
                jobId: "job-async-1",
                status: "processing",
                progress: { percent: 45, stage: "Transcribing" },
              }),
              { status: 200, headers: { "content-type": "application/json" } },
            );
          }
          return new Response(
            JSON.stringify({
              jobId: "job-async-1",
              status: "completed",
              result: {
                jobId: "job-async-1",
                downloadUrl: "/api/v1/download/job-async-1/sample.txt",
                originalSize: 16,
                processedSize: 21,
                language: "en",
                segments: 1,
              },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }

        if (url.pathname === "/subpath/api/v1/download/job-async-1/sample.txt") {
          return new Response("Hello from SnapOtter!", {
            status: 200,
            headers: { "content-type": "text/plain; charset=utf-8" },
          });
        }

        if (url.pathname === "/subpath/api/v1/files/upload") {
          return new Response(
            JSON.stringify({
              files: [
                {
                  id: "lib-saved-99",
                  originalName: "sample.txt",
                  mimeType: "text/plain",
                  size: 21,
                  width: null,
                  height: null,
                  version: 1,
                  parentId: null,
                  toolChain: ["transcribe-audio"],
                  createdAt: "2026-12-14T00:00:00.000Z",
                },
              ],
            }),
            { status: 201, headers: { "content-type": "application/json" } },
          );
        }

        return new Response(JSON.stringify({ error: `Unexpected ${url.pathname}` }), {
          status: 404,
          headers: { "content-type": "application/json" },
        });
      },
    });

    const server = createMcpServer(transport);
    const res = (await server.handlePayload({
      jsonrpc: "2.0",
      id: 30,
      method: "tools/call",
      params: {
        name: "snapotter_run_tool",
        arguments: {
          toolId: "transcribe-audio",
          filePath: inputPath,
          settings: { language: "en", outputFormat: "txt" },
          saveToLibrary: true,
          outputPath,
        },
      },
    })) as { result: unknown };

    const parsed = parseToolText(res.result);
    expect(parsed.isError).toBe(false);
    expect(jobPolls).toBe(2);
    expect(parsed.data).toMatchObject({
      jobId: "job-async-1",
      toolId: "transcribe-audio",
      downloadUrl: "/api/v1/download/job-async-1/sample.txt",
      savedFileId: "lib-saved-99",
      outputPath,
      inlineText: "Hello from SnapOtter!",
      result: expect.objectContaining({
        language: "en",
        segments: 1,
      }),
    });

    const written = await readFile(outputPath, "utf8");
    expect(written).toBe("Hello from SnapOtter!");
    expect(seenRequests.every((r) => r.auth === "Bearer si_test_secret_key")).toBe(true);
  });

  it("runs saved pipelines and library tools and streams pure JSON-RPC lines over stdio", async () => {
    const requests: string[] = [];
    const transport = stubTransport("stdio", async ({ method, path }) => {
      requests.push(`${method} ${path}`);
      if (method === "GET" && path.startsWith("/api/v1/files?")) {
        return jsonResponse(200, {
          files: [{ id: "file-1", originalName: "photo.png", mimeType: "image/png", size: 120 }],
          total: 1,
          limit: 10,
          offset: 0,
        });
      }
      if (method === "GET" && path === "/api/v1/files/file-1") {
        return jsonResponse(200, {
          file: { id: "file-1", originalName: "photo.png", mimeType: "image/png", size: 4 },
          versions: [],
        });
      }
      if (method === "GET" && path === "/api/v1/files/file-1/download") {
        return binaryResponse(200, Buffer.from([137, 80, 78, 71]), "image/png");
      }
      if (method === "GET" && path === "/api/v1/pipeline/list") {
        return jsonResponse(200, {
          pipelines: [
            {
              id: "pipe-1",
              name: "Web Thumb",
              description: "Resize and convert",
              steps: [{ toolId: "resize", settings: { width: 320 } }],
              createdAt: "2026-12-14T00:00:00.000Z",
            },
          ],
        });
      }
      if (method === "GET" && path === "/api/v1/pipeline/pipe-1") {
        return jsonResponse(200, {
          id: "pipe-1",
          name: "Web Thumb",
          description: "Resize and convert",
          steps: [{ toolId: "resize", settings: { width: 320 } }],
          createdAt: "2026-12-14T00:00:00.000Z",
        });
      }
      if (method === "POST" && path === "/api/v1/pipeline/execute") {
        return jsonResponse(202, { jobId: "pipe-job-1", async: true });
      }
      if (method === "GET" && path === "/api/v1/jobs/pipe-job-1") {
        return jsonResponse(200, {
          jobId: "pipe-job-1",
          status: "completed",
          result: {
            jobId: "pipe-job-1",
            downloadUrl: "/api/v1/download/pipe-job-1/photo_thumb.png",
            processedSize: 98,
            stepsCompleted: 1,
          },
        });
      }
      return jsonResponse(404, { error: "Not found" });
    });

    const server = createMcpServer(transport);
    const input = new PassThrough();
    const output = new PassThrough();
    const error = new PassThrough();

    const outChunks: Buffer[] = [];
    output.on("data", (chunk: Buffer) => outChunks.push(chunk));

    const loopPromise = runStdioLoop(server, { input, output, error });

    input.write(
      `${JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "snapotter_list_files", arguments: { limit: 10 } },
      })}\n`,
    );
    input.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);
    input.write(
      `${JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "snapotter_list_pipelines", arguments: {} },
      })}\n`,
    );
    input.write(
      `${JSON.stringify({
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: {
          name: "snapotter_run_pipeline",
          arguments: { pipelineId: "pipe-1", fileId: "file-1" },
        },
      })}\n`,
    );
    input.end();

    await loopPromise;

    const stdoutText = Buffer.concat(outChunks).toString("utf8");
    const lines = stdoutText.trim().split("\n");
    // Notification emitted no line; 3 requests emitted exactly 3 pure JSON-RPC lines
    expect(lines).toHaveLength(3);

    const parsedLines = lines.map((line) => JSON.parse(line) as { id: number; result: unknown });
    expect(parsedLines.map((l) => l.id)).toEqual([1, 2, 3]);

    const filesData = parseToolText(parsedLines[0].result);
    expect(filesData.isError).toBe(false);
    expect(filesData.data.total).toBe(1);

    const pipesData = parseToolText(parsedLines[1].result);
    expect(pipesData.isError).toBe(false);
    expect((pipesData.data.pipelines as unknown[]).length).toBe(1);

    const runPipeData = parseToolText(parsedLines[2].result);
    expect(runPipeData.isError).toBe(false);
    expect(runPipeData.data).toMatchObject({
      jobId: "pipe-job-1",
      pipelineId: "pipe-1",
      downloadUrl: "/api/v1/download/pipe-job-1/photo_thumb.png",
    });
    expect(requests).toContain("GET /api/v1/pipeline/pipe-1");
    expect(requests).toContain("POST /api/v1/pipeline/execute");
  });

  it("reports failed and canceled async jobs as structured tool errors", async () => {
    const transport = stubTransport("http", async ({ method, path }) => {
      if (method === "POST" && path === "/api/v1/tools/image/qr-generate") {
        return jsonResponse(202, { jobId: "job-fail-1", async: true });
      }
      if (method === "GET" && path === "/api/v1/jobs/job-fail-1") {
        return jsonResponse(200, {
          jobId: "job-fail-1",
          status: "failed",
          error: { message: "Encoder crashed", code: "ENCODE_FAILED" },
        });
      }
      return jsonResponse(404, { error: "Not found" });
    });

    const server = createMcpServer(transport);
    const res = (await server.handlePayload({
      jsonrpc: "2.0",
      id: 40,
      method: "tools/call",
      params: {
        name: "snapotter_run_tool",
        arguments: { toolId: "qr-generate", settings: { text: "hello" } },
      },
    })) as { result: unknown };

    const parsed = parseToolText(res.result);
    expect(parsed.isError).toBe(true);
    expect(parsed.data).toMatchObject({
      error: "Encoder crashed",
      code: "ENCODE_FAILED",
    });
  });

  it("parses stdio CLI arguments and environment variables and keeps subprocess stdout pure JSON-RPC", async () => {
    expect(
      parseMcpCliArgs([], {
        SNAPOTTER_API_URL: "https://otter.example.com/app/",
        SNAPOTTER_API_KEY: "si_env_key",
      }),
    ).toEqual({
      baseUrl: "https://otter.example.com/app",
      apiKey: "si_env_key",
      requestTimeoutMs: 120_000,
      usedDefaultUrl: false,
      help: false,
    });

    expect(
      parseMcpCliArgs(
        ["--url", "http://127.0.0.1:13490", "--api-key", "si_flag", "--request-timeout", "45"],
        {
          SNAPOTTER_API_URL: "https://ignored.example.com",
        },
      ),
    ).toMatchObject({
      baseUrl: "http://127.0.0.1:13490",
      apiKey: "si_flag",
      requestTimeoutMs: 45_000,
    });

    expect(() => parseMcpCliArgs(["--url", "ftp://bad.example.com"], {})).toThrow(/http/i);
    expect(() => parseMcpCliArgs(["--bogus"], {})).toThrow(/Unknown argument/i);

    const complex = zodToJsonSchema(
      z.object({
        count: z.number().int().min(1).max(10).default(5).describe("Item count"),
        label: z.string().nullable(),
        tags: z.array(z.enum(["a", "b"])).min(1),
        pair: z.tuple([z.number(), z.boolean()]),
        extra: z.record(z.string()).optional(),
      }),
    );
    expect(complex).toMatchObject({
      type: "object",
      required: ["label", "tags", "pair"],
      properties: {
        count: { type: "integer", minimum: 1, maximum: 10, default: 5, description: "Item count" },
        label: { type: ["string", "null"] },
        tags: { type: "array", minItems: 1, items: { type: "string", enum: ["a", "b"] } },
        pair: { type: "array", minItems: 2, maxItems: 2 },
        extra: { type: "object", additionalProperties: { type: "string" } },
      },
    });

    // Spawn the real CLI entry point and verify stdout contains pure JSON-RPC 2.0 lines only
    const repoRoot = resolve(import.meta.dirname, "../../..");
    const tsxBin = resolve(repoRoot, "apps/api/node_modules/.bin/tsx");
    const cliEntry = resolve(repoRoot, "apps/api/src/mcp/cli.ts");

    const childResult = await new Promise<{ code: number | null; stdout: string; stderr: string }>(
      (resolveChild, rejectChild) => {
        const child = spawn(tsxBin, [cliEntry], {
          cwd: repoRoot,
          env: {
            ...process.env,
            SNAPOTTER_API_URL: "http://127.0.0.1:13490",
            SNAPOTTER_API_KEY: "si_cli_test",
          },
          stdio: ["pipe", "pipe", "pipe"],
        });

        const out: Buffer[] = [];
        const err: Buffer[] = [];
        child.stdout.on("data", (d: Buffer) => out.push(d));
        child.stderr.on("data", (d: Buffer) => err.push(d));
        child.on("error", rejectChild);
        child.on("close", (code) => {
          resolveChild({
            code,
            stdout: Buffer.concat(out).toString("utf8"),
            stderr: Buffer.concat(err).toString("utf8"),
          });
        });

        child.stdin.write(
          `${JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "initialize",
            params: { protocolVersion: "2025-03-26" },
          })}\n`,
        );
        child.stdin.write(
          `${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`,
        );
        child.stdin.write(
          `${JSON.stringify({
            jsonrpc: "2.0",
            id: 2,
            method: "tools/call",
            params: { name: "snapotter_describe_tool", arguments: { toolId: "resize" } },
          })}\n`,
        );
        child.stdin.end();
      },
    );

    expect(childResult.code).toBe(0);
    const outLines = childResult.stdout.trim().split("\n");
    expect(outLines).toHaveLength(2);
    const msg1 = JSON.parse(outLines[0]) as { id: number; result: { protocolVersion: string } };
    const msg2 = JSON.parse(outLines[1]) as { id: number; result: unknown };
    expect(msg1.id).toBe(1);
    expect(msg1.result.protocolVersion).toBe("2025-03-26");
    expect(msg2.id).toBe(2);
    expect(parseToolText(msg2.result).data.id).toBe("resize");
  });
});
