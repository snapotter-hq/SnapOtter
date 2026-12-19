import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer, type RequestListener } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { APP_VERSION, en } from "@snapotter/shared";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getRemoteAiCapabilities,
  getRemoteOcrRuntime,
  refreshRemoteAiCapabilities,
  resetRemoteAiStateForTests,
} from "../../../packages/ai/src/bridge.js";
import {
  runOcrRuntime,
  shutdownOcrDispatcher,
} from "../../../packages/ai/src/ocr-runtime-dispatcher.js";
import { hasPython, pythonBin } from "../../helpers/python-gate.js";

// Generated per run so no secret-looking literal lives in the source.
const WORKER_TOKEN = `ocr-${randomUUID()}`;
const TARGET = "linux-amd64-cpu-py312";
const RUNTIME_SUMMARY = {
  generation: "gen-remote",
  artifactVersion: "1.2.3",
  target: TARGET,
  providers: ["CUDAExecutionProvider"],
  models: { "pp-ocrv5-server-det": "a".repeat(64) },
};

function packFrame(header: Record<string, unknown>, blobs: Buffer[] = []): Buffer {
  const headerBytes = Buffer.from(JSON.stringify(header), "utf-8");
  const prefix = Buffer.alloc(4);
  prefix.writeUInt32BE(headerBytes.byteLength, 0);
  return Buffer.concat([prefix, headerBytes, ...blobs]);
}

interface ReceivedOcrRequest {
  header: Record<string, unknown>;
  blobs: Buffer[];
  authorization: string;
}

function unpackRequest(raw: Buffer, authorization: string): ReceivedOcrRequest {
  const headerLength = raw.readUInt32BE(0);
  const header = JSON.parse(raw.subarray(4, 4 + headerLength).toString("utf-8")) as Record<
    string,
    unknown
  >;
  const blobs: Buffer[] = [];
  let offset = 4 + headerLength;
  for (const file of header.files as Array<{ size: number }>) {
    blobs.push(raw.subarray(offset, offset + file.size));
    offset += file.size;
  }
  return { header, blobs, authorization };
}

function ocrRuntimeBlock(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    available: true,
    protocolVersion: 1,
    generation: RUNTIME_SUMMARY.generation,
    artifactVersion: RUNTIME_SUMMARY.artifactVersion,
    target: TARGET,
    qualities: ["balanced", "best"],
    providers: RUNTIME_SUMMARY.providers,
    models: [
      "pp-ocrv5-server-det",
      "pp-ocrv5-server-rec",
      "arabic-pp-ocrv5-mobile-rec",
      "arabic-pp-ocrv5-dictionary",
    ],
    searchablePdf: true,
    snapotterVersion: APP_VERSION,
    ...overrides,
  };
}

type OcrResponder = (request: ReceivedOcrRequest) => {
  status?: number;
  json?: Record<string, unknown>;
  frame?: Buffer;
};

