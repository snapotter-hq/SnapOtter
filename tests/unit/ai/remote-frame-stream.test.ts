import { randomUUID } from "node:crypto";
import type { ReadStream } from "node:fs";
import { mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type RequestListener, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { APP_VERSION } from "@snapotter/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  createdStreams: [] as ReadStream[],
  readFilePaths: [] as string[],
  onStreamCreated: null as (() => void) | null,
}));

vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();
  return {
    ...actual,
    createReadStream: (...args: Parameters<typeof actual.createReadStream>) => {
      const stream = actual.createReadStream(...args);
      state.createdStreams.push(stream);
      state.onStreamCreated?.();
      return stream;
    },
  };
});

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...actual,
    readFile: (...args: Parameters<typeof actual.readFile>) => {
      state.readFilePaths.push(String(args[0]));
      return actual.readFile(...args);
    },
  };
});

import {
  BINARY_FRAME_CONTENT_TYPE,
  executeRemoteAiScript,
  postRemoteFrame,
  type RemoteAiConfig,
  resetRemoteAiStateForTests,
} from "../../../packages/ai/src/remote-client.js";
import { executeRemoteOcr } from "../../../packages/ai/src/remote-ocr-client.js";

function packFrame(header: Record<string, unknown>, blobs: Buffer[] = []): Buffer {
  const headerBytes = Buffer.from(JSON.stringify(header), "utf-8");
  const prefix = Buffer.alloc(4);
  prefix.writeUInt32BE(headerBytes.byteLength, 0);
  return Buffer.concat([prefix, headerBytes, ...blobs]);
}

function readAll(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks)));
  });
}

const TOKEN = `frame-${randomUUID()}`;

