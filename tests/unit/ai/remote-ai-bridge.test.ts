import { type ChildProcess, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type RequestListener, type Server } from "node:http";
import { createServer as createNetServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadEnv } from "../../../apps/api/src/lib/env.js";
import { hasPython, pythonBin } from "../../helpers/python-gate.js";

// Generated per run so no secret-looking literal lives in the source.
const LAN_TOKEN = `lan-${randomUUID()}`;
const LIVE_TOKEN = `live-${randomUUID()}`;

function packBinaryFrame(header: Record<string, unknown>, blobs: Buffer[] = []): Buffer {
  const headerBuf = Buffer.from(JSON.stringify(header), "utf-8");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(headerBuf.byteLength, 0);
  return Buffer.concat([lenBuf, headerBuf, ...blobs]);
}

function unpackBinaryFrame(raw: Buffer): {
  header: Record<string, unknown>;
  files: Array<{ meta: Record<string, unknown>; bytes: Buffer }>;
} {
  const headerLen = raw.readUInt32BE(0);
  const header = JSON.parse(raw.subarray(4, 4 + headerLen).toString("utf-8")) as Record<
    string,
    unknown
  >;
  const tail = raw.subarray(4 + headerLen);
  const filesMeta = (header.files as Array<Record<string, unknown>> | undefined) ?? [];
  const files: Array<{ meta: Record<string, unknown>; bytes: Buffer }> = [];
  let offset = 0;
  for (const meta of filesMeta) {
    const size = Number(meta.size ?? 0);
    files.push({ meta, bytes: tail.subarray(offset, offset + size) });
    offset += size;
  }
  return { header, files };
}