describe("Accurate OCR on the remote AI worker (issue #6351)", () => {
  let tempDir: string;
  let aiDataDir: string;
  const closers: Array<() => Promise<void>> = [];
  const children: ChildProcess[] = [];

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), "snapotter-remote-ocr-"));
    aiDataDir = join(tempDir, "ai");
    mkdirSync(aiDataDir, { recursive: true });
    vi.stubEnv("DATA_DIR", tempDir);
    vi.stubEnv("AI_REMOTE_URL", "");
    vi.stubEnv("AI_REMOTE_TOKEN", WORKER_TOKEN);
    vi.stubEnv("AI_REMOTE_CONNECT_TIMEOUT_MS", "2000");
    vi.stubEnv("AI_REMOTE_FALLBACK", "local");
    resetRemoteAiStateForTests();
  });

  afterEach(async () => {
    for (const child of children.splice(0)) child.kill("SIGKILL");
    for (const close of closers.splice(0)) await close();
    await shutdownOcrDispatcher();
    resetRemoteAiStateForTests();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    rmSync(tempDir, { recursive: true, force: true });
  });

  /** What packages/ai logged as a warning; its logger defaults to the console. */
  function captureWarnings(): () => string[] {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    return () => warn.mock.calls.map(([message]) => String(message));
  }

  async function listen(handler: RequestListener): Promise<string> {
    const server = createServer(handler);
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    closers.push(
      () =>
        new Promise<void>((done) => {
          server.closeAllConnections();
          server.close(() => done());
        }),
    );
    const address = server.address();
    return `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`;
  }

  /** A worker that speaks the /v1/capabilities and /v1/ocr contract. */
  async function fakeWorker(
    ocrRuntime: Record<string, unknown>,
    respond: OcrResponder = () => ({ status: 404 }),
  ): Promise<{ url: string; requests: ReceivedOcrRequest[] }> {
    const requests: ReceivedOcrRequest[] = [];
    const url = await listen((req, res) => {
      if (req.url === "/v1/capabilities") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            protocolVersion: 1,
            profile: "ai",
            bundles: {},
            installedBundles: [],
            gpu: true,
            gpuFrameworks: { torch: false, onnx: true, ctranslate2: false },
            ocrRuntime,
          }),
        );
        return;
      }
      if (req.url !== "/v1/ocr" || req.method !== "POST") {
        res.writeHead(404).end();
        return;
      }
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk));
      req.on("end", () => {
        const request = unpackRequest(
          Buffer.concat(chunks),
          String(req.headers.authorization ?? ""),
        );
        requests.push(request);
        const { status = 200, json, frame } = respond(request);
        if (frame) {
          res.writeHead(status, { "Content-Type": "application/x-snapotter-ai-v1" });
          res.end(frame);
          return;
        }
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify(json ?? {}));
      });
    });
    vi.stubEnv("AI_REMOTE_URL", url);
    return { url, requests };
  }

  async function writePng(name: string): Promise<{ path: string; bytes: Buffer }> {
    const bytes = await sharp({
      create: { width: 8, height: 8, channels: 3, background: { r: 250, g: 250, b: 250 } },
    })
      .png()
      .toBuffer();
    const path = join(tempDir, name);
    writeFileSync(path, bytes);
    return { path, bytes };
  }

  function okFrame(
    result: unknown,
    pdfPages: Array<{ page: number; bytes: Buffer }> = [],
    runtime: Record<string, unknown> = RUNTIME_SUMMARY,
  ): Buffer {
    const resultBytes = Buffer.from(JSON.stringify(result), "utf-8");
    return packFrame(
      {
        ok: true,
        runtime,
        resultSize: resultBytes.byteLength,
        pdfPages: pdfPages.map(({ page, bytes }) => ({ page, size: bytes.byteLength })),
      },
      [resultBytes, ...pdfPages.map(({ bytes }) => bytes)],
    );
  }

  function expectBoundedLabel(value: string | undefined, prefix: string): void {
    expect(value).toBeDefined();
    expect(value?.length).toBeLessThanOrEqual(64);
    expect(value).not.toMatch(/[\p{Cc}\p{Cf}]/u);
    expect(value?.startsWith(`${prefix} `)).toBe(true);
  }

  describe("capabilities", () => {
    it("reads the worker's runtime, with the optional languages its models cover", async () => {
      await fakeWorker(ocrRuntimeBlock());

      const caps = await refreshRemoteAiCapabilities({ force: true });

      expect(caps?.ocrRuntime).toEqual({
        generation: "gen-remote",
        artifactVersion: "1.2.3",
        target: TARGET,
        qualities: ["balanced", "best"],
        providers: ["CUDAExecutionProvider"],
        installedLanguages: ["ar"],
        searchablePdf: true,
      });
      expect(getRemoteOcrRuntime()).toEqual(caps?.ocrRuntime);
      expect(caps?.ocrRuntimeUnavailable).toBeUndefined();
    });

    it.each([
      ["has no runtime", { available: false, reason: "not-installed" }, "not-installed"],
      [
        "was built for another SnapOtter version",
        ocrRuntimeBlock({ snapotterVersion: "0.0.1-other" }),
        "remote-ocr-version-mismatch",
      ],
      [
        "speaks another runtime protocol",
        ocrRuntimeBlock({ protocolVersion: 2 }),
        "remote-ocr-version-mismatch",
      ],
      ["offers no known quality", ocrRuntimeBlock({ qualities: ["turbo"] }), "invalid-runtime"],
      ["sends a malformed block", ocrRuntimeBlock({ models: "all" }), "invalid-runtime"],
      [
        "sends a blank runtime version",
        ocrRuntimeBlock({ artifactVersion: " \u202e\n" }),
        "invalid-runtime",
      ],
      [
        "sends a blank generation",
        ocrRuntimeBlock({ generation: "\u202e\u200b\n" }),
        "invalid-runtime",
      ],
      ["sends a blank target", ocrRuntimeBlock({ target: " \u202e\n" }), "invalid-runtime"],
      [
        "sends an unsupported target",
        ocrRuntimeBlock({ target: "linux-amd64-cpu-py312 junk" }),
        "invalid-runtime",
      ],
      [
        "sends a blank provider name",
        ocrRuntimeBlock({ providers: ["CUDAExecutionProvider", "\u202e\n"] }),
        "invalid-runtime",
      ],
      ["sends no providers", ocrRuntimeBlock({ providers: [] }), "invalid-runtime"],
      [
        "sends too many providers",
        ocrRuntimeBlock({
          providers: Array.from({ length: 33 }, (_, index) => `Provider${index}`),
        }),
        "invalid-runtime",
      ],
      [
        "sends duplicate providers",
        ocrRuntimeBlock({ providers: ["CPUExecutionProvider", "CPUExecutionProvider"] }),
        "invalid-runtime",
      ],
      [
        "sends providers that collapse to the same label",
        ocrRuntimeBlock({ providers: ["CPU Execution", "CPU\u202e\nExecution"] }),
        "invalid-runtime",
      ],
    ])("reports why the worker's runtime is unusable when it %s", async (_name, block, reason) => {
      await fakeWorker(block);

      const caps = await refreshRemoteAiCapabilities({ force: true });

      expect(caps?.reachable).toBe(true);
      expect(caps?.ocrRuntime).toBeUndefined();
      expect(caps?.ocrRuntimeUnavailable).toEqual({ usable: false, reason });
      expect(getRemoteOcrRuntime()).toBeUndefined();
    });

    it.each(["not-installed", "invalid-runtime", "unsupported-host", "probe-failed"])(
      "keeps the worker's own reason %s",
      async (reason) => {
        await fakeWorker({ available: false, reason });

        const caps = await refreshRemoteAiCapabilities({ force: true });

        expect(caps?.ocrRuntimeUnavailable).toEqual({ usable: false, reason });
      },
    );

    it("warns once about a mismatch, and again when a fixed worker drifts back", async () => {
      const warnings = captureWarnings();
      const mismatches = () => warnings().filter((line) => line.includes("will not be used"));
      const block = ocrRuntimeBlock({ snapotterVersion: "0.0.1-other" });
      await fakeWorker(block);

      await refreshRemoteAiCapabilities({ force: true });
      await refreshRemoteAiCapabilities({ force: true });
      expect(mismatches()).toHaveLength(1);
      expect(mismatches()[0]).toContain("built for SnapOtter 0.0.1-other (protocol 1)");

      block.snapotterVersion = APP_VERSION;
      await refreshRemoteAiCapabilities({ force: true });
      expect(getRemoteOcrRuntime()).toBeDefined();

      block.snapotterVersion = "0.0.1-other";
      await refreshRemoteAiCapabilities({ force: true });
      expect(mismatches()).toHaveLength(2);
    });

    it("bounds worker-supplied runtime version labels before they reach the card", async () => {
      await fakeWorker(
        ocrRuntimeBlock({
          artifactVersion: `1.2.3\u202e\n${"v".repeat(500)}`,
        }),
      );

      const caps = await refreshRemoteAiCapabilities({ force: true });

      const version = caps?.ocrRuntime?.artifactVersion;
      expect(version).toBeDefined();
      expect(version?.length).toBeLessThanOrEqual(64);
      expect(version).not.toMatch(/[\p{Cc}\p{Cf}]/u);
      expect(version?.startsWith("1.2.3 ")).toBe(true);
    });

    it("accepts either supported OCR runtime target", async () => {
      await fakeWorker(ocrRuntimeBlock({ target: "linux-arm64-cpu-py312" }));

      const caps = await refreshRemoteAiCapabilities({ force: true });

      expect(caps?.ocrRuntime?.target).toBe("linux-arm64-cpu-py312");
      expect(caps?.ocrRuntimeUnavailable).toBeUndefined();
    });

    it("bounds and flattens worker-supplied runtime identifiers and providers", async () => {
      await fakeWorker(
        ocrRuntimeBlock({
          generation: `gen\u202e\n${"g".repeat(500)}`,
          providers: [`CUDAExecutionProvider\u202e\n${"p".repeat(500)}`],
        }),
      );

      const caps = await refreshRemoteAiCapabilities({ force: true });

      expectBoundedLabel(caps?.ocrRuntime?.generation, "gen");
      expect(caps?.ocrRuntime?.target).toBe(TARGET);
      expect(caps?.ocrRuntime?.providers).toHaveLength(1);
      expectBoundedLabel(caps?.ocrRuntime?.providers[0], "CUDAExecutionProvider");
    });

    it("keeps a worker's odd version fields out of the log", async () => {
      const warnings = captureWarnings();
      await fakeWorker(
        ocrRuntimeBlock({
          snapotterVersion: { nested: "x".repeat(5_000) },
          protocolVersion: "9".repeat(5_000),
        }),
      );

      await refreshRemoteAiCapabilities({ force: true });

      const [mismatch] = warnings().filter((line) => line.includes("will not be used"));
      expect(mismatch).toContain(`built for SnapOtter unknown (protocol ${"9".repeat(40)})`);
      expect(mismatch.length).toBeLessThan(500);
    });

    it("forgets the runtime once the worker stops answering", async () => {
      await fakeWorker(ocrRuntimeBlock());
      await refreshRemoteAiCapabilities({ force: true });
      expect(getRemoteOcrRuntime()).toBeDefined();

      for (const close of closers.splice(0)) await close();
      await refreshRemoteAiCapabilities({ force: true });

      expect(getRemoteOcrRuntime()).toBeUndefined();
    });
  });

  describe("runOcrRuntime", () => {
    it("sends the image to the worker and returns its result and runtime", async () => {
      const { requests } = await fakeWorker(ocrRuntimeBlock(), () => ({
        frame: okFrame({ text: "remote text", engine: "paddleocr" }),
      }));
      const input = await writePng("scan.png");

      const run = await runOcrRuntime(
        "ocr",
        [input.path, JSON.stringify({ quality: "best", language: "en", enhance: true })],
        { aiDataDir, timeoutMs: 30_000 },
      );

      expect(run.result).toEqual({ text: "remote text", engine: "paddleocr" });
      expect(run.runtime).toEqual(RUNTIME_SUMMARY);
      expect(requests).toHaveLength(1);
      expect(requests[0].authorization).toBe(`Bearer ${WORKER_TOKEN}`);
      expect(requests[0].header).toEqual({
        script: "ocr",
        settings: { quality: "best", language: "en", enhance: true },
        input: "in_0",
        timeoutMs: 30_000,
        files: [{ slot: "in_0", filename: "input_0.png", size: input.bytes.byteLength }],
      });
      expect(requests[0].blobs).toEqual([input.bytes]);
      // Nothing about this host's filesystem leaves it.
      expect(JSON.stringify(requests[0].header)).not.toContain(tempDir);
    });

    it("sends PDF pages by slot and writes the returned text layers locally", async () => {
      const layers = [
        { page: 2, bytes: Buffer.from("%PDF-1.7 layer two") },
        { page: 5, bytes: Buffer.from("%PDF-1.7 layer five, longer") },
      ];
      const { requests } = await fakeWorker(ocrRuntimeBlock(), () => ({
        frame: okFrame(
          { text: "two pages", pages: 2, pdfPages: [{ page: 2, path: "/remote/stage/p2.pdf" }] },
          layers,
        ),
      }));
      const first = await writePng("page-2.png");
      const second = await writePng("page-5.png");
      const outputDir = join(tempDir, "layers");
      mkdirSync(outputDir);

      const run = await runOcrRuntime(
        "ocr_pdf",
        [
          JSON.stringify([
            { page: 2, path: first.path, dpi: 300 },
            { page: 5, path: second.path, dpi: 200 },
          ]),
          JSON.stringify({ quality: "balanced", includeLines: true, pdfOutputDir: outputDir }),
        ],
        { aiDataDir, timeoutMs: 30_000 },
      );

      expect(requests[0].header).toMatchObject({
        script: "ocr_pdf",
        settings: { quality: "balanced", includeLines: true },
        pages: [
          { page: 2, slot: "in_0", dpi: 300 },
          { page: 5, slot: "in_1", dpi: 200 },
        ],
        pdfOutput: true,
      });
      expect(JSON.stringify(requests[0].header)).not.toContain(tempDir);
      expect(requests[0].blobs).toEqual([first.bytes, second.bytes]);
      // The worker's own paths are replaced by where the layers landed here.
      expect(run.result).toEqual({
        text: "two pages",
        pages: 2,
        pdfPages: [
          { page: 2, path: join(outputDir, "ocr-page-2.pdf") },
          { page: 5, path: join(outputDir, "ocr-page-5.pdf") },
        ],
      });
      expect(readFileSync(join(outputDir, "ocr-page-2.pdf"))).toEqual(layers[0].bytes);
      expect(readFileSync(join(outputDir, "ocr-page-5.pdf"))).toEqual(layers[1].bytes);
    });

    it("asks for no text layers when the caller wants text only", async () => {
      const { requests } = await fakeWorker(ocrRuntimeBlock(), () => ({
        frame: okFrame({ text: "one page", pages: 1 }),
      }));
      const page = await writePng("page-1.png");

      const run = await runOcrRuntime(
        "ocr_pdf",
        [JSON.stringify([{ page: 1, path: page.path }]), JSON.stringify({ quality: "best" })],
        { aiDataDir },
      );

      expect(requests[0].header).not.toHaveProperty("pdfOutput");
      expect(requests[0].header.pages).toEqual([{ page: 1, slot: "in_0" }]);
      expect(run.result).toEqual({ text: "one page", pages: 1 });
    });

    it.each([
      ["a page nobody asked for", [{ page: 9, bytes: Buffer.from("%PDF") }]],
      [
        "the same page twice",
        [
          { page: 1, bytes: Buffer.from("%PDF") },
          { page: 1, bytes: Buffer.from("%PDF") },
        ],
      ],
    ])("refuses a response carrying %s", async (_name, layers) => {
      await fakeWorker(ocrRuntimeBlock(), () => ({
        frame: okFrame({ text: "", pages: 1 }, layers),
      }));
      const page = await writePng("page-1.png");
      const outputDir = join(tempDir, "layers");
      mkdirSync(outputDir);

      await expect(
        runOcrRuntime(
          "ocr_pdf",
          [
            JSON.stringify([{ page: 1, path: page.path }]),
            JSON.stringify({ quality: "best", pdfOutputDir: outputDir }),
          ],
          { aiDataDir },
        ),
      ).rejects.toMatchObject({ code: "ai-remote-malformed-response" });
      expect(readdirSync(outputDir).filter((name) => name !== "ocr-page-1.pdf")).toEqual([]);
    });

    it("refuses text layers the caller never asked for", async () => {
      await fakeWorker(ocrRuntimeBlock(), () => ({
        frame: okFrame({ text: "", pages: 1 }, [{ page: 1, bytes: Buffer.from("%PDF") }]),
      }));
      const page = await writePng("page-1.png");

      await expect(
        runOcrRuntime(
          "ocr_pdf",
          [JSON.stringify([{ page: 1, path: page.path }]), JSON.stringify({ quality: "best" })],
          { aiDataDir },
        ),
      ).rejects.toMatchObject({ code: "ai-remote-malformed-response" });
    });

    it("bounds and flattens worker-supplied runtime labels in the OCR response", async () => {
      await fakeWorker(ocrRuntimeBlock(), () => ({
        frame: okFrame({ text: "remote text" }, [], {
          ...RUNTIME_SUMMARY,
          generation: `gen\u202e\n${"g".repeat(500)}`,
          artifactVersion: `1.2.3\u202e\n${"v".repeat(500)}`,
          providers: [`CPUExecutionProvider\u202e\n${"p".repeat(500)}`],
        }),
      }));
      const input = await writePng("scan.png");

      const run = await runOcrRuntime("ocr", [input.path, JSON.stringify({ quality: "best" })], {
        aiDataDir,
        timeoutMs: 30_000,
      });

      expectBoundedLabel(run.runtime.generation, "gen");
      expectBoundedLabel(run.runtime.artifactVersion, "1.2.3");
      expect(run.runtime.providers).toHaveLength(1);
      expectBoundedLabel(run.runtime.providers[0], "CPUExecutionProvider");
    });

    it.each([
      ["a blank runtime version", { ...RUNTIME_SUMMARY, artifactVersion: " \u202e\n" }],
      ["a blank runtime generation", { ...RUNTIME_SUMMARY, generation: "\u202e\u200b\n" }],
      [
        "a blank provider name",
        { ...RUNTIME_SUMMARY, providers: ["CPUExecutionProvider", "\u202e\n"] },
      ],
      ["no providers", { ...RUNTIME_SUMMARY, providers: [] }],
      ["an unsupported target", { ...RUNTIME_SUMMARY, target: "linux-amd64-cpu-py312 junk" }],
      [
        "too many providers",
        {
          ...RUNTIME_SUMMARY,
          providers: Array.from({ length: 33 }, (_, index) => `Provider${index}`),
        },
      ],
      [
        "duplicate providers",
        { ...RUNTIME_SUMMARY, providers: ["CPUExecutionProvider", "CPUExecutionProvider"] },
      ],
      [
        "providers that collapse to the same label",
        { ...RUNTIME_SUMMARY, providers: ["CPU Execution", "CPU\u202e\nExecution"] },
      ],
    ])("refuses an OCR response runtime summary with %s", async (_name, runtime) => {
      await fakeWorker(ocrRuntimeBlock(), () => ({
        frame: okFrame({ text: "remote text" }, [], runtime),
      }));
      const input = await writePng("scan.png");

      await expect(
        runOcrRuntime("ocr", [input.path, JSON.stringify({ quality: "best" })], {
          aiDataDir,
          timeoutMs: 30_000,
        }),
      ).rejects.toMatchObject({ code: "ai-remote-malformed-response" });
    });

    it("reports a runtime failure in the local runtime's words", async () => {
      await fakeWorker(ocrRuntimeBlock(), () => ({
        frame: packFrame({
          ok: false,
          runtime: RUNTIME_SUMMARY,
          error: { code: "invalid-request", message: "quality is not supported" },
        }),
      }));
      const input = await writePng("scan.png");

      await expect(
        runOcrRuntime("ocr", [input.path, JSON.stringify({ quality: "best" })], { aiDataDir }),
      ).rejects.toThrow("Accurate OCR runtime failed (invalid-request): quality is not supported");
    });

    it("reports a runtime failure even when the worker's summary is unusable", async () => {
      await fakeWorker(ocrRuntimeBlock(), () => ({
        frame: packFrame({
          ok: false,
          runtime: null,
          error: { code: "model-load-failed", message: "model digest mismatch" },
        }),
      }));
      const input = await writePng("scan.png");

      await expect(
        runOcrRuntime("ocr", [input.path, JSON.stringify({ quality: "best" })], { aiDataDir }),
      ).rejects.toThrow("Accurate OCR runtime failed (model-load-failed): model digest mismatch");
    });

    it("turns the worker's own deadline into the Accurate OCR timeout", async () => {
      await fakeWorker(ocrRuntimeBlock(), () => ({
        status: 504,
        json: { error: "ocr_runtime_timeout", message: "Accurate OCR did not finish in time" },
      }));
      const input = await writePng("scan.png");

      await expect(
        runOcrRuntime("ocr", [input.path, JSON.stringify({ quality: "best" })], { aiDataDir }),
      ).rejects.toMatchObject({ code: "OCR_RUNTIME_TIMEOUT", statusCode: 504 });
    });

    it.each([
      ["ocr_too_many_pages", "ai-remote-ocr-too-many-pages", "MAX_OCR_PDF_PAGES"],
      ["ocr_input_too_large", "ai-remote-ocr-input-too-large", "MAX_OCR_INPUT_PIXELS"],
      ["payload_too_large", "ai-remote-payload-too-large", "AI_REMOTE_MAX_REQUEST_BYTES"],
    ])(
      "names the worker's %s limit when local fallback cannot run",
      async (workerCode, errorCode, variable) => {
        await fakeWorker(ocrRuntimeBlock(), () => ({
          status: 413,
          json: { error: workerCode, message: "worker detail that may not be constant" },
        }));
        const input = await writePng("scan.png");

        const failure = await runOcrRuntime(
          "ocr",
          [input.path, JSON.stringify({ quality: "best" })],
          { aiDataDir },
        ).catch((err: unknown) => err);

        expect(failure).toMatchObject({ code: errorCode, statusCode: 413 });
        expect((failure as Error).message).toContain(variable);
        expect((failure as Error).message).not.toContain("worker detail that may not be constant");
        expect((en.errors.codes as Record<string, string>)[errorCode]).toBe(
          (failure as Error).message,
        );
      },
    );

    it("keeps an unrecognised worker 413 as the generic remote HTTP error", async () => {
      await fakeWorker(ocrRuntimeBlock(), () => ({
        status: 413,
        json: { error: "something_else", message: "custom refusal" },
      }));
      const input = await writePng("scan.png");

      await expect(
        runOcrRuntime("ocr", [input.path, JSON.stringify({ quality: "best" })], { aiDataDir }),
      ).rejects.toMatchObject({ code: "ai-remote-http-413", statusCode: 413 });
    });

    it("reports ocr_busy without marking the worker unreachable", async () => {
      await fakeWorker(ocrRuntimeBlock(), () => ({
        status: 503,
        json: { error: "ocr_busy", message: "worker detail that may not be constant" },
      }));
      const input = await writePng("scan.png");

      const failure = await runOcrRuntime(
        "ocr",
        [input.path, JSON.stringify({ quality: "best" })],
        { aiDataDir },
      ).catch((err: unknown) => err);

      expect(failure).toMatchObject({ code: "ai-remote-ocr-busy", statusCode: 503 });
      expect((failure as Error).message).toContain("AI_REMOTE_MAX_OCR_QUEUE");
      expect((failure as Error).message).not.toContain("worker detail that may not be constant");
      expect(en.errors.codes["ai-remote-ocr-busy"]).toBe((failure as Error).message);
      expect(getRemoteAiCapabilities()?.reachable).toBe(true);
    });

    it("keeps an unrecognised worker 503 as the worker being unreachable", async () => {
      await fakeWorker(ocrRuntimeBlock(), () => ({
        status: 503,
        json: { error: "something_else", message: "proxy refusal" },
      }));
      const input = await writePng("scan.png");

      await expect(
        runOcrRuntime("ocr", [input.path, JSON.stringify({ quality: "best" })], { aiDataDir }),
      ).rejects.toMatchObject({ code: "ai-remote-unreachable", statusCode: 503 });
      expect(getRemoteAiCapabilities()?.reachable).toBe(false);
    });

    it("handles an early ocr_busy answer while a large frame is still uploading", async () => {
      const runtime = {
        generation: "gen-busy",
        artifactVersion: "1.0.0",
        target: TARGET,
        providers: ["CPUExecutionProvider"],
        models: { "pp-ocrv5-server-det": "a".repeat(64) },
      };
      let posts = 0;
      const url = await listen((req, res) => {
        if (req.url === "/v1/capabilities") {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              protocolVersion: 1,
              profile: "ai",
              bundles: {},
              installedBundles: [],
              gpu: false,
              ocrRuntime: ocrRuntimeBlock({
                generation: runtime.generation,
                artifactVersion: runtime.artifactVersion,
                providers: runtime.providers,
                models: Object.keys(runtime.models),
              }),
            }),
          );
          return;
        }
        if (req.url === "/v1/ocr" && req.method === "POST") {
          posts += 1;
          req.on("error", () => {});
          res.writeHead(503, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "ocr_busy", message: "queue full" }));
          req.resume();
          return;
        }
        res.writeHead(404).end();
      });
      vi.stubEnv("AI_REMOTE_URL", url);
      const inputPath = join(tempDir, "large-input.bin");
      writeFileSync(inputPath, Buffer.alloc(6 * 1024 * 1024, 0x61));

      const failure = await runOcrRuntime("ocr", [inputPath, JSON.stringify({ quality: "best" })], {
        aiDataDir,
      }).catch((err: unknown) => err);

      expect(failure).toMatchObject({ code: "ai-remote-ocr-busy", statusCode: 503 });
      expect(posts).toBe(1);
      expect(getRemoteAiCapabilities()?.reachable).toBe(true);
    });

    it.each([
      ["invalid-runtime", "invalid-runtime"],
      ["gone\n[bridge] forged line", "no reason given"],
      [undefined, "no reason given"],
    ])(
      "says the feature is not installed when the worker refuses (reason %j), and logs why",
      async (reason, logged) => {
        const warnings = captureWarnings();
        const { url, requests } = await fakeWorker(ocrRuntimeBlock(), () => ({
          status: 409,
          json: { error: "ocr_runtime_unavailable", reason },
        }));
        const input = await writePng("scan.png");

        await expect(
          runOcrRuntime("ocr", [input.path, JSON.stringify({ quality: "best" })], { aiDataDir }),
        ).rejects.toMatchObject({ code: "feature_not_installed" });
        expect(requests).toHaveLength(1);
        expect(warnings()).toEqual([
          `[bridge] Remote AI worker at ${url} advertised an Accurate OCR runtime and then refused to run it (${logged}); the worker's log has the detail`,
        ]);
      },
    );

    it.each([401, 403])(
      "fails the job when the worker answers %i, instead of running it here (#6466)",
      async (status) => {
        const { requests } = await fakeWorker(ocrRuntimeBlock(), () => ({
          status,
          json: { error: "unauthorized" },
        }));
        const input = await writePng("scan.png");

        await expect(
          runOcrRuntime("ocr", [input.path, JSON.stringify({ quality: "best" })], { aiDataDir }),
        ).rejects.toMatchObject({ code: "ai-remote-unauthorized", statusCode: 502 });
        expect(requests).toHaveLength(1);
        expect(getRemoteAiCapabilities()).toMatchObject({
          reachable: false,
          failure: "unauthorized",
        });
      },
    );

    it("never posts to a worker that advertises no runtime", async () => {
      const { requests } = await fakeWorker({ available: false, reason: "not-installed" });
      const input = await writePng("scan.png");

      await expect(
        runOcrRuntime("ocr", [input.path, JSON.stringify({ quality: "best" })], { aiDataDir }),
      ).rejects.toMatchObject({ code: "feature_not_installed" });
      expect(requests).toHaveLength(0);
    });

    it("is a 503 when the worker is down and Accurate OCR is not installed here", async () => {
      const { url } = await fakeWorker(ocrRuntimeBlock());
      for (const close of closers.splice(0)) await close();
      const input = await writePng("scan.png");

      const failure = await runOcrRuntime(
        "ocr",
        [input.path, JSON.stringify({ quality: "best" })],
        { aiDataDir },
      ).catch((err: unknown) => err);

      expect(failure).toMatchObject({ code: "ai-remote-unreachable", statusCode: 503 });
      expect((failure as Error).message).toContain(url);
      expect((failure as Error).message).toContain("not installed locally");
    });
  });

  // The fake worker above is this file's reading of the wire contract. This
  // runs the same client against the real remote_server.py, with a stand-in
  // for the signed pack: a pinned generation whose entrypoint speaks the
  // runtime's JSON-lines protocol.
  describe.skipIf(!hasPython || process.platform === "win32")("against remote_server.py", () => {
    const GENERATION = "gen-live";
    const ENTRYPOINT = `
import json, os, sys
for line in iter(sys.stdin.readline, ""):
    request = json.loads(line)
    args = request["args"]
    settings = json.loads(args[1])
    result = {"text": "live text", "quality": settings.get("quality")}
    if request["script"] == "ocr":
        with open(args[0], "rb") as handle:
            result["inputBytes"] = len(handle.read())
    else:
        pages = json.loads(args[0])
        result["pages"] = len(pages)
        if settings.get("pdfOutputDir"):
            result["pdfPages"] = []
            for page in pages:
                path = os.path.join(settings["pdfOutputDir"], "ocr-page-%d.pdf" % page["page"])
                with open(path, "wb") as handle:
                    handle.write(b"%PDF-live page " + str(page["page"]).encode())
                result["pdfPages"].append({"page": page["page"], "path": path})
    sys.stdout.write(json.dumps({"protocolVersion": 1, "requestId": request["requestId"], "ok": True, "result": result}) + "\\n")
    sys.stdout.flush()
`;

    function sha256(data: Buffer): string {
      return createHash("sha256").update(data).digest("hex");
    }

    function installRuntime(workerAiDir: string): void {
      const v3 = join(workerAiDir, "v3");
      const prefix = `runtimes/ocr/${TARGET}/${GENERATION}`;
      // The child gets an environment with no PATH or HOME, and its python has
      // to be a regular file inside the generation, so this is a wrapper around
      // ours. pythonBin can itself be a wrapper that leans on HOME (the test
      // fleet's is), so the interpreter it resolves to is the one to exec.
      const interpreter = spawnSync(
        pythonBin as string,
        ["-c", "import sys; print(sys.executable)"],
        {
          encoding: "utf8",
        },
      ).stdout.trim();
      const loaderPaths = ["LD_LIBRARY_PATH", "DYLD_LIBRARY_PATH"]
        .filter((name) => process.env[name])
        .map((name) => `${name}='${process.env[name]}'; export ${name}`);
      const files: Record<string, Buffer> = {
        "venv/bin/python": Buffer.from(
          ["#!/bin/sh", ...loaderPaths, `exec '${interpreter}' "$@"`, ""].join("\n"),
        ),
        "ocr_runtime_entrypoint.py": Buffer.from(ENTRYPOINT),
        "ocr_runtime.py": Buffer.from("# adapter\n"),
        "models/pp-ocrv5-server-det.onnx": Buffer.from("det"),
        "models/arabic-pp-ocrv5-mobile-rec.onnx": Buffer.from("arabic"),
        "models/arabic-pp-ocrv5-dictionary.txt": Buffer.from("alif"),
      };
      for (const [relative, data] of Object.entries(files)) {
        const path = join(v3, prefix, relative);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, data);
        chmodSync(path, relative.endsWith("python") ? 0o755 : 0o644);
      }
      const pinned = (relative: string) => ({
        path: `${prefix}/${relative}`,
        sha256: sha256(files[relative]),
        size: files[relative].byteLength,
      });
      const index = Buffer.from(JSON.stringify({ generation: GENERATION }));
      mkdirSync(join(v3, "indexes"), { recursive: true });
      writeFileSync(join(v3, "indexes", `${sha256(index)}.json`), index);

      const descriptor = Buffer.from(
        JSON.stringify({
          schemaVersion: 1,
          family: "ocr",
          generation: GENERATION,
          status: "ready",
          activatedAt: "2026-12-01T00:00:00Z",
          artifact: {
            version: "4.5.6",
            target: TARGET,
            platform: "linux",
            arch: "amd64",
            sha256: sha256(Buffer.from(GENERATION)),
            signedIndex: {
              path: `indexes/${sha256(index)}.json`,
              sha256: sha256(index),
              size: index.byteLength,
            },
            models: {
              "pp-ocrv5-server-det": sha256(files["models/pp-ocrv5-server-det.onnx"]),
              "arabic-pp-ocrv5-mobile-rec": sha256(files["models/arabic-pp-ocrv5-mobile-rec.onnx"]),
              "arabic-pp-ocrv5-dictionary": sha256(files["models/arabic-pp-ocrv5-dictionary.txt"]),
            },
            modelFiles: {
              "pp-ocrv5-server-det": pinned("models/pp-ocrv5-server-det.onnx"),
              "arabic-pp-ocrv5-mobile-rec": pinned("models/arabic-pp-ocrv5-mobile-rec.onnx"),
              "arabic-pp-ocrv5-dictionary": pinned("models/arabic-pp-ocrv5-dictionary.txt"),
            },
          },
          runtime: {
            pythonPath: `${prefix}/venv/bin/python`,
            entrypoint: `${prefix}/ocr_runtime_entrypoint.py`,
            integrityFiles: {
              python: pinned("venv/bin/python"),
              entrypoint: pinned("ocr_runtime_entrypoint.py"),
              adapter: pinned("ocr_runtime.py"),
            },
          },
          compatibility: { protocolVersion: 1, snapotterVersion: APP_VERSION },
          capabilities: {
            qualities: ["balanced", "best"],
            providers: ["CPUExecutionProvider"],
            searchablePdf: true,
          },
          health: { status: "healthy", checkedAt: "2026-12-01T00:00:00Z" },
        }),
      );
      // Keys in sorted order, as the installer writes its commit marker.
      const marker = `${JSON.stringify({
        activatedDescriptorSha256: sha256(descriptor),
        activatedGeneration: GENERATION,
        family: "ocr",
        previousDescriptorB64: null,
        previousGeneration: null,
        previousIndexPath: null,
        schemaVersion: 1,
        status: "committed",
      })}\n`;
      mkdirSync(join(v3, "active"), { recursive: true });
      mkdirSync(join(v3, "rollback"), { recursive: true });
      writeFileSync(join(v3, "active", "ocr.json"), descriptor);
      writeFileSync(join(v3, "rollback", "ocr.json"), marker);
    }

    async function startWorker(): Promise<void> {
      const workerDataDir = join(tempDir, "worker-data");
      installRuntime(join(workerDataDir, "ai"));
      const pythonDir = resolve(process.cwd(), "packages/ai/python");
      const bootCode = [
        "import sys",
        `sys.path.insert(0, ${JSON.stringify(pythonDir)})`,
        "import remote_ocr, remote_server",
        // The stand-in runtime claims a Linux target whatever this host is.
        `remote_ocr._host_target = lambda: ${JSON.stringify(TARGET)}`,
        "raise SystemExit(remote_server.main(['--host', '127.0.0.1', '--port', '0']))",
      ].join("\n");
      const child = spawn(pythonBin as string, ["-c", bootCode], {
        env: {
          ...process.env,
          DATA_DIR: workerDataDir,
          DISPATCHER_PROFILE: "docs",
          AI_REMOTE_TOKEN: WORKER_TOKEN,
          PYTHONUNBUFFERED: "1",
        },
        stdio: ["ignore", "pipe", "pipe"],
      });
      children.push(child);

      const port = await new Promise<number>((resolvePort, rejectPort) => {
        let stderr = "";
        const timer = setTimeout(
          () => rejectPort(new Error(`remote_server start timed out: ${stderr}`)),
          20_000,
        );
        child.stderr.on("data", (chunk: Buffer) => {
          stderr += chunk.toString("utf-8");
          for (const line of stderr.split("\n")) {
            if (!line.trim().startsWith("{")) continue;
            try {
              const parsed = JSON.parse(line) as { ready?: boolean; port?: number };
              if (parsed.ready && typeof parsed.port === "number") {
                clearTimeout(timer);
                resolvePort(parsed.port);
                return;
              }
            } catch {
              // The line is still arriving.
            }
          }
        });
        child.once("exit", (code) => {
          clearTimeout(timer);
          rejectPort(new Error(`remote_server exited early (${code}): ${stderr}`));
        });
      });
      vi.stubEnv("AI_REMOTE_URL", `http://127.0.0.1:${port}`);
    }

    it("recognizes an image and a PDF end to end", async () => {
      await startWorker();

      const caps = await refreshRemoteAiCapabilities({ force: true });
      expect(caps?.ocrRuntime).toEqual({
        generation: GENERATION,
        artifactVersion: "4.5.6",
        target: TARGET,
        qualities: ["balanced", "best"],
        providers: ["CPUExecutionProvider"],
        installedLanguages: ["ar"],
        searchablePdf: true,
      });

      const input = await writePng("scan.png");
      const image = await runOcrRuntime(
        "ocr",
        [input.path, JSON.stringify({ quality: "best", enhance: true })],
        { aiDataDir, timeoutMs: 60_000 },
      );
      expect(image.result).toEqual({
        text: "live text",
        quality: "best",
        inputBytes: input.bytes.byteLength,
      });
      expect(image.runtime).toMatchObject({
        generation: GENERATION,
        artifactVersion: "4.5.6",
        target: TARGET,
        providers: ["CPUExecutionProvider"],
      });
      expect(Object.keys(image.runtime.models).sort()).toEqual([
        "arabic-pp-ocrv5-dictionary",
        "arabic-pp-ocrv5-mobile-rec",
        "pp-ocrv5-server-det",
      ]);

      const outputDir = join(tempDir, "layers");
      mkdirSync(outputDir);
      const pdf = await runOcrRuntime(
        "ocr_pdf",
        [
          JSON.stringify([
            { page: 3, path: input.path, dpi: 300 },
            { page: 4, path: input.path, dpi: 300 },
          ]),
          JSON.stringify({ quality: "balanced", includeLines: true, pdfOutputDir: outputDir }),
        ],
        { aiDataDir, timeoutMs: 60_000 },
      );
      expect(pdf.result).toEqual({
        text: "live text",
        quality: "balanced",
        pages: 2,
        pdfPages: [
          { page: 3, path: join(outputDir, "ocr-page-3.pdf") },
          { page: 4, path: join(outputDir, "ocr-page-4.pdf") },
        ],
      });
      expect(readFileSync(join(outputDir, "ocr-page-3.pdf")).toString()).toBe("%PDF-live page 3");
      expect(readFileSync(join(outputDir, "ocr-page-4.pdf")).toString()).toBe("%PDF-live page 4");
      expect(existsSync(join(outputDir, "ocr-page-5.pdf"))).toBe(false);
    }, 90_000);
  });
});
