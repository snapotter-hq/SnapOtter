import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createMcpServer } from "../../../apps/api/src/mcp/server.js";
import { createHttpClientTransport } from "../../../apps/api/src/mcp/stdio-transport.js";
import { fixtures, readFixture } from "../../fixtures/index.js";
import {
  buildTestApp,
  createMultipartPayload,
  loginAsAdmin,
  type TestApp,
} from "../test-server.js";

const PNG_200x150 = readFixture(fixtures.image.base.png200);

interface McpCallResponse {
  jsonrpc: "2.0";
  id: string | number | null;
  result?: {
    isError?: boolean;
    content?: Array<{ type: string; text: string }>;
    [key: string]: unknown;
  };
  error?: {
    code: number;
    message: string;
  };
}

function parseMcpToolCall(body: string): { isError: boolean; data: Record<string, unknown> } {
  const rpc = JSON.parse(body) as McpCallResponse;
  expect(rpc.error).toBeUndefined();
  const text = rpc.result?.content?.[0]?.text ?? "{}";
  return {
    isError: Boolean(rpc.result?.isError),
    data: JSON.parse(text) as Record<string, unknown>,
  };
}

describe("MCP Streamable HTTP and stdio integration", () => {
  let testApp: TestApp;
  let adminSessionToken: string;
  let fullApiKey: string;
  let uploadedFileId: string;

  async function createApiKey(name: string, permissions?: string[]): Promise<string> {
    const res = await testApp.app.inject({
      method: "POST",
      url: "/api/v1/api-keys",
      headers: { authorization: `Bearer ${adminSessionToken}` },
      payload: permissions ? { name, permissions } : { name },
    });
    expect(res.statusCode).toBe(201);
    const body = JSON.parse(res.body) as { key: string };
    expect(body.key.startsWith("si_")).toBe(true);
    return body.key;
  }

  beforeAll(async () => {
    testApp = await buildTestApp();
    adminSessionToken = await loginAsAdmin(testApp.app);
    fullApiKey = await createApiKey("mcp-full-key");

    const mp = createMultipartPayload([
      {
        name: "file",
        filename: "sample.png",
        contentType: "image/png",
        content: PNG_200x150,
      },
    ]);
    const uploadRes = await testApp.app.inject({
      method: "POST",
      url: "/api/v1/files/upload",
      headers: {
        authorization: `Bearer ${fullApiKey}`,
        "content-type": mp.contentType,
      },
      payload: mp.body,
    });
    expect(uploadRes.statusCode).toBe(201);
    const uploaded = JSON.parse(uploadRes.body) as { files: Array<{ id: string }> };
    uploadedFileId = uploaded.files[0].id;
  });

  afterAll(async () => {
    await testApp.cleanup();
  });

  it("enforces authentication and Streamable HTTP method rules on /api/v1/mcp", async () => {
    const unauth = await testApp.app.inject({
      method: "POST",
      url: "/api/v1/mcp",
      payload: { jsonrpc: "2.0", id: 1, method: "ping" },
    });
    expect(unauth.statusCode).toBe(401);

    const badKey = await testApp.app.inject({
      method: "POST",
      url: "/api/v1/mcp",
      headers: { authorization: "Bearer si_invalid_key_value" },
      payload: { jsonrpc: "2.0", id: 1, method: "ping" },
    });
    expect(badKey.statusCode).toBe(401);

    const getRes = await testApp.app.inject({
      method: "GET",
      url: "/api/v1/mcp",
      headers: { authorization: `Bearer ${fullApiKey}` },
    });
    expect(getRes.statusCode).toBe(405);
    expect(getRes.headers.allow).toBe("POST");

    const initRes = await testApp.app.inject({
      method: "POST",
      url: "/api/v1/mcp",
      headers: { authorization: `Bearer ${fullApiKey}` },
      payload: {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2025-03-26" },
      },
    });
    expect(initRes.statusCode).toBe(200);
    expect(JSON.parse(initRes.body)).toMatchObject({
      jsonrpc: "2.0",
      id: 1,
      result: {
        protocolVersion: "2025-03-26",
        serverInfo: { name: "snapotter-mcp" },
      },
    });

    const notifRes = await testApp.app.inject({
      method: "POST",
      url: "/api/v1/mcp",
      headers: { authorization: `Bearer ${fullApiKey}` },
      payload: { jsonrpc: "2.0", method: "notifications/initialized" },
    });
    expect(notifRes.statusCode).toBe(202);
    expect(notifRes.body).toBe("");
  });

  it("enforces API key permission scopes across tools:use, files:own, and pipelines:own", async () => {
    const filesOnlyKey = await createApiKey("mcp-files-only", ["files:own"]);
    const toolsOnlyKey = await createApiKey("mcp-tools-only", ["tools:use"]);
    const pipelinesOnlyKey = await createApiKey("mcp-pipelines-only", ["pipelines:own"]);

    // files:own key can list library files, but cannot run tools
    const listFilesOk = await testApp.app.inject({
      method: "POST",
      url: "/api/v1/mcp",
      headers: { authorization: `Bearer ${filesOnlyKey}` },
      payload: {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "snapotter_list_files", arguments: { limit: 5 } },
      },
    });
    expect(listFilesOk.statusCode).toBe(200);
    expect(parseMcpToolCall(listFilesOk.body).isError).toBe(false);

    const runDenied = await testApp.app.inject({
      method: "POST",
      url: "/api/v1/mcp",
      headers: { authorization: `Bearer ${filesOnlyKey}` },
      payload: {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: {
          name: "snapotter_run_tool",
          arguments: {
            toolId: "convert-case",
            settings: { text: "hello world", mode: "upper" },
          },
        },
      },
    });
    const parsedRunDenied = parseMcpToolCall(runDenied.body);
    expect(parsedRunDenied.isError).toBe(true);
    expect(parsedRunDenied.data.status).toBe(403);

    // tools:use key can run non-library tools, but cannot access library or saved pipelines
    const convertOk = await testApp.app.inject({
      method: "POST",
      url: "/api/v1/mcp",
      headers: { authorization: `Bearer ${toolsOnlyKey}` },
      payload: {
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: {
          name: "snapotter_run_tool",
          arguments: {
            toolId: "convert-case",
            settings: { text: "hello world", mode: "upper" },
          },
        },
      },
    });
    const parsedConvert = parseMcpToolCall(convertOk.body);
    expect(parsedConvert.isError).toBe(false);
    expect(parsedConvert.data.result).toMatchObject({ mode: "upper", result: "HELLO WORLD" });

    const filesDenied = await testApp.app.inject({
      method: "POST",
      url: "/api/v1/mcp",
      headers: { authorization: `Bearer ${toolsOnlyKey}` },
      payload: {
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: { name: "snapotter_list_files", arguments: {} },
      },
    });
    const parsedFilesDenied = parseMcpToolCall(filesDenied.body);
    expect(parsedFilesDenied.isError).toBe(true);
    expect(parsedFilesDenied.data.status).toBe(403);

    const useFileIdDenied = await testApp.app.inject({
      method: "POST",
      url: "/api/v1/mcp",
      headers: { authorization: `Bearer ${toolsOnlyKey}` },
      payload: {
        jsonrpc: "2.0",
        id: 5,
        method: "tools/call",
        params: {
          name: "snapotter_run_tool",
          arguments: {
            toolId: "resize",
            fileId: uploadedFileId,
            settings: { width: 64 },
          },
        },
      },
    });
    const parsedUseFileDenied = parseMcpToolCall(useFileIdDenied.body);
    expect(parsedUseFileDenied.isError).toBe(true);
    expect(parsedUseFileDenied.data.status).toBe(403);

    const pipesDenied = await testApp.app.inject({
      method: "POST",
      url: "/api/v1/mcp",
      headers: { authorization: `Bearer ${toolsOnlyKey}` },
      payload: {
        jsonrpc: "2.0",
        id: 6,
        method: "tools/call",
        params: { name: "snapotter_list_pipelines", arguments: {} },
      },
    });
    const parsedPipesDenied = parseMcpToolCall(pipesDenied.body);
    expect(parsedPipesDenied.isError).toBe(true);
    expect(parsedPipesDenied.data.status).toBe(403);

    // pipelines:own key can list saved pipelines, but cannot run tools or read the library
    const listPipesOk = await testApp.app.inject({
      method: "POST",
      url: "/api/v1/mcp",
      headers: { authorization: `Bearer ${pipelinesOnlyKey}` },
      payload: {
        jsonrpc: "2.0",
        id: 7,
        method: "tools/call",
        params: { name: "snapotter_list_pipelines", arguments: {} },
      },
    });
    expect(listPipesOk.statusCode).toBe(200);
    expect(parseMcpToolCall(listPipesOk.body).isError).toBe(false);

    const pipesToolDenied = await testApp.app.inject({
      method: "POST",
      url: "/api/v1/mcp",
      headers: { authorization: `Bearer ${pipelinesOnlyKey}` },
      payload: {
        jsonrpc: "2.0",
        id: 8,
        method: "tools/call",
        params: {
          name: "snapotter_run_tool",
          arguments: {
            toolId: "convert-case",
            settings: { text: "hello world", mode: "upper" },
          },
        },
      },
    });
    expect(parseMcpToolCall(pipesToolDenied.body).data.status).toBe(403);
  });

  it("blocks LFI filePath and SSRF loopback URLs over HTTP /api/v1/mcp", async () => {
    const lfiRes = await testApp.app.inject({
      method: "POST",
      url: "/api/v1/mcp",
      headers: { authorization: `Bearer ${fullApiKey}` },
      payload: {
        jsonrpc: "2.0",
        id: 10,
        method: "tools/call",
        params: {
          name: "snapotter_run_tool",
          arguments: { toolId: "resize", filePath: "/etc/passwd", settings: { width: 50 } },
        },
      },
    });
    const lfi = parseMcpToolCall(lfiRes.body);
    expect(lfi.isError).toBe(true);
    expect(lfi.data.code).toBe("VALIDATION_ERROR");
    expect(lfi.data.reason).toBe("local_path_forbidden");

    const ssrfRes = await testApp.app.inject({
      method: "POST",
      url: "/api/v1/mcp",
      headers: { authorization: `Bearer ${fullApiKey}` },
      payload: {
        jsonrpc: "2.0",
        id: 11,
        method: "tools/call",
        params: {
          name: "snapotter_run_tool",
          arguments: {
            toolId: "resize",
            url: "http://127.0.0.1:13490/api/v1/health",
            settings: { width: 50 },
          },
        },
      },
    });
    const ssrf = parseMcpToolCall(ssrfRes.body);
    expect(ssrf.isError).toBe(true);
    expect(String(ssrf.data.error)).toMatch(/private|reserved/i);
  });

  it("runs a real tool and a saved pipeline end-to-end via HTTP /api/v1/mcp and stdio client", async () => {
    // 1. Run `resize` on the library fileId and persist result back to the library
    const runToolRes = await testApp.app.inject({
      method: "POST",
      url: "/api/v1/mcp",
      headers: { authorization: `Bearer ${fullApiKey}` },
      payload: {
        jsonrpc: "2.0",
        id: 20,
        method: "tools/call",
        params: {
          name: "snapotter_run_tool",
          arguments: {
            toolId: "resize",
            fileId: uploadedFileId,
            settings: { width: 80 },
            saveToLibrary: true,
          },
        },
      },
    });
    expect(runToolRes.statusCode).toBe(200);
    const toolResult = parseMcpToolCall(runToolRes.body);
    expect(toolResult.isError).toBe(false);
    expect(typeof toolResult.data.downloadUrl).toBe("string");
    expect(typeof toolResult.data.savedFileId).toBe("string");

    const dlToolRes = await testApp.app.inject({
      method: "GET",
      url: String(toolResult.data.downloadUrl),
    });
    expect(dlToolRes.statusCode).toBe(200);
    const resizedMeta = await sharp(dlToolRes.rawPayload).metadata();
    expect(resizedMeta.width).toBe(80);

    // 2. Save a two-step pipeline, list it, and run it via MCP
    const savePipeRes = await testApp.app.inject({
      method: "POST",
      url: "/api/v1/pipeline/save",
      headers: { authorization: `Bearer ${fullApiKey}` },
      payload: {
        name: "MCP Thumbnail Pipeline",
        description: "Resize to 60px then rotate 90deg",
        steps: [
          { toolId: "resize", settings: { width: 60 } },
          { toolId: "rotate", settings: { angle: 90 } },
        ],
      },
    });
    expect(savePipeRes.statusCode).toBe(201);
    const savedPipeId = (JSON.parse(savePipeRes.body) as { id: string }).id;

    const listPipeRes = await testApp.app.inject({
      method: "POST",
      url: "/api/v1/mcp",
      headers: { authorization: `Bearer ${fullApiKey}` },
      payload: {
        jsonrpc: "2.0",
        id: 21,
        method: "tools/call",
        params: {
          name: "snapotter_list_pipelines",
          arguments: { query: "Thumbnail" },
        },
      },
    });
    const listedPipes = parseMcpToolCall(listPipeRes.body);
    expect(listedPipes.isError).toBe(false);
    expect(
      (listedPipes.data.pipelines as Array<{ id: string }>).some((p) => p.id === savedPipeId),
    ).toBe(true);

    const runPipeRes = await testApp.app.inject({
      method: "POST",
      url: "/api/v1/mcp",
      headers: { authorization: `Bearer ${fullApiKey}` },
      payload: {
        jsonrpc: "2.0",
        id: 22,
        method: "tools/call",
        params: {
          name: "snapotter_run_pipeline",
          arguments: {
            pipelineId: savedPipeId,
            fileId: uploadedFileId,
            saveToLibrary: true,
          },
        },
      },
    });
    const pipeResult = parseMcpToolCall(runPipeRes.body);
    expect(pipeResult.isError).toBe(false);
    expect(typeof pipeResult.data.downloadUrl).toBe("string");
    expect(typeof pipeResult.data.savedFileId).toBe("string");

    const dlPipeRes = await testApp.app.inject({
      method: "GET",
      url: String(pipeResult.data.downloadUrl),
    });
    expect(dlPipeRes.statusCode).toBe(200);
    const pipeImgMeta = await sharp(dlPipeRes.rawPayload).metadata();
    // 200x150 resized to width=60 becomes 60x45, then rotated 90 degrees becomes 45x60
    expect(pipeImgMeta.width).toBe(45);
    expect(pipeImgMeta.height).toBe(60);

    // 3. Exercise stdio HTTP client transport against a real ephemeral bound port
    const dir = await mkdtemp(join(tmpdir(), "mcp-live-stdio-"));
    try {
      const localInput = join(dir, "local.png");
      const localOutput = join(dir, "resized.png");
      await writeFile(localInput, PNG_200x150);

      const boundUrl = await testApp.app.listen({ port: 0, host: "127.0.0.1" });
      const stdioTransport = createHttpClientTransport({
        baseUrl: boundUrl,
        apiKey: fullApiKey,
        cwd: dir,
      });
      const stdioServer = createMcpServer(stdioTransport);
      const stdioRpc = (await stdioServer.handlePayload({
        jsonrpc: "2.0",
        id: 30,
        method: "tools/call",
        params: {
          name: "snapotter_run_tool",
          arguments: {
            toolId: "resize",
            filePath: localInput,
            outputPath: localOutput,
            settings: { width: 50 },
          },
        },
      })) as McpCallResponse;

      expect(stdioRpc.result?.isError).toBeFalsy();
      const diskMeta = await sharp(await readFile(localOutput)).metadata();
      expect(diskMeta.width).toBe(50);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