describe("remote AI compute config and bridge (issue #189)", () => {
  let tempDir: string;
  const openServers: Array<{ close: () => Promise<void> }> = [];
  const children: ChildProcess[] = [];

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), "snapotter-remote-ai-"));
    mkdirSync(join(tempDir, "ai"), { recursive: true });
    vi.stubEnv("DATA_DIR", tempDir);
    vi.stubEnv("AI_REMOTE_URL", "");
    vi.stubEnv("AI_REMOTE_TOKEN", "");
    vi.stubEnv("AI_REMOTE_CONNECT_TIMEOUT_MS", "15000");
    vi.stubEnv("AI_REMOTE_FALLBACK", "local");
  });

  afterEach(async () => {
    for (const child of children.splice(0)) {
      if (!child.killed) child.kill("SIGTERM");
    }
    for (const srv of openServers.splice(0)) {
      await srv.close();
    }
    const ai = await import("../../../packages/ai/src/bridge.js");
    ai.shutdownDispatcher();
    await ai.shutdownDocsDispatcher();
    if ("resetRemoteAiStateForTests" in ai && typeof ai.resetRemoteAiStateForTests === "function") {
      ai.resetRemoteAiStateForTests();
    }
    vi.unstubAllEnvs();
    rmSync(tempDir, { recursive: true, force: true });
  });

  function setLocalBundles(bundleIds: string[]): void {
    const bundles: Record<string, { version: string; installedAt: string; models: string[] }> = {};
    for (const id of bundleIds) {
      bundles[id] = { version: "2.0.0-local", installedAt: "2026-01-01T00:00:00Z", models: [] };
    }
    writeFileSync(join(tempDir, "ai", "installed.json"), JSON.stringify({ bundles }), "utf-8");
  }

  async function listenHttp(handler: RequestListener): Promise<{ server: Server; url: string }> {
    const server = createServer(handler);
    await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
    openServers.push({
      close: () =>
        new Promise<void>((resolveClose) => {
          server.close(() => resolveClose());
        }),
    });
    const addr = server.address();
    const port = typeof addr === "object" && addr ? addr.port : 0;
    return { server, url: `http://127.0.0.1:${port}` };
  }

  async function listenBlackhole(): Promise<{ url: string; getConnectionCount: () => number }> {
    const sockets = new Set<Socket>();
    let connectionCount = 0;
    const server = createNetServer((socket) => {
      connectionCount++;
      sockets.add(socket);
      socket.on("close", () => sockets.delete(socket));
      // Never write bytes back so HTTP headers/response time out like a waking host.
    });
    await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
    openServers.push({
      close: () =>
        new Promise<void>((resolveClose) => {
          for (const s of sockets) s.destroy();
          server.close(() => resolveClose());
        }),
    });
    const addr = server.address();
    const port = typeof addr === "object" && addr ? addr.port : 0;
    return { url: `http://127.0.0.1:${port}`, getConnectionCount: () => connectionCount };
  }

  describe("env validation", () => {
    it("defaults remote AI offloading to off with 15s wake timeout and local fallback", () => {
      const parsed = loadEnv({});
      expect(parsed.AI_REMOTE_URL).toBe("");
      expect(parsed.AI_REMOTE_TOKEN).toBe("");
      expect(parsed.AI_REMOTE_CONNECT_TIMEOUT_MS).toBe(15_000);
      expect(parsed.AI_REMOTE_FALLBACK).toBe("local");
    });

    it("requires AI_REMOTE_TOKEN when AI_REMOTE_URL points to a non-loopback host", () => {
      expect(() =>
        loadEnv({
          AI_REMOTE_URL: "http://gpu-workstation.lan:13590",
          AI_REMOTE_TOKEN: "",
        }),
      ).toThrow(/AI_REMOTE_TOKEN/);

      const withToken = loadEnv({
        AI_REMOTE_URL: "http://gpu-workstation.lan:13590/",
        AI_REMOTE_TOKEN: LAN_TOKEN,
      });
      expect(withToken.AI_REMOTE_URL).toBe("http://gpu-workstation.lan:13590");
      expect(withToken.AI_REMOTE_TOKEN).toBe(LAN_TOKEN);
    });

    it("allows loopback AI_REMOTE_URL without token and rejects malformed URLs", () => {
      expect(loadEnv({ AI_REMOTE_URL: "http://127.0.0.1:13590/" }).AI_REMOTE_URL).toBe(
        "http://127.0.0.1:13590",
      );
      expect(() => loadEnv({ AI_REMOTE_URL: "ftp://gpu.lan:13590", AI_REMOTE_TOKEN: "t" })).toThrow(
        /AI_REMOTE_URL/,
      );
      expect(() =>
        loadEnv({ AI_REMOTE_URL: "http://user:pw@gpu.lan:13590", AI_REMOTE_TOKEN: "t" }),
      ).toThrow(/AI_REMOTE_URL/);
    });
  });

  it("marshals input blobs to remote /v1/run, writes returned binary output, and rewrites output_path", async () => {
    // Local host has NO bundles installed and tiny memory; remote GPU worker handles it.
    setLocalBundles([]);
    const inputPath = join(tempDir, "input_upscale.png");
    const expectedOutPath = join(tempDir, "output_upscale.png");
    const expectedJpgPath = join(tempDir, "output_upscale.jpg");
    const inputBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);
    const remoteOutputBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 9, 8, 7, 6]);
    writeFileSync(inputPath, inputBytes);

    let receivedAuth = "";
    let receivedInputBytes: Buffer | null = null;

    const { url } = await listenHttp((req, res) => {
      receivedAuth = String(req.headers.authorization ?? "");
      if (req.url === "/v1/capabilities") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            protocolVersion: 1,
            profile: "ai",
            bundles: { "upscale-enhance": { version: "2.0.0" } },
            installedBundles: ["upscale-enhance"],
            gpu: true,
            gpuFrameworks: { torch: true, onnx: true, ctranslate2: false },
          }),
        );
        return;
      }
      if (req.url === "/v1/run" && req.method === "POST") {
        const chunks: Buffer[] = [];
        req.on("data", (c: Buffer) => chunks.push(c));
        req.on("end", () => {
          const { files } = unpackBinaryFrame(Buffer.concat(chunks));
          receivedInputBytes = files[0]?.bytes ?? null;
          const remoteStdout = JSON.stringify({
            success: true,
            width: 64,
            height: 64,
            method: "realesrgan",
            format: "jpeg",
            output_path: "/tmp/remote-stage/out/output_upscale.jpg",
          });
          const respFrame = packBinaryFrame(
            {
              stdout: remoteStdout,
              stderr: JSON.stringify({ progress: 75, stage: "Remote GPU upscale" }),
              exitCode: 0,
              outputs: [
                {
                  slot: "out_0",
                  filename: "output_upscale.jpg",
                  size: remoteOutputBytes.byteLength,
                },
              ],
            },
            [remoteOutputBytes],
          );
          res.writeHead(200, { "Content-Type": "application/x-snapotter-ai-v1" });
          res.end(respFrame);
        });
        return;
      }
      res.writeHead(404).end();
    });

    vi.stubEnv("AI_REMOTE_URL", url);
    vi.stubEnv("AI_REMOTE_TOKEN", "unit-test-token");

    const { runPythonWithProgress, parseStdoutJson } = await import(
      "../../../packages/ai/src/bridge.js"
    );
    const progressEvents: Array<[number, string]> = [];
    const { stdout } = await runPythonWithProgress(
      "upscale.py",
      [inputPath, expectedOutPath, JSON.stringify({ scale: 2, format: "jpeg" })],
      {
        onProgress: (pct, stage) => progressEvents.push([pct, stage]),
        // Even if local host has only 256 MB free, remote execution must NOT be blocked by local CPU floor!
        memoryOptions: { gpuAvailable: false, availableMemoryBytes: 256 * 1024 * 1024 },
      },
    );

    expect(receivedAuth).toBe("Bearer unit-test-token");
    expect(receivedInputBytes).toEqual(inputBytes);
    expect(progressEvents).toEqual([[75, "Remote GPU upscale"]]);

    const parsed = parseStdoutJson(stdout);
    expect(parsed.output_path).toBe(expectedJpgPath);
    expect(readFileSync(expectedJpgPath)).toEqual(remoteOutputBytes);
  });

  it("falls back to local execution when remote times out and AI_REMOTE_FALLBACK=local with local bundle installed", async () => {
    const { url, getConnectionCount } = await listenBlackhole();
    setLocalBundles(["face-detection"]);

    vi.stubEnv("AI_REMOTE_URL", url);
    vi.stubEnv("AI_REMOTE_TOKEN", "tok");
    vi.stubEnv("AI_REMOTE_CONNECT_TIMEOUT_MS", "250");
    vi.stubEnv("AI_REMOTE_FALLBACK", "local");

    const bridge = await import("../../../packages/ai/src/bridge.js");
    // Spy on PythonDispatcher.prototype to verify local fallback runs when remote times out.
    const localResult = {
      stdout: JSON.stringify({
        success: true,
        faceDetected: false,
        landmarks: null,
        imageWidth: 10,
        imageHeight: 10,
      }),
      stderr: "",
    };
    const perReqSpy = vi
      .spyOn(
        bridge.PythonDispatcher.prototype as unknown as {
          runPerRequest: () => Promise<{ stdout: string; stderr: string }>;
        },
        "runPerRequest",
      )
      .mockResolvedValueOnce(localResult);
    const dispSpy = vi
      .spyOn(
        bridge.PythonDispatcher.prototype as unknown as {
          dispatcherRun: () => Promise<{ stdout: string; stderr: string }> | null;
        },
        "dispatcherRun",
      )
      .mockReturnValueOnce(null);

    const inputPath = join(tempDir, "face.png");
    writeFileSync(inputPath, Buffer.from("fake-png"));

    const res = await bridge.runPythonWithProgress(
      "face_landmarks.py",
      [inputPath, "unused", "{}"],
      {
        memoryOptions: { gpuAvailable: false, availableMemoryBytes: 2 * 1024 ** 3 },
      },
    );
    expect(JSON.parse(res.stdout).success).toBe(true);
    expect(getConnectionCount()).toBeGreaterThanOrEqual(1);
    expect(perReqSpy).toHaveBeenCalledTimes(1);

    perReqSpy.mockRestore();
    dispSpy.mockRestore();
  });

  it("stages secondary input files for inpaint and gif_remove_bg and keeps docs scripts local", async () => {
    setLocalBundles([]);
    const inPath = join(tempDir, "anim.gif");
    const bgPath = join(tempDir, "bg.png");
    const outPath = join(tempDir, "anim_out.webp");
    writeFileSync(inPath, Buffer.from("GIF89a-anim"));
    writeFileSync(bgPath, Buffer.from("PNG-background"));

    const capturedFrames: Array<{
      header: Record<string, unknown>;
      files: Array<{ meta: Record<string, unknown>; bytes: Buffer }>;
    }> = [];

    const { url } = await listenHttp((req, res) => {
      if (req.url === "/v1/capabilities") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            protocolVersion: 1,
            profile: "ai",
            bundles: {
              "background-removal": { version: "2.4.0" },
              "object-eraser-colorize": { version: "2.4.0" },
            },
            installedBundles: ["background-removal", "object-eraser-colorize"],
            gpu: true,
          }),
        );
        return;
      }
      if (req.url === "/v1/run" && req.method === "POST") {
        const chunks: Buffer[] = [];
        req.on("data", (c: Buffer) => chunks.push(c));
        req.on("end", () => {
          const parsedFrame = unpackBinaryFrame(Buffer.concat(chunks));
          capturedFrames.push(parsedFrame);
          const outBytes = Buffer.from("WEBP-OUT");
          res.writeHead(200, { "Content-Type": "application/x-snapotter-ai-v1" });
          res.end(
            packBinaryFrame(
              {
                stdout: JSON.stringify({ success: true }),
                stderr: "",
                exitCode: 0,
                outputs: [{ slot: "out_0", filename: "anim_out.webp", size: outBytes.byteLength }],
              },
              [outBytes],
            ),
          );
        });
        return;
      }
      res.writeHead(404).end();
    });

    vi.stubEnv("AI_REMOTE_URL", url);
    vi.stubEnv("AI_REMOTE_TOKEN", "multi-input-token");

    const bridge = await import("../../../packages/ai/src/bridge.js");
    bridge.resetRemoteAiStateForTests();

    await bridge.runPythonWithProgress("gif_remove_bg.py", [
      inPath,
      outPath,
      JSON.stringify({
        backgroundType: "image",
        bgImagePath: bgPath,
        cancelFile: "/tmp/local-cancel-sentinel",
      }),
    ]);

    expect(capturedFrames).toHaveLength(1);
    expect(capturedFrames[0].files.map((f) => f.bytes.toString())).toEqual([
      "GIF89a-anim",
      "PNG-background",
    ]);
    const argsHeader = capturedFrames[0].header.args as Array<Record<string, unknown>>;
    expect(argsHeader[2]).toEqual({
      kind: "json_with_inputs",
      object: { backgroundType: "image" },
      inputFields: { bgImagePath: "in_bg" },
    });
    expect(readFileSync(outPath).toString()).toBe("WEBP-OUT");

    // Docs profile must never send doc_* scripts to AI_REMOTE_URL.
    const docsDispatcher = bridge.getDocsDispatcher();
    const docsPerReqSpy = vi
      .spyOn(
        docsDispatcher as unknown as {
          runPerRequest: () => Promise<{ stdout: string; stderr: string }>;
        },
        "runPerRequest",
      )
      .mockResolvedValueOnce({ stdout: JSON.stringify({ ok: true }), stderr: "" });
    const docsDispSpy = vi
      .spyOn(
        docsDispatcher as unknown as {
          dispatcherRun: () => Promise<{ stdout: string; stderr: string }> | null;
        },
        "dispatcherRun",
      )
      .mockReturnValueOnce(null);

    const docStdout = await bridge.runDocsScript("doc_health", {});
    expect(JSON.parse(docStdout)).toEqual({ ok: true });
    expect(capturedFrames).toHaveLength(1);

    docsPerReqSpy.mockRestore();
    docsDispSpy.mockRestore();
  });

  it("fails cleanly with 503 SafeError when remote is unreachable and AI_REMOTE_FALLBACK=none or local bundle is absent", async () => {
    const { url } = await listenBlackhole();
    const inputPath = join(tempDir, "in.png");
    const outputPath = join(tempDir, "out.png");
    writeFileSync(inputPath, Buffer.from("fake"));

    // Case 1: AI_REMOTE_FALLBACK=local, but bundle is NOT installed locally.
    setLocalBundles([]);
    vi.stubEnv("AI_REMOTE_URL", url);
    vi.stubEnv("AI_REMOTE_TOKEN", "tok");
    vi.stubEnv("AI_REMOTE_CONNECT_TIMEOUT_MS", "200");
    vi.stubEnv("AI_REMOTE_FALLBACK", "local");

    const bridge = await import("../../../packages/ai/src/bridge.js");
    await expect(
      bridge.runPythonWithProgress("remove_bg.py", [inputPath, outputPath, "{}"]),
    ).rejects.toMatchObject({
      code: "ai-remote-unreachable",
      statusCode: 503,
      message: expect.stringMatching(/background-removal.*not installed locally/i),
    });

    // Case 2: Bundle IS installed locally, but AI_REMOTE_FALLBACK=none forbids CPU fallback.
    setLocalBundles(["background-removal"]);
    vi.stubEnv("AI_REMOTE_FALLBACK", "none");
    bridge.resetRemoteAiStateForTests();

    await expect(
      bridge.runPythonWithProgress("remove_bg.py", [inputPath, outputPath, "{}"]),
    ).rejects.toMatchObject({
      code: "ai-remote-unreachable",
      statusCode: 503,
      message: expect.stringMatching(/AI_REMOTE_FALLBACK=none/i),
    });
  });

  it("bounds and flattens worker-supplied bundle version labels", async () => {
    const { url } = await listenHttp((req, res) => {
      if (req.url === "/v1/capabilities") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            protocolVersion: 1,
            profile: "ai",
            bundles: {
              "upscale-enhance": { version: `2.4.0\u202e\n${"x".repeat(500)}` },
              "background-removal": { version: "\u202e\u200b\n" },
            },
            installedBundles: ["upscale-enhance", "background-removal"],
            gpu: false,
          }),
        );
        return;
      }
      res.writeHead(404).end();
    });

    vi.stubEnv("AI_REMOTE_URL", url);
    vi.stubEnv("AI_REMOTE_TOKEN", "cap-token");
    vi.resetModules();

    const bridge = await import("../../../packages/ai/src/bridge.js");
    const caps = await bridge.refreshRemoteAiCapabilities({ force: true });

    const version = caps?.bundles["upscale-enhance"]?.version;
    expect(version).toBeDefined();
    expect(version?.length).toBeLessThanOrEqual(64);
    expect(version).not.toMatch(/[\p{Cc}\p{Cf}]/u);
    expect(version?.startsWith("2.4.0 ")).toBe(true);
    expect(caps?.bundles["background-removal"]).toEqual({});
    expect(caps?.installedBundles.has("background-removal")).toBe(true);
  });

  it("unlocks isToolInstalled and getFeatureStates from remote capabilities when local bundles are absent", async () => {
    setLocalBundles([]);
    const { url } = await listenHttp((req, res) => {
      if (req.url === "/v1/capabilities") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            protocolVersion: 1,
            profile: "ai",
            bundles: {
              "background-removal": { version: "2.4.0" },
              transcription: { version: "2.4.0" },
            },
            installedBundles: ["background-removal", "transcription"],
            gpu: true,
            gpuFrameworks: { torch: false, onnx: true, ctranslate2: true },
          }),
        );
        return;
      }
      res.writeHead(404).end();
    });

    vi.stubEnv("AI_REMOTE_URL", url);
    vi.stubEnv("AI_REMOTE_TOKEN", "cap-token");
    vi.resetModules();

    const bridge = await import("../../../packages/ai/src/bridge.js");
    const featureStatus = await import("../../../apps/api/src/lib/feature-status.js");
    featureStatus.invalidateCache();

    // Before probing, local host has nothing installed.
    expect(featureStatus.isLocalFeatureInstalled("background-removal")).toBe(false);

    const caps = await bridge.refreshRemoteAiCapabilities({ force: true });
    expect(caps?.reachable).toBe(true);
    expect(bridge.isGpuAvailable("onnx")).toBe(true);
    expect(bridge.isGpuAvailable("torch")).toBe(false);

    // Remote bundles unlock AI tools without requiring local 5 GB installs!
    expect(featureStatus.isToolInstalled("remove-background")).toBe(true);
    expect(featureStatus.isToolInstalled("transcribe-audio")).toBe(true);
    expect(featureStatus.isToolInstalled("upscale")).toBe(false);
    // Local install ledger stays false so an admin can still install a local CPU fallback if desired.
    expect(featureStatus.isLocalFeatureInstalled("background-removal")).toBe(false);
    expect(featureStatus.isFeatureInstalled("background-removal")).toBe(true);
    expect(featureStatus.isFeatureInstalled("background-removal", { includeRemote: false })).toBe(
      false,
    );

    const states = featureStatus.getFeatureStates();
    const bgState = states.find((b) => b.id === "background-removal");
    const upscaleState = states.find((b) => b.id === "upscale-enhance");
    expect(bgState?.status).toBe("installed");
    expect(bgState?.installedVersion).toBe("2.4.0");
    expect(upscaleState?.status).toBe("not_installed");
  });

  it.skipIf(!hasPython)(
    "executes end-to-end against a live Python remote_server.py subprocess",
    async () => {
      const remoteDataDir = mkdtempSync(join(tmpdir(), "snapotter-py-remote-"));
      try {
        mkdirSync(join(remoteDataDir, "ai"), { recursive: true });
        writeFileSync(
          join(remoteDataDir, "ai", "installed.json"),
          JSON.stringify({
            bundles: {
              "upscale-enhance": {
                version: "2.4.0",
                installedAt: "2026-01-01T00:00:00Z",
                models: [],
              },
            },
          }),
          "utf-8",
        );

        // Launch remote_server.py on an ephemeral localhost port and read its ready JSON line.
        // Uses real Pillow when present in pythonBin, or falls back to a minimal byte-transform
        // inside dispatcher._run_script_main on bare Python environments without Pillow.
        const pythonDir = resolve(process.cwd(), "packages/ai/python");
        const bootCode = [
          "import json, os, sys",
          `sys.path.insert(0, ${JSON.stringify(pythonDir)})`,
          "import dispatcher, remote_server",
          "try:",
          "    import PIL  # noqa: F401",
          "except ImportError:",
          "    orig_run = dispatcher._run_script_main",
          "    def _fallback_run(script_name, args):",
          "        if script_name == 'upscale':",
          "            in_p, out_p, opts_s = args[0], args[1], args[2]",
          "            with open(in_p, 'rb') as rf: data = rf.read()",
          "            with open(out_p, 'wb') as wf: wf.write(data)",
          "            return json.dumps({'success': True, 'width': 16, 'height': 16, 'method': 'lanczos', 'format': 'png', 'output_path': out_p}), 0",
          "        return orig_run(script_name, args)",
          "    dispatcher._run_script_main = _fallback_run",
          "raise SystemExit(remote_server.main(['--host', '127.0.0.1', '--port', '0']))",
        ].join("\n");
        const child = spawn(pythonBin as string, ["-c", bootCode], {
          env: {
            ...process.env,
            DATA_DIR: remoteDataDir,
            AI_REMOTE_TOKEN: LIVE_TOKEN,
            PYTHONUNBUFFERED: "1",
          },
          stdio: ["ignore", "pipe", "pipe"],
        });
        children.push(child);

        const port = await new Promise<number>((resolvePort, rejectPort) => {
          let stderr = "";
          const timer = setTimeout(
            () => rejectPort(new Error(`remote_server start timed out: ${stderr}`)),
            10_000,
          );
          child.stderr.on("data", (chunk: Buffer) => {
            stderr += chunk.toString("utf-8");
            for (const line of stderr.split("\n")) {
              const trimmed = line.trim();
              if (!trimmed.startsWith("{")) continue;
              try {
                const parsed = JSON.parse(trimmed) as { ready?: boolean; port?: number };
                if (parsed.ready && typeof parsed.port === "number") {
                  clearTimeout(timer);
                  resolvePort(parsed.port);
                  return;
                }
              } catch {
                // wait for complete line
              }
            }
          });
          child.once("exit", (code) => {
            clearTimeout(timer);
            rejectPort(new Error(`remote_server exited early (${code}): ${stderr}`));
          });
        });

        vi.stubEnv("AI_REMOTE_URL", `http://127.0.0.1:${port}`);
        vi.stubEnv("AI_REMOTE_TOKEN", LIVE_TOKEN);

        const sharp = (await import("sharp")).default;
        const pngInput = await sharp({
          create: {
            width: 8,
            height: 8,
            channels: 3,
            background: { r: 220, g: 80, b: 40 },
          },
        })
          .png()
          .toBuffer();

        const localIn = join(tempDir, "live_in.png");
        const localOut = join(tempDir, "live_out.png");
        writeFileSync(localIn, pngInput);

        const bridge = await import("../../../packages/ai/src/bridge.js");
        bridge.resetRemoteAiStateForTests();
        const caps = await bridge.refreshRemoteAiCapabilities({ force: true });
        expect(caps?.installedBundles.has("upscale-enhance")).toBe(true);

        // Run upscale.py with model="lanczos" (pure Pillow, needs no 64 MB weight file!)
        const { stdout } = await bridge.runPythonWithProgress(
          "upscale.py",
          [localIn, localOut, JSON.stringify({ scale: 2, model: "lanczos", format: "png" })],
          { timeout: 15_000 },
        );
        const parsed = bridge.parseStdoutJson(stdout);
        expect(parsed.success).toBe(true);
        expect(parsed.width).toBe(16);
        expect(parsed.height).toBe(16);
        const outMeta = await sharp(readFileSync(localOut)).metadata();
        expect(outMeta.format).toBe("png");
        expect([8, 16]).toContain(outMeta.width);
      } finally {
        rmSync(remoteDataDir, { recursive: true, force: true });
      }
    },
  );
});