describe("remote AI frame streaming (issue #6429)", () => {
  let tempDir: string;
  const openServers: Server[] = [];

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), "snapotter-frame-stream-"));
    state.createdStreams.length = 0;
    state.readFilePaths.length = 0;
    state.onStreamCreated = null;
    resetRemoteAiStateForTests();
  });

  afterEach(async () => {
    for (const server of openServers.splice(0)) {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    vi.unstubAllEnvs();
    rmSync(tempDir, { recursive: true, force: true });
  });

  async function listen(handler: RequestListener): Promise<string> {
    const server = createServer(handler);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    openServers.push(server);
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;
    return `http://127.0.0.1:${port}`;
  }

  function configFor(url: string): RemoteAiConfig {
    return {
      url,
      origin: url,
      token: TOKEN,
      connectTimeoutMs: 5_000,
      fallback: "local",
    };
  }

  it("streams Buffer and file parts in order with the declared Content-Length", async () => {
    const headerPart = Buffer.from([0, 0, 0, 2, 0x7b, 0x7d]);
    const firstPath = join(tempDir, "first.bin");
    const secondPath = join(tempDir, "second.bin");
    const emptyPath = join(tempDir, "empty.bin");
    const firstBytes = Buffer.alloc(96 * 1024, 0x11);
    const secondBytes = Buffer.alloc(160 * 1024, 0x22);
    writeFileSync(firstPath, firstBytes);
    writeFileSync(secondPath, secondBytes);
    writeFileSync(emptyPath, Buffer.alloc(0));

    let receivedLength = "";
    let receivedBody: Buffer | null = null;
    const url = await listen((req, res) => {
      receivedLength = String(req.headers["content-length"] ?? "");
      void readAll(req).then((body) => {
        receivedBody = body;
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end("{}");
      });
    });

    const body = {
      parts: [
        headerPart,
        { path: emptyPath, size: 0 },
        { path: firstPath, size: statSync(firstPath).size },
        { path: secondPath, size: statSync(secondPath).size },
      ],
    };
    const expectedLength = headerPart.byteLength + firstBytes.byteLength + secondBytes.byteLength;

    const resp = await postRemoteFrame(configFor(url), "/v1/run", body, {});

    expect(resp.statusCode).toBe(200);
    expect(receivedLength).toBe(String(expectedLength));
    expect(receivedBody).toEqual(Buffer.concat([headerPart, firstBytes, secondBytes]));
    expect(state.createdStreams.map((stream) => stream.path)).toEqual([
      emptyPath,
      firstPath,
      secondPath,
    ]);
  });

  it.each([
    ["grows", Buffer.alloc(128 * 1024, 0x33), 64 * 1024 + 1],
    ["shrinks", Buffer.alloc(64 * 1024, 0x44), 128 * 1024],
  ])("aborts when an input file %s after it was sized", async (_name, bytes, declaredSize) => {
    const inputPath = join(tempDir, "changing.bin");
    writeFileSync(inputPath, bytes);
    const url = await listen((_req, _res) => {});

    const frame = {
      parts: [Buffer.from([0, 0, 0, 2, 0x7b, 0x7d]), { path: inputPath, size: declaredSize }],
    };

    await expect(postRemoteFrame(configFor(url), "/v1/run", frame, {})).rejects.toMatchObject({
      code: "ai-remote-input-changed",
    });
    expect(state.createdStreams).toHaveLength(1);
    expect(state.createdStreams[0].destroyed).toBe(true);
  });

  it("rejects an unreadable input file as a safe operational error", async () => {
    const missingPath = join(tempDir, "missing.bin");
    const url = await listen((_req, _res) => {});

    await expect(
      postRemoteFrame(
        configFor(url),
        "/v1/run",
        {
          parts: [Buffer.from([0, 0, 0, 2, 0x7b, 0x7d]), { path: missingPath, size: 1024 }],
        },
        {},
      ),
    ).rejects.toMatchObject({
      code: "ai-remote-input-unreadable",
      statusCode: 500,
      cause: expect.objectContaining({ code: "ENOENT" }),
    });
  });

  it("closes the upload when the worker answers before reading the frame", async () => {
    const inputPath = join(tempDir, "early.bin");
    writeFileSync(inputPath, Buffer.alloc(8 * 1024 * 1024, 0xab));
    const size = statSync(inputPath).size;
    let resolveClosed!: () => void;
    const closed = new Promise<void>((resolve) => {
      resolveClosed = resolve;
    });
    const url = await listen((req, res) => {
      req.socket.once("close", () => resolveClosed());
      res.writeHead(413, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "payload_too_large" }));
    });

    const resp = await postRemoteFrame(
      configFor(url),
      "/v1/run",
      {
        parts: [Buffer.from([0, 0, 0, 2, 0x7b, 0x7d]), { path: inputPath, size }],
      },
      {},
    );

    expect(resp.statusCode).toBe(413);
    await closed;
    expect(state.createdStreams).toHaveLength(1);
    expect(state.createdStreams[0].destroyed).toBe(true);
  });

  it("destroys the open file stream when the request times out", async () => {
    const inputPath = join(tempDir, "slow.bin");
    writeFileSync(inputPath, Buffer.alloc(8 * 1024 * 1024, 0xcd));
    const size = statSync(inputPath).size;
    const url = await listen((req, _res) => {
      req.once("data", () => req.pause());
    });

    const pending = postRemoteFrame(
      configFor(url),
      "/v1/run",
      {
        parts: [Buffer.from([0, 0, 0, 2, 0x7b, 0x7d]), { path: inputPath, size }],
      },
      { timeoutMs: 200 },
    );

    await expect(pending).rejects.toMatchObject({ code: "timeout" });
    expect(state.createdStreams).toHaveLength(1);
    expect(state.createdStreams[0].destroyed).toBe(true);
  });

  it("destroys the open file stream when the request is aborted", async () => {
    const inputPath = join(tempDir, "large.bin");
    writeFileSync(inputPath, Buffer.alloc(4 * 1024 * 1024, 0x55));
    const size = statSync(inputPath).size;
    const url = await listen((req, _res) => {
      req.once("data", () => req.pause());
    });

    const streamStarted = new Promise<void>((resolve) => {
      state.onStreamCreated = resolve;
    });
    const controller = new AbortController();
    const pending = postRemoteFrame(
      configFor(url),
      "/v1/run",
      {
        parts: [Buffer.from([0, 0, 0, 2, 0x7b, 0x7d]), { path: inputPath, size }],
      },
      { signal: controller.signal },
    );

    await streamStarted;
    controller.abort();

    await expect(pending).rejects.toMatchObject({ name: "AbortError", code: "canceled" });
    expect(state.createdStreams).toHaveLength(1);
    expect(state.createdStreams[0].destroyed).toBe(true);
  });

  it("opens fresh streams when the same frame body is sent again", async () => {
    const inputPath = join(tempDir, "retry.bin");
    const bytes = Buffer.alloc(48 * 1024, 0x66);
    writeFileSync(inputPath, bytes);
    let requestCount = 0;
    const url = await listen((req, res) => {
      requestCount += 1;
      void readAll(req).then(() => {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end("{}");
      });
    });

    const frame = {
      parts: [Buffer.from([0, 0, 0, 2, 0x7b, 0x7d]), { path: inputPath, size: bytes.byteLength }],
    };

    const first = await postRemoteFrame(configFor(url), "/v1/run", frame, {});
    const second = await postRemoteFrame(configFor(url), "/v1/run", frame, {});

    expect(first.statusCode).toBe(200);
    expect(second.statusCode).toBe(200);
    expect(requestCount).toBe(2);
    expect(state.createdStreams).toHaveLength(2);
    expect(state.createdStreams[0]).not.toBe(state.createdStreams[1]);
  });

  it("streams script inputs from disk without reading the whole file into memory", async () => {
    const firstPath = join(tempDir, "input.png");
    const maskPath = join(tempDir, "mask.png");
    const firstBytes = Buffer.alloc(80 * 1024, 0x77);
    const maskBytes = Buffer.alloc(48 * 1024, 0x88);
    writeFileSync(firstPath, firstBytes);
    writeFileSync(maskPath, maskBytes);

    let receivedLength = "";
    let receivedBody: Buffer | null = null;
    const url = await listen((req, res) => {
      if (req.url === "/v1/capabilities") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            bundles: { "object-eraser-colorize": { version: "2.4.0" } },
            installedBundles: ["object-eraser-colorize"],
            gpu: true,
          }),
        );
        return;
      }
      receivedLength = String(req.headers["content-length"] ?? "");
      void readAll(req).then((body) => {
        receivedBody = body;
        res.writeHead(200, { "Content-Type": BINARY_FRAME_CONTENT_TYPE });
        res.end(packFrame({ stdout: "{}", stderr: "", exitCode: 0, outputs: [] }));
      });
    });
    vi.stubEnv("AI_REMOTE_URL", url);
    vi.stubEnv("AI_REMOTE_TOKEN", TOKEN);

    await executeRemoteAiScript(
      configFor(url),
      "inpaint.py",
      [firstPath, maskPath, join(tempDir, "out.png"), "{}"],
      { timeoutMs: 5_000 },
    );

    expect(state.createdStreams.map((stream) => stream.path)).toEqual([firstPath, maskPath]);
    expect(state.readFilePaths).not.toContain(firstPath);
    expect(state.readFilePaths).not.toContain(maskPath);
    const body = receivedBody as unknown as Buffer;
    expect(body).toBeInstanceOf(Buffer);
    expect(Number(receivedLength)).toBe(body.byteLength);
    expect(body.subarray(-(firstBytes.byteLength + maskBytes.byteLength))).toEqual(
      Buffer.concat([firstBytes, maskBytes]),
    );
  });

  it("streams OCR page inputs from disk without reading the whole file into memory", async () => {
    const inputPath = join(tempDir, "page.png");
    const bytes = Buffer.alloc(80 * 1024, 0x99);
    writeFileSync(inputPath, bytes);
    const resultBytes = Buffer.from(JSON.stringify({ text: "streamed" }), "utf-8");
    const runtime = {
      generation: "gen-stream",
      artifactVersion: "1.0.0",
      target: "linux-amd64-cpu-py312",
      providers: ["CPUExecutionProvider"],
      models: { "pp-ocrv5-server-det": "a".repeat(64) },
    };

    let receivedLength = "";
    let receivedBody: Buffer | null = null;
    const url = await listen((req, res) => {
      if (req.url === "/v1/capabilities") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            bundles: {},
            installedBundles: [],
            gpu: false,
            ocrRuntime: {
              available: true,
              protocolVersion: 1,
              snapotterVersion: APP_VERSION,
              generation: runtime.generation,
              artifactVersion: runtime.artifactVersion,
              target: runtime.target,
              qualities: ["best"],
              providers: runtime.providers,
              models: Object.keys(runtime.models),
              searchablePdf: true,
            },
          }),
        );
        return;
      }
      receivedLength = String(req.headers["content-length"] ?? "");
      void readAll(req).then((body) => {
        receivedBody = body;
        res.writeHead(200, { "Content-Type": BINARY_FRAME_CONTENT_TYPE });
        res.end(
          packFrame(
            {
              ok: true,
              runtime,
              resultSize: resultBytes.byteLength,
              pdfPages: [],
            },
            [resultBytes],
          ),
        );
      });
    });

    const run = await executeRemoteOcr(
      configFor(url),
      "ocr",
      [inputPath, JSON.stringify({ quality: "best" })],
      { timeoutMs: 5_000 },
    );

    expect(run.result).toEqual({ text: "streamed" });
    expect(state.createdStreams.map((stream) => stream.path)).toEqual([inputPath]);
    expect(state.readFilePaths).not.toContain(inputPath);
    const body = receivedBody as unknown as Buffer;
    expect(body).toBeInstanceOf(Buffer);
    expect(Number(receivedLength)).toBe(body.byteLength);
    expect(body.subarray(-bytes.byteLength)).toEqual(bytes);
  });
});
