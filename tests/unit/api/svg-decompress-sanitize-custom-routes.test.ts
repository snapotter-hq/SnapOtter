import { PassThrough, Readable } from "node:stream";
import { gzipSync } from "node:zlib";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { InspectResult } from "../../../apps/api/src/lib/exiftool.js";

function defaultInspectMetadata(buf: Buffer, filename: string): InspectResult {
  const text = buf.toString("utf-8");
  const hasXmp = text.trimStart().startsWith("<svg") && text.includes("Test Icon Title");
  return {
    filename,
    fileSize: buf.length,
    exif: null,
    iptc: null,
    xmp: hasXmp ? { Title: "Test Icon Title", Subject: ["vector", "icon"] } : null,
    gps: null,
    keywords: hasXmp ? ["vector", "icon"] : [],
  };
}

const mocks = vi.hoisted(() => ({
  putObject: vi.fn<(key: string, data: Buffer | string) => Promise<void>>(async () => {}),
  failBatchJob: vi.fn<(opts: unknown) => Promise<boolean>>(async () => true),
  inspectMetadata: vi.fn<(buf: Buffer, filename: string) => Promise<InspectResult>>(),
  writeMetadata: vi.fn<(buf: Buffer, filename: string, tags: string[]) => Promise<Buffer>>(
    async (buf: Buffer) => buf,
  ),
  decompressSvgz: vi.fn<(buf: Buffer) => Buffer>(),
  sanitizeSvg: vi.fn<(buf: Buffer) => Buffer>(),
}));

vi.mock("../../../apps/api/src/lib/svg-sanitize.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../apps/api/src/lib/svg-sanitize.js")>();
  return {
    ...actual,
    decompressSvgz: (...args: Parameters<typeof actual.decompressSvgz>) =>
      mocks.decompressSvgz.getMockImplementation()
        ? mocks.decompressSvgz(...args)
        : actual.decompressSvgz(...args),
    sanitizeSvg: (...args: Parameters<typeof actual.sanitizeSvg>) =>
      mocks.sanitizeSvg.getMockImplementation()
        ? mocks.sanitizeSvg(...args)
        : actual.sanitizeSvg(...args),
  };
});

vi.mock("../../../apps/api/src/lib/object-storage.js", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../apps/api/src/lib/object-storage.js")>();
  return {
    ...actual,
    putObject: (...args: Parameters<typeof actual.putObject>) => mocks.putObject(...args),
  };
});

vi.mock("../../../apps/api/src/lib/exiftool.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../apps/api/src/lib/exiftool.js")>();
  return {
    ...actual,
    inspectMetadata: (...args: Parameters<typeof actual.inspectMetadata>) =>
      mocks.inspectMetadata(...args),
    writeMetadata: (...args: Parameters<typeof actual.writeMetadata>) =>
      mocks.writeMetadata(...args),
  };
});

vi.mock("../../../apps/api/src/routes/tool-factory.js", () => ({
  createToolRoute: vi.fn(),
  registerToolProcessFn: vi.fn(),
}));

vi.mock("../../../apps/api/src/db/index.js", () => ({
  db: {
    insert: () => ({
      values: vi.fn(async () => undefined),
    }),
  },
  schema: { jobs: {} },
}));

vi.mock("../../../apps/api/src/routes/progress.js", () => ({
  failBatchJob: (opts: unknown) => mocks.failBatchJob(opts),
  updateJobProgress: vi.fn(async () => undefined),
}));

vi.mock("../../../apps/api/src/permissions.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../apps/api/src/permissions.js")>();
  return { ...actual, requireToolAccess: async () => ({ id: "user-1" }) };
});

import { SafeError } from "@snapotter/shared";
import sharp, { type Metadata, type Sharp } from "sharp";
import { env } from "../../../apps/api/src/config.js";
import * as engineUnavailableMod from "../../../apps/api/src/lib/engine-unavailable.js";
import { DecoderOutOfMemoryError } from "../../../apps/api/src/lib/format-decoders.js";
import { registerBarcodeRead } from "../../../apps/api/src/routes/tools/barcode-read.js";
import { registerCollage } from "../../../apps/api/src/routes/tools/collage.js";
import { registerColorPalette } from "../../../apps/api/src/routes/tools/color-palette.js";
import { registerEditMetadata } from "../../../apps/api/src/routes/tools/edit-metadata.js";
import { registerFavicon } from "../../../apps/api/src/routes/tools/favicon.js";
import { registerFindDuplicates } from "../../../apps/api/src/routes/tools/find-duplicates.js";
import { registerImageToBase64 } from "../../../apps/api/src/routes/tools/image-to-base64.js";
import { registerImageToPdf } from "../../../apps/api/src/routes/tools/image-to-pdf.js";
import { registerInfo } from "../../../apps/api/src/routes/tools/info.js";
import { registerMemeGenerator } from "../../../apps/api/src/routes/tools/meme-generator.js";
import { registerSplit } from "../../../apps/api/src/routes/tools/split.js";
import { registerStitch } from "../../../apps/api/src/routes/tools/stitch.js";
import { registerStripMetadata } from "../../../apps/api/src/routes/tools/strip-metadata.js";
import { registerSvgToRaster } from "../../../apps/api/src/routes/tools/svg-to-raster.js";
import { fixtures, readFixture } from "../../fixtures/index.js";

type RouteHandler = (req: unknown, rep: unknown) => Promise<unknown>;

function buildRoutes() {
  const routes = new Map<string, RouteHandler>();
  const fakeApp = {
    post: vi.fn((url: string, fn: RouteHandler) => {
      routes.set(url, fn);
    }),
  };
  registerEditMetadata(fakeApp as never);
  registerStripMetadata(fakeApp as never);
  registerInfo(fakeApp as never);
  registerSvgToRaster(fakeApp as never);
  registerStitch(fakeApp as never);
  registerBarcodeRead(fakeApp as never);
  registerSplit(fakeApp as never);
  registerMemeGenerator(fakeApp as never);
  registerColorPalette(fakeApp as never);
  registerCollage(fakeApp as never);
  registerImageToPdf(fakeApp as never);
  registerFavicon(fakeApp as never);
  registerFindDuplicates(fakeApp as never);
  registerImageToBase64(fakeApp as never);
  return routes;
}

async function invokeRoute(
  handler: RouteHandler | undefined,
  parts: Array<
    | { type: "file"; filename: string; content: Buffer }
    | { type: "field"; fieldname: string; value: string }
  >,
) {
  if (!handler) throw new Error("Route handler not registered");
  const request = {
    headers: { "content-type": "multipart/form-data; boundary=---test" },
    log: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
    parts: async function* () {
      for (const p of parts) {
        if (p.type === "file") {
          yield {
            type: "file" as const,
            fieldname: "file",
            filename: p.filename,
            file: Readable.from([p.content]),
          };
        } else {
          yield p;
        }
      }
    },
  };
  const rawStream = Object.assign(new PassThrough(), {
    headersSent: false,
    writeHead: vi.fn(function (this: { headersSent: boolean }) {
      this.headersSent = true;
    }),
  });
  rawStream.resume();
  const reply = {
    statusCode: 200,
    payload: undefined as unknown,
    hijack: vi.fn(),
    raw: rawStream,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    send(payload: unknown) {
      this.payload = payload;
      return payload;
    },
  };
  await handler(request, reply);
  return reply;
}

const DIRTY_SVG = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="80"><script>alert(1)</script><filter id="f"><feImage href="http://169.254.169.254/latest/meta-data/"/></filter><rect width="100" height="80" fill="red"/></svg>',
  "utf-8",
);
const DIRTY_SVGZ = gzipSync(DIRTY_SVG);
const SCRIPT_LT_SVG = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="80"><script>if (1 < 2) alert(1);</script><rect width="100" height="80" fill="red"/></svg>',
  "utf-8",
);
const SCRIPT_LT_SVGZ = gzipSync(SCRIPT_LT_SVG);
const XMP_SVG = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="80"><metadata><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title><rdf:Alt><rdf:li xml:lang="x-default">Test Icon Title</rdf:li></rdf:Alt></dc:title><dc:subject><rdf:Bag><rdf:li>vector</rdf:li><rdf:li>icon</rdf:li></rdf:Bag></dc:subject></rdf:Description></rdf:RDF></x:xmpmeta></metadata><script>alert(1)</script><rect width="100" height="80" fill="red"/></svg>',
  "utf-8",
);
const XMP_SVGZ = gzipSync(XMP_SVG);
const NOT_SVG_SVGZ = gzipSync(Buffer.from("not an svg document", "utf-8"));
const CORRUPT_SVGZ = Buffer.from([0x1f, 0x8b, 0x08, 0x00, 0xff, 0xff]);
const NON_GZIP_SVGZ = Buffer.from("not gzip and not an image", "utf-8");
const TRUNCATED_1B_SVGZ = Buffer.from([0x1f]);
const OVER_ELEMENT_SVG = Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10">${"<rect/>".repeat(5001)}</svg>`,
  "utf-8",
);
const OVER_SIZE_SVGZ = gzipSync(
  Buffer.concat([
    Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10">'),
    Buffer.alloc(1024 * 1024 + 128, 0x20),
    Buffer.from("</svg>"),
  ]),
);

describe("SVG/SVGZ decompression and sanitization across edit-metadata, strip-metadata/inspect, and info (#3095)", () => {
  const routes = buildRoutes();

  beforeEach(() => {
    mocks.putObject.mockClear();
    mocks.failBatchJob.mockClear();
    mocks.failBatchJob.mockResolvedValue(true);
    mocks.inspectMetadata.mockClear();
    mocks.inspectMetadata.mockImplementation(async (buf: Buffer, filename: string) =>
      defaultInspectMetadata(buf, filename),
    );
    mocks.writeMetadata.mockClear();
    mocks.writeMetadata.mockImplementation(async (buf: Buffer) => buf);
    mocks.decompressSvgz.mockReset();
    mocks.sanitizeSvg.mockReset();
  });

  describe("POST /api/v1/tools/image/edit-metadata/inspect (#3505)", () => {
    const handler = routes.get("/api/v1/tools/image/edit-metadata/inspect");

    it("decompresses and sanitizes .svgz and .svg inputs before calling inspectMetadata while preserving uploaded fileSize and misnamed raster files", async () => {
      const svgzReply = await invokeRoute(handler, [
        { type: "file", filename: "icon.svgz", content: XMP_SVGZ },
      ]);
      expect(svgzReply.statusCode).toBe(200);
      expect(mocks.inspectMetadata).toHaveBeenCalledTimes(1);
      const [passedSvgzBuf] = mocks.inspectMetadata.mock.calls[0] as [Buffer, string];
      const passedSvgzXml = passedSvgzBuf.toString("utf-8");
      expect(passedSvgzXml.trimStart().startsWith("<svg")).toBe(true);
      expect(passedSvgzXml).not.toContain("<script");
      expect(svgzReply.payload).toMatchObject({
        filename: "icon.svgz",
        fileSize: XMP_SVGZ.length,
        xmp: expect.objectContaining({
          Title: "Test Icon Title",
        }),
        keywords: ["vector", "icon"],
      });

      mocks.inspectMetadata.mockClear();
      const svgReply = await invokeRoute(handler, [
        { type: "file", filename: "icon.svg", content: XMP_SVG },
      ]);
      expect(svgReply.statusCode).toBe(200);
      expect(mocks.inspectMetadata).toHaveBeenCalledTimes(1);
      const [passedSvgBuf] = mocks.inspectMetadata.mock.calls[0] as [Buffer, string];
      expect(passedSvgBuf.toString("utf-8")).not.toContain("<script");
      expect(svgReply.payload).toMatchObject({
        filename: "icon.svg",
        fileSize: XMP_SVG.length,
        xmp: expect.objectContaining({
          Title: "Test Icon Title",
        }),
        keywords: ["vector", "icon"],
      });

      mocks.inspectMetadata.mockClear();
      const plainSvgzReply = await invokeRoute(handler, [
        { type: "file", filename: "plain.svgz", content: XMP_SVG },
      ]);
      expect(plainSvgzReply.statusCode).toBe(200);
      expect(mocks.inspectMetadata).toHaveBeenCalledTimes(1);
      const [passedPlainSvgzBuf] = mocks.inspectMetadata.mock.calls[0] as [Buffer, string];
      expect(passedPlainSvgzBuf.toString("utf-8")).not.toContain("<script");
      expect(plainSvgzReply.payload).toMatchObject({
        filename: "plain.svgz",
        fileSize: XMP_SVG.length,
        xmp: expect.objectContaining({
          Title: "Test Icon Title",
        }),
        keywords: ["vector", "icon"],
      });

      mocks.inspectMetadata.mockClear();
      const exifJpg = readFixture(fixtures.image.exifGps);
      const misnamedJpgReply = await invokeRoute(handler, [
        { type: "file", filename: "misnamed.svgz", content: exifJpg },
      ]);
      expect(misnamedJpgReply.statusCode).toBe(200);
      expect(mocks.inspectMetadata).toHaveBeenCalledTimes(1);
      const [passedJpgBuf] = mocks.inspectMetadata.mock.calls[0] as [Buffer, string];
      expect(Buffer.compare(passedJpgBuf, exifJpg)).toBe(0);
      expect(misnamedJpgReply.payload).toMatchObject({
        filename: "misnamed.svgz",
        fileSize: exifJpg.length,
      });
    });

    it("returns 400 without calling inspectMetadata when .svgz decompression or SVG sanitization rejects", async () => {
      const badSvgzReply = await invokeRoute(handler, [
        { type: "file", filename: "bad.svgz", content: NOT_SVG_SVGZ },
      ]);
      expect(badSvgzReply.statusCode).toBe(400);
      expect(badSvgzReply.payload).toEqual({
        error: "SVGZ file does not contain valid SVG content after decompression",
      });

      const corruptSvgzReply = await invokeRoute(handler, [
        { type: "file", filename: "corrupt.svgz", content: CORRUPT_SVGZ },
      ]);
      expect(corruptSvgzReply.statusCode).toBe(400);

      const nonGzipSvgzReply = await invokeRoute(handler, [
        { type: "file", filename: "broken.svgz", content: NON_GZIP_SVGZ },
      ]);
      expect(nonGzipSvgzReply.statusCode).toBe(400);
      expect(nonGzipSvgzReply.payload).toEqual({
        error: "Invalid SVGZ file",
      });

      const truncated1bSvgzReply = await invokeRoute(handler, [
        { type: "file", filename: "broken.SVGZ", content: TRUNCATED_1B_SVGZ },
      ]);
      expect(truncated1bSvgzReply.statusCode).toBe(400);
      expect(truncated1bSvgzReply.payload).toEqual({
        error: "Invalid SVGZ file",
      });

      const overCapReply = await invokeRoute(handler, [
        { type: "file", filename: "too-many.svg", content: OVER_ELEMENT_SVG },
      ]);
      expect(overCapReply.statusCode).toBe(400);
      expect(overCapReply.payload).toEqual({
        error: "SVG exceeds maximum element count of 5000",
        code: "SVG_TOO_LARGE",
      });

      const prevMaxSvgMb = env.MAX_SVG_SIZE_MB;
      (env as { MAX_SVG_SIZE_MB: number }).MAX_SVG_SIZE_MB = 1;
      try {
        const overSizeReply = await invokeRoute(handler, [
          { type: "file", filename: "too-large.svgz", content: OVER_SIZE_SVGZ },
        ]);
        expect(overSizeReply.statusCode).toBe(400);
        expect(overSizeReply.payload).toEqual({
          error: "SVG exceeds maximum size of 1MB",
          code: "SVG_TOO_LARGE",
        });
      } finally {
        (env as { MAX_SVG_SIZE_MB: number }).MAX_SVG_SIZE_MB = prevMaxSvgMb;
      }

      expect(mocks.inspectMetadata).not.toHaveBeenCalled();
    });

    it("rethrows unexpected faults from decompressSvgz or sanitizeSvg instead of returning 400", async () => {
      const sanitizeFault = new TypeError("unexpected sanitizer fault");
      mocks.sanitizeSvg.mockImplementationOnce(() => {
        throw sanitizeFault;
      });
      await expect(
        invokeRoute(handler, [{ type: "file", filename: "icon.svg", content: XMP_SVG }]),
      ).rejects.toThrow(sanitizeFault);

      const decompressFault = new TypeError("unexpected gunzip fault");
      mocks.decompressSvgz.mockImplementationOnce(() => {
        throw decompressFault;
      });
      await expect(
        invokeRoute(handler, [{ type: "file", filename: "icon.svgz", content: XMP_SVGZ }]),
      ).rejects.toThrow(decompressFault);

      const v8Oom = new RangeError("Array buffer allocation failed");
      mocks.decompressSvgz.mockImplementationOnce(() => {
        throw v8Oom;
      });
      await expect(
        invokeRoute(handler, [{ type: "file", filename: "icon.svgz", content: XMP_SVGZ }]),
      ).rejects.toMatchObject({
        name: "DecoderOutOfMemoryError",
        statusCode: 503,
        code: "ENGINE_UNAVAILABLE",
        kind: "operational",
        cause: v8Oom,
      });

      mocks.sanitizeSvg.mockImplementationOnce(() => {
        throw v8Oom;
      });
      await expect(
        invokeRoute(handler, [{ type: "file", filename: "icon.svg", content: XMP_SVG }]),
      ).rejects.toMatchObject({
        name: "DecoderOutOfMemoryError",
        statusCode: 503,
        code: "ENGINE_UNAVAILABLE",
        kind: "operational",
        cause: v8Oom,
      });

      expect(mocks.inspectMetadata).not.toHaveBeenCalled();
    });

    it("sanitizes comment-padded SVGs (> 4KB leading comment) uploaded as .svg, .apng, .tga, or .dng before calling inspectMetadata, returns 400 on client SVG errors, and rethrows unexpected or OOM faults (#3855)", async () => {
      const paddedXmpSvg = Buffer.from(
        `<!-- ${"x".repeat(4500)} -->${XMP_SVG.toString("utf-8")}`,
        "utf-8",
      );
      const paddedOverCapSvg = Buffer.from(
        `<!-- ${"x".repeat(4500)} -->${OVER_ELEMENT_SVG.toString("utf-8")}`,
        "utf-8",
      );

      for (const ext of ["svg", "apng", "tga", "dng"]) {
        mocks.inspectMetadata.mockClear();
        const reply = await invokeRoute(handler, [
          { type: "file", filename: `padded.${ext}`, content: paddedXmpSvg },
        ]);
        expect(reply.statusCode).toBe(200);
        expect(mocks.inspectMetadata).toHaveBeenCalledTimes(1);
        const [passedBuf] = mocks.inspectMetadata.mock.calls[0] as [Buffer, string];
        const passedXml = passedBuf.toString("utf-8");
        expect(passedXml).toContain("<svg");
        expect(passedXml).not.toContain("<script");
        expect(reply.payload).toMatchObject({
          filename: `padded.${ext}`,
          fileSize: paddedXmpSvg.length,
        });
      }

      mocks.inspectMetadata.mockClear();
      for (const ext of ["svg", "apng", "tga", "dng"]) {
        const overCapReply = await invokeRoute(handler, [
          { type: "file", filename: `padded-over.${ext}`, content: paddedOverCapSvg },
        ]);
        expect(overCapReply.statusCode).toBe(400);
        expect(overCapReply.payload).toEqual({
          error: "SVG exceeds maximum element count of 5000",
          code: "SVG_TOO_LARGE",
        });
      }

      const sanitizeFault = new TypeError("unexpected sanitizer fault on padded SVG");
      mocks.sanitizeSvg.mockImplementationOnce(() => {
        throw sanitizeFault;
      });
      await expect(
        invokeRoute(handler, [{ type: "file", filename: "padded.svg", content: paddedXmpSvg }]),
      ).rejects.toThrow(sanitizeFault);

      const decompressFault = new TypeError("unexpected gunzip fault on padded SVG");
      mocks.decompressSvgz.mockImplementationOnce(() => {
        throw decompressFault;
      });
      await expect(
        invokeRoute(handler, [{ type: "file", filename: "padded.apng", content: paddedXmpSvg }]),
      ).rejects.toThrow(decompressFault);

      const v8Oom = new RangeError("Array buffer allocation failed");
      mocks.sanitizeSvg.mockImplementationOnce(() => {
        throw v8Oom;
      });
      await expect(
        invokeRoute(handler, [{ type: "file", filename: "padded.svg", content: paddedXmpSvg }]),
      ).rejects.toMatchObject({
        name: "DecoderOutOfMemoryError",
        statusCode: 503,
        code: "ENGINE_UNAVAILABLE",
        kind: "operational",
        cause: v8Oom,
      });

      expect(mocks.inspectMetadata).not.toHaveBeenCalled();

      // Comment-padded SVGs are sanitized up front, so the metadata read that
      // can hit the V8 allocation fault is inspectMetadata itself.
      mocks.inspectMetadata.mockRejectedValueOnce(v8Oom);
      await expect(
        invokeRoute(handler, [{ type: "file", filename: "padded.svg", content: paddedXmpSvg }]),
      ).rejects.toMatchObject({
        name: "DecoderOutOfMemoryError",
        statusCode: 503,
        code: "ENGINE_UNAVAILABLE",
        cause: v8Oom,
      });
      mocks.inspectMetadata.mockClear();

      const exifJpg = readFixture(fixtures.image.exifGps);
      const rasterReply = await invokeRoute(handler, [
        { type: "file", filename: "sample.jpg", content: exifJpg },
      ]);
      expect(rasterReply.statusCode).toBe(200);
      expect(mocks.inspectMetadata).toHaveBeenCalledTimes(1);

      mocks.inspectMetadata.mockClear();
      const nonOomMetaSpy = vi
        .spyOn(sharp.prototype, "metadata")
        .mockRejectedValueOnce(new Error("Input buffer contains unsupported image format"));
      try {
        const cliOnlyReply = await invokeRoute(handler, [
          { type: "file", filename: "sample.tga", content: exifJpg },
        ]);
        expect(cliOnlyReply.statusCode).toBe(200);
        expect(mocks.inspectMetadata).toHaveBeenCalledTimes(1);
      } finally {
        nonOomMetaSpy.mockRestore();
      }
    });
  });

  describe("POST /api/v1/tools/image/edit-metadata", () => {
    const handler = routes.get("/api/v1/tools/image/edit-metadata");

    it("sanitizes .svg inputs before storing output when no tags are modified", async () => {
      const reply = await invokeRoute(handler, [
        { type: "file", filename: "dirty.svg", content: DIRTY_SVG },
        { type: "field", fieldname: "settings", value: "{}" },
      ]);

      expect(reply.statusCode).toBe(200);
      expect(mocks.writeMetadata).not.toHaveBeenCalled();
      expect(mocks.putObject).toHaveBeenCalledTimes(1);
      const [, storedBuf] = mocks.putObject.mock.calls[0] as [string, Buffer];
      const storedXml = storedBuf.toString("utf-8");
      expect(storedXml).toContain("<svg");
      expect(storedXml).toContain("<rect");
      expect(storedXml).not.toContain("<script");
      expect(storedXml).not.toContain("alert(1)");
      expect(storedXml).not.toContain("169.254.169.254");
      expect(reply.payload).toMatchObject({
        originalSize: DIRTY_SVG.length,
        processedSize: storedBuf.length,
        previewUrl: undefined,
      });
    });

    it("decompresses and sanitizes .svgz inputs before passing to writeMetadata and storing output", async () => {
      const reply = await invokeRoute(handler, [
        { type: "file", filename: "icon.svgz", content: DIRTY_SVGZ },
        { type: "field", fieldname: "settings", value: JSON.stringify({ title: "Clean Icon" }) },
      ]);

      expect(reply.statusCode).toBe(200);
      expect(mocks.writeMetadata).toHaveBeenCalledTimes(1);
      const [passedBuf] = mocks.writeMetadata.mock.calls[0] as [Buffer, string, string[]];
      const passedXml = passedBuf.toString("utf-8");
      expect(passedXml.trimStart().startsWith("<svg")).toBe(true);
      expect(passedXml).not.toContain("<script");
      expect(passedXml).not.toContain("169.254.169.254");

      expect(mocks.putObject).toHaveBeenCalledTimes(1);
      const [, storedBuf] = mocks.putObject.mock.calls[0] as [string, Buffer];
      expect(storedBuf.toString("utf-8")).toBe(passedXml);
      expect(reply.payload).toMatchObject({
        originalSize: DIRTY_SVGZ.length,
        processedSize: storedBuf.length,
      });
    });

    it("returns 400 when .svgz decompression or SVG sanitization rejects", async () => {
      const badSvgzReply = await invokeRoute(handler, [
        { type: "file", filename: "bad.svgz", content: NOT_SVG_SVGZ },
        { type: "field", fieldname: "settings", value: "{}" },
      ]);
      expect(badSvgzReply.statusCode).toBe(400);
      expect(badSvgzReply.payload).toEqual({
        error: "SVGZ file does not contain valid SVG content after decompression",
      });

      const corruptSvgzReply = await invokeRoute(handler, [
        { type: "file", filename: "corrupt.svgz", content: CORRUPT_SVGZ },
        { type: "field", fieldname: "settings", value: "{}" },
      ]);
      expect(corruptSvgzReply.statusCode).toBe(400);

      const nonGzipSvgzReply = await invokeRoute(handler, [
        { type: "file", filename: "broken.svgz", content: NON_GZIP_SVGZ },
        { type: "field", fieldname: "settings", value: "{}" },
      ]);
      expect(nonGzipSvgzReply.statusCode).toBe(400);
      expect(nonGzipSvgzReply.payload).toEqual({
        error: "Invalid image: Unrecognized image format",
      });

      const overCapReply = await invokeRoute(handler, [
        { type: "file", filename: "too-many.svg", content: OVER_ELEMENT_SVG },
        { type: "field", fieldname: "settings", value: "{}" },
      ]);
      expect(overCapReply.statusCode).toBe(400);
      expect(overCapReply.payload).toEqual({
        error: "SVG exceeds maximum element count of 5000",
        code: "SVG_TOO_LARGE",
      });

      const prevMaxSvgMb = env.MAX_SVG_SIZE_MB;
      (env as { MAX_SVG_SIZE_MB: number }).MAX_SVG_SIZE_MB = 1;
      try {
        const overSizeReply = await invokeRoute(handler, [
          { type: "file", filename: "too-large.svgz", content: OVER_SIZE_SVGZ },
          { type: "field", fieldname: "settings", value: "{}" },
        ]);
        expect(overSizeReply.statusCode).toBe(400);
        expect(overSizeReply.payload).toEqual({
          error: "SVG exceeds maximum size of 1MB",
          code: "SVG_TOO_LARGE",
        });
      } finally {
        (env as { MAX_SVG_SIZE_MB: number }).MAX_SVG_SIZE_MB = prevMaxSvgMb;
      }

      mocks.decompressSvgz.mockImplementationOnce(() => {
        throw new RangeError("Cannot create a Buffer larger than 52428800");
      });
      const bombReply = await invokeRoute(handler, [
        { type: "file", filename: "bomb.svgz", content: DIRTY_SVGZ },
        { type: "field", fieldname: "settings", value: "{}" },
      ]);
      expect(bombReply.statusCode).toBe(400);
      expect(bombReply.payload).toEqual({
        error: "Cannot create a Buffer larger than 52428800",
      });

      expect(mocks.writeMetadata).not.toHaveBeenCalled();
      expect(mocks.putObject).not.toHaveBeenCalled();
    });

    it("rethrows unexpected faults from decompressSvgz or sanitizeSvg instead of returning 400 (#3530)", async () => {
      const sanitizeFault = new TypeError("unexpected sanitizer fault");
      mocks.sanitizeSvg.mockImplementationOnce(() => {
        throw sanitizeFault;
      });
      await expect(
        invokeRoute(handler, [
          { type: "file", filename: "dirty.svg", content: DIRTY_SVG },
          { type: "field", fieldname: "settings", value: "{}" },
        ]),
      ).rejects.toThrow(sanitizeFault);

      const decompressFault = new TypeError("unexpected gunzip fault");
      mocks.decompressSvgz.mockImplementationOnce(() => {
        throw decompressFault;
      });
      await expect(
        invokeRoute(handler, [
          { type: "file", filename: "icon.svgz", content: DIRTY_SVGZ },
          { type: "field", fieldname: "settings", value: "{}" },
        ]),
      ).rejects.toThrow(decompressFault);

      const v8Oom = new RangeError("Array buffer allocation failed");
      mocks.decompressSvgz.mockImplementationOnce(() => {
        throw v8Oom;
      });
      await expect(
        invokeRoute(handler, [
          { type: "file", filename: "icon.svgz", content: DIRTY_SVGZ },
          { type: "field", fieldname: "settings", value: "{}" },
        ]),
      ).rejects.toMatchObject({
        name: "DecoderOutOfMemoryError",
        statusCode: 503,
        code: "ENGINE_UNAVAILABLE",
        kind: "operational",
        cause: v8Oom,
      });

      mocks.sanitizeSvg.mockImplementationOnce(() => {
        throw v8Oom;
      });
      await expect(
        invokeRoute(handler, [
          { type: "file", filename: "dirty.svg", content: DIRTY_SVG },
          { type: "field", fieldname: "settings", value: "{}" },
        ]),
      ).rejects.toMatchObject({
        name: "DecoderOutOfMemoryError",
        statusCode: 503,
        code: "ENGINE_UNAVAILABLE",
        kind: "operational",
        cause: v8Oom,
      });

      expect(mocks.writeMetadata).not.toHaveBeenCalled();
      expect(mocks.putObject).not.toHaveBeenCalled();
    });

    it("sanitizes comment-padded SVGs disguised as .tga or .dng before writeMetadata and putObject, skips the 1x1 pixel probe, and propagates metadata OOM (#3855)", async () => {
      const paddedDirtySvg = Buffer.from(
        `<!-- ${"x".repeat(4500)} -->${DIRTY_SVG.toString("utf-8")}`,
        "utf-8",
      );

      for (const ext of ["tga", "dng"]) {
        mocks.writeMetadata.mockClear();
        mocks.putObject.mockClear();
        const resizeSpy = vi.spyOn(sharp.prototype, "resize");
        try {
          const reply = await invokeRoute(handler, [
            { type: "file", filename: `padded.${ext}`, content: paddedDirtySvg },
            {
              type: "field",
              fieldname: "settings",
              value: JSON.stringify({ title: "Sanitized SVG" }),
            },
          ]);
          expect(reply.statusCode).toBe(200);
          expect(resizeSpy).not.toHaveBeenCalled();
          expect(mocks.writeMetadata).toHaveBeenCalledTimes(1);
          const [passedBuf] = mocks.writeMetadata.mock.calls[0] as [Buffer, string, string[]];
          const passedXml = passedBuf.toString("utf-8");
          expect(passedXml).toContain("<svg");
          expect(passedXml).not.toContain("<script");
          expect(passedXml).not.toContain("169.254.169.254");

          // The sanitized output is stored as-is. It is an SVG, which browsers
          // render directly, so no preview.webp is generated for it.
          expect(mocks.putObject).toHaveBeenCalledTimes(1);
          const [, storedBuf] = mocks.putObject.mock.calls[0] as [string, Buffer];
          expect(storedBuf.toString("utf-8")).toBe(passedXml);
        } finally {
          resizeSpy.mockRestore();
        }
      }

      mocks.writeMetadata.mockClear();
      mocks.putObject.mockClear();
      const v8Oom = new RangeError("Array buffer allocation failed");
      const metaSpy = vi.spyOn(sharp.prototype, "metadata").mockRejectedValueOnce(v8Oom);
      try {
        await expect(
          invokeRoute(handler, [
            { type: "file", filename: "padded.tga", content: paddedDirtySvg },
            { type: "field", fieldname: "settings", value: "{}" },
          ]),
        ).rejects.toMatchObject({
          name: "DecoderOutOfMemoryError",
          statusCode: 503,
          code: "ENGINE_UNAVAILABLE",
          cause: v8Oom,
        });
      } finally {
        metaSpy.mockRestore();
      }

      const decompressFault = new TypeError("unexpected gunzip fault on disguised TGA");
      mocks.decompressSvgz.mockImplementationOnce(() => {
        throw decompressFault;
      });
      await expect(
        invokeRoute(handler, [
          { type: "file", filename: "padded.tga", content: paddedDirtySvg },
          { type: "field", fieldname: "settings", value: "{}" },
        ]),
      ).rejects.toThrow(decompressFault);

      mocks.decompressSvgz.mockImplementationOnce(() => {
        throw v8Oom;
      });
      await expect(
        invokeRoute(handler, [
          { type: "file", filename: "padded.dng", content: paddedDirtySvg },
          { type: "field", fieldname: "settings", value: "{}" },
        ]),
      ).rejects.toMatchObject({
        name: "DecoderOutOfMemoryError",
        statusCode: 503,
        code: "ENGINE_UNAVAILABLE",
        cause: v8Oom,
      });

      expect(mocks.writeMetadata).not.toHaveBeenCalled();
      expect(mocks.putObject).not.toHaveBeenCalled();
    });
  });

  describe("POST /api/v1/tools/image/strip-metadata/inspect", () => {
    const handler = routes.get("/api/v1/tools/image/strip-metadata/inspect");

    it("decompresses and sanitizes .svgz and .svg inputs before reading metadata without corrupting misnamed raster files", async () => {
      const svgzReply = await invokeRoute(handler, [
        { type: "file", filename: "icon.svgz", content: SCRIPT_LT_SVGZ },
      ]);
      expect(svgzReply.statusCode).toBe(200);
      expect(svgzReply.payload).toEqual({
        filename: "icon.svgz",
        fileSize: SCRIPT_LT_SVGZ.length,
      });

      const svgReply = await invokeRoute(handler, [
        { type: "file", filename: "icon.svg", content: SCRIPT_LT_SVG },
      ]);
      expect(svgReply.statusCode).toBe(200);
      expect(svgReply.payload).toEqual({
        filename: "icon.svg",
        fileSize: SCRIPT_LT_SVG.length,
      });

      const plainSvgzReply = await invokeRoute(handler, [
        { type: "file", filename: "plain.svgz", content: SCRIPT_LT_SVG },
      ]);
      expect(plainSvgzReply.statusCode).toBe(200);
      expect(plainSvgzReply.payload).toEqual({
        filename: "plain.svgz",
        fileSize: SCRIPT_LT_SVG.length,
      });

      const exifJpg = readFixture(fixtures.image.exifGps);
      const misnamedJpgReply = await invokeRoute(handler, [
        { type: "file", filename: "misnamed.svgz", content: exifJpg },
      ]);
      expect(misnamedJpgReply.statusCode).toBe(200);
      expect(misnamedJpgReply.payload).toMatchObject({
        filename: "misnamed.svgz",
        fileSize: exifJpg.length,
      });

      const dotfileReply = await invokeRoute(handler, [
        { type: "file", filename: ".svgz", content: NOT_SVG_SVGZ },
      ]);
      expect(dotfileReply.statusCode).toBe(422);
      expect(dotfileReply.payload).toMatchObject({
        error: "Failed to read image metadata",
      });
    });

    it("returns 400 when .svgz decompression or SVG sanitization rejects", async () => {
      const badSvgzReply = await invokeRoute(handler, [
        { type: "file", filename: "bad.svgz", content: NOT_SVG_SVGZ },
      ]);
      expect(badSvgzReply.statusCode).toBe(400);
      expect(badSvgzReply.payload).toEqual({
        error: "SVGZ file does not contain valid SVG content after decompression",
      });

      const corruptSvgzReply = await invokeRoute(handler, [
        { type: "file", filename: "corrupt.svgz", content: CORRUPT_SVGZ },
      ]);
      expect(corruptSvgzReply.statusCode).toBe(400);

      const nonGzipSvgzReply = await invokeRoute(handler, [
        { type: "file", filename: "broken.svgz", content: NON_GZIP_SVGZ },
      ]);
      expect(nonGzipSvgzReply.statusCode).toBe(400);
      expect(nonGzipSvgzReply.payload).toEqual({
        error: "Invalid SVGZ file",
      });

      const truncated1bSvgzReply = await invokeRoute(handler, [
        { type: "file", filename: "broken.SVGZ", content: TRUNCATED_1B_SVGZ },
      ]);
      expect(truncated1bSvgzReply.statusCode).toBe(400);
      expect(truncated1bSvgzReply.payload).toEqual({
        error: "Invalid SVGZ file",
      });

      const overCapReply = await invokeRoute(handler, [
        { type: "file", filename: "too-many.svg", content: OVER_ELEMENT_SVG },
      ]);
      expect(overCapReply.statusCode).toBe(400);
      expect(overCapReply.payload).toEqual({
        error: "SVG exceeds maximum element count of 5000",
        code: "SVG_TOO_LARGE",
      });

      const prevMaxSvgMb = env.MAX_SVG_SIZE_MB;
      (env as { MAX_SVG_SIZE_MB: number }).MAX_SVG_SIZE_MB = 1;
      try {
        const overSizeReply = await invokeRoute(handler, [
          { type: "file", filename: "too-large.svgz", content: OVER_SIZE_SVGZ },
        ]);
        expect(overSizeReply.statusCode).toBe(400);
        expect(overSizeReply.payload).toEqual({
          error: "SVG exceeds maximum size of 1MB",
          code: "SVG_TOO_LARGE",
        });
      } finally {
        (env as { MAX_SVG_SIZE_MB: number }).MAX_SVG_SIZE_MB = prevMaxSvgMb;
      }

      mocks.decompressSvgz.mockImplementationOnce(() => {
        throw new RangeError("Cannot create a Buffer larger than 52428800");
      });
      const bombReply = await invokeRoute(handler, [
        { type: "file", filename: "bomb.svgz", content: SCRIPT_LT_SVGZ },
      ]);
      expect(bombReply.statusCode).toBe(400);
      expect(bombReply.payload).toEqual({
        error: "Cannot create a Buffer larger than 52428800",
      });
    });

    it("rethrows unexpected faults from decompressSvgz or sanitizeSvg instead of returning 400 (#3530)", async () => {
      const sanitizeFault = new TypeError("unexpected sanitizer fault");
      mocks.sanitizeSvg.mockImplementationOnce(() => {
        throw sanitizeFault;
      });
      await expect(
        invokeRoute(handler, [{ type: "file", filename: "icon.svg", content: SCRIPT_LT_SVG }]),
      ).rejects.toThrow(sanitizeFault);

      const decompressFault = new TypeError("unexpected gunzip fault");
      mocks.decompressSvgz.mockImplementationOnce(() => {
        throw decompressFault;
      });
      await expect(
        invokeRoute(handler, [{ type: "file", filename: "icon.svgz", content: SCRIPT_LT_SVGZ }]),
      ).rejects.toThrow(decompressFault);

      const v8Oom = new RangeError("Array buffer allocation failed");
      mocks.decompressSvgz.mockImplementationOnce(() => {
        throw v8Oom;
      });
      await expect(
        invokeRoute(handler, [{ type: "file", filename: "icon.svgz", content: SCRIPT_LT_SVGZ }]),
      ).rejects.toMatchObject({
        name: "DecoderOutOfMemoryError",
        statusCode: 503,
        code: "ENGINE_UNAVAILABLE",
        kind: "operational",
        cause: v8Oom,
      });

      mocks.sanitizeSvg.mockImplementationOnce(() => {
        throw v8Oom;
      });
      await expect(
        invokeRoute(handler, [{ type: "file", filename: "icon.svg", content: SCRIPT_LT_SVG }]),
      ).rejects.toMatchObject({
        name: "DecoderOutOfMemoryError",
        statusCode: 503,
        code: "ENGINE_UNAVAILABLE",
        kind: "operational",
        cause: v8Oom,
      });
    });

    it("rethrows DecoderOutOfMemoryError when sharp.prototype.metadata hits a V8 or libheif allocation failure on raster or SVG input (#3727)", async () => {
      const exifJpg = readFixture(fixtures.image.exifGps);
      const v8Oom = new RangeError("Array buffer allocation failed");
      const heifOom = new Error(
        "heif: Memory allocation error: Unspecified: Allocating 4147215 bytes failed",
      );
      const heifSecurityLimit = new Error(
        "heif: Memory allocation error: Security limit exceeded: Allocating 2147483648 bytes exceeds the security limit of 536870912 bytes",
      );
      const nonOomRangeError = new RangeError("Invalid count value");
      const metaSpy = vi
        .spyOn(sharp.prototype, "metadata")
        .mockRejectedValueOnce(v8Oom)
        .mockRejectedValueOnce(heifOom)
        .mockRejectedValueOnce(v8Oom)
        .mockRejectedValueOnce(heifSecurityLimit)
        .mockRejectedValueOnce(nonOomRangeError)
        .mockRejectedValueOnce(new Error("Input buffer contains unsupported image format"));
      try {
        await expect(
          invokeRoute(handler, [{ type: "file", filename: "sample.jpg", content: exifJpg }]),
        ).rejects.toMatchObject({
          name: "DecoderOutOfMemoryError",
          statusCode: 503,
          code: "ENGINE_UNAVAILABLE",
          cause: v8Oom,
        });

        await expect(
          invokeRoute(handler, [{ type: "file", filename: "sample.avif", content: exifJpg }]),
        ).rejects.toMatchObject({
          name: "DecoderOutOfMemoryError",
          statusCode: 503,
          code: "ENGINE_UNAVAILABLE",
          cause: heifOom,
        });

        await expect(
          invokeRoute(handler, [{ type: "file", filename: "icon.svg", content: SCRIPT_LT_SVG }]),
        ).rejects.toMatchObject({
          name: "DecoderOutOfMemoryError",
          statusCode: 503,
          code: "ENGINE_UNAVAILABLE",
          cause: v8Oom,
        });

        const securityLimitReply = await invokeRoute(handler, [
          { type: "file", filename: "sample.avif", content: exifJpg },
        ]);
        expect(securityLimitReply.statusCode).toBe(422);
        expect(securityLimitReply.payload).toEqual({
          error: "Failed to read image metadata",
          details: heifSecurityLimit.message,
        });

        const rangeErrorReply = await invokeRoute(handler, [
          { type: "file", filename: "sample.jpg", content: exifJpg },
        ]);
        expect(rangeErrorReply.statusCode).toBe(422);
        expect(rangeErrorReply.payload).toEqual({
          error: "Failed to read image metadata",
          details: "Invalid count value",
        });

        const nonOomReply = await invokeRoute(handler, [
          { type: "file", filename: "sample.jpg", content: exifJpg },
        ]);
        expect(nonOomReply.statusCode).toBe(422);
        expect(nonOomReply.payload).toEqual({
          error: "Failed to read image metadata",
          details: "Input buffer contains unsupported image format",
        });
      } finally {
        metaSpy.mockRestore();
      }
    });

    it("rethrows DecoderOutOfMemoryError when EXIF, ICC, or XMP parsing hits a V8 buffer allocation RangeError (#3835)", async () => {
      const exifJpg = readFixture(fixtures.image.exifGps);
      const v8Oom = new RangeError("Array buffer allocation failed");

      // Build a minimal ICC profile with an mluc description tag so parseIccProfile
      // executes Buffer.alloc(raw.length) at line 90.
      const mlucIcc = Buffer.alloc(180);
      mlucIcc.writeUInt32BE(1, 128);
      mlucIcc.write("desc", 132, "ascii");
      mlucIcc.writeUInt32BE(144, 136);
      mlucIcc.writeUInt32BE(36, 140);
      mlucIcc.write("mluc", 144, "ascii");
      mlucIcc.writeUInt32BE(1, 152);
      mlucIcc.writeUInt32BE(8, 160);
      mlucIcc.writeUInt32BE(28, 164);
      Buffer.from([0x00, 0x73, 0x00, 0x52, 0x00, 0x47, 0x00, 0x42]).copy(mlucIcc, 172);

      const exifOomBuf = Buffer.from("Exif\0\0MM\0*", "ascii");
      vi.spyOn(exifOomBuf, "toString").mockImplementationOnce(() => {
        throw v8Oom;
      });

      const xmpOomBuf = Buffer.from('<rdf:Description dc:title="Test"/>', "utf-8");
      vi.spyOn(xmpOomBuf, "toString").mockImplementationOnce(() => {
        throw v8Oom;
      });

      const exifCorruptBuf = {
        get length(): number {
          throw new RangeError("Invalid array length");
        },
      } as unknown as Buffer;

      const iccCorruptBuf = Buffer.from(mlucIcc);
      vi.spyOn(iccCorruptBuf, "readUInt32BE").mockImplementationOnce(() => {
        throw new RangeError("Index out of range");
      });

      const xmpCorruptBuf = Buffer.from('<rdf:Description dc:title="Test"/>', "utf-8");
      vi.spyOn(xmpCorruptBuf, "toString").mockImplementationOnce(() => {
        throw new RangeError("Invalid string length");
      });

      let allocSpy: { mockRestore(): void } | undefined;
      const metaSpy = vi
        .spyOn(sharp.prototype, "metadata")
        .mockResolvedValueOnce({ exif: exifOomBuf } as Metadata)
        .mockImplementationOnce(async () => {
          allocSpy = vi.spyOn(Buffer, "alloc").mockImplementationOnce(() => {
            throw v8Oom;
          });
          return { icc: mlucIcc } as Metadata;
        })
        .mockResolvedValueOnce({ xmp: xmpOomBuf } as Metadata)
        .mockResolvedValueOnce({
          exif: exifCorruptBuf,
          icc: iccCorruptBuf,
          xmp: xmpCorruptBuf,
        } as Metadata);

      try {
        await expect(
          invokeRoute(handler, [{ type: "file", filename: "sample.jpg", content: exifJpg }]),
        ).rejects.toMatchObject({
          name: "DecoderOutOfMemoryError",
          statusCode: 503,
          code: "ENGINE_UNAVAILABLE",
          cause: v8Oom,
        });

        await expect(
          invokeRoute(handler, [{ type: "file", filename: "sample.jpg", content: exifJpg }]),
        ).rejects.toMatchObject({
          name: "DecoderOutOfMemoryError",
          statusCode: 503,
          code: "ENGINE_UNAVAILABLE",
          cause: v8Oom,
        });

        await expect(
          invokeRoute(handler, [{ type: "file", filename: "sample.jpg", content: exifJpg }]),
        ).rejects.toMatchObject({
          name: "DecoderOutOfMemoryError",
          statusCode: 503,
          code: "ENGINE_UNAVAILABLE",
          cause: v8Oom,
        });

        const fallbackReply = await invokeRoute(handler, [
          { type: "file", filename: "sample.jpg", content: exifJpg },
        ]);
        expect(fallbackReply.statusCode).toBe(200);
        expect(fallbackReply.payload).toEqual({
          filename: "sample.jpg",
          fileSize: exifJpg.length,
          exif: null,
          exifError: "Failed to parse EXIF data",
          icc: null,
          xmp: null,
        });
      } finally {
        allocSpy?.mockRestore();
        metaSpy.mockRestore();
      }
    });

    it("returns exif: null and exifError when JPEG APP1 EXIF segment has corrupt TIFF header bytes (#3783)", async () => {
      const baseJpeg = await sharp({
        create: { width: 8, height: 8, channels: 3, background: { r: 10, g: 20, b: 30 } },
      })
        .jpeg()
        .toBuffer();
      const exifPayload = Buffer.from("Exif\0\0corrupt-tiff-header", "ascii");
      const app1Len = Buffer.alloc(2);
      app1Len.writeUInt16BE(exifPayload.length + 2, 0);
      const app1Segment = Buffer.concat([Buffer.from([0xff, 0xe1]), app1Len, exifPayload]);
      const corruptExifJpeg = Buffer.concat([
        baseJpeg.subarray(0, 2),
        app1Segment,
        baseJpeg.subarray(2),
      ]);

      const reply = await invokeRoute(handler, [
        { type: "file", filename: "corrupt-exif.jpg", content: corruptExifJpeg },
      ]);
      expect(reply.statusCode).toBe(200);
      expect(reply.payload).toEqual({
        filename: "corrupt-exif.jpg",
        fileSize: corruptExifJpeg.length,
        exif: null,
        exifError: "Failed to parse EXIF data",
      });
    });

    it("returns exif: null and exifError when JPEG APP1 EXIF segment has a truncated IFD table (#3882)", async () => {
      const baseJpeg = await sharp({
        create: { width: 8, height: 8, channels: 3, background: { r: 10, g: 20, b: 30 } },
      })
        .jpeg()
        .toBuffer();
      const exifPayload = Buffer.from("4578696600004d4d002a000010000000", "hex");
      const app1Len = Buffer.alloc(2);
      app1Len.writeUInt16BE(exifPayload.length + 2, 0);
      const app1Segment = Buffer.concat([Buffer.from([0xff, 0xe1]), app1Len, exifPayload]);
      const truncatedIfdJpeg = Buffer.concat([
        baseJpeg.subarray(0, 2),
        app1Segment,
        baseJpeg.subarray(2),
      ]);

      const reply = await invokeRoute(handler, [
        { type: "file", filename: "truncated-ifd.jpg", content: truncatedIfdJpeg },
      ]);
      expect(reply.statusCode).toBe(200);
      expect(reply.payload).toEqual({
        filename: "truncated-ifd.jpg",
        fileSize: truncatedIfdJpeg.length,
        exif: null,
        exifError: "Failed to parse EXIF data",
      });
    });

    it("sanitizes comment-padded SVGs (> 4KB leading comment) uploaded as .svg, .apng, .tga, or .dng before metadata extraction, returns 400 on client SVG errors, and rethrows unexpected or OOM faults (#3855)", async () => {
      const paddedDirtySvg = Buffer.from(
        `<!-- ${"x".repeat(4500)} -->${DIRTY_SVG.toString("utf-8")}`,
        "utf-8",
      );
      const paddedOverCapSvg = Buffer.from(
        `<!-- ${"x".repeat(4500)} -->${OVER_ELEMENT_SVG.toString("utf-8")}`,
        "utf-8",
      );

      for (const ext of ["svg", "apng", "tga", "dng"]) {
        const sanitizedInputs: Buffer[] = [];
        mocks.sanitizeSvg.mockImplementationOnce((buf: Buffer) => {
          sanitizedInputs.push(buf);
          return Buffer.from(
            '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="80"><rect width="100" height="80" fill="red"/></svg>',
            "utf-8",
          );
        });
        const reply = await invokeRoute(handler, [
          { type: "file", filename: `padded.${ext}`, content: paddedDirtySvg },
        ]);
        expect(reply.statusCode).toBe(200);
        expect(sanitizedInputs).toHaveLength(1);
        expect(sanitizedInputs[0]?.toString("utf-8")).toContain("169.254.169.254");
        expect(reply.payload).toEqual({
          filename: `padded.${ext}`,
          fileSize: paddedDirtySvg.length,
        });
      }

      const paddedXmpSvg = Buffer.from(
        `<!-- ${"x".repeat(4500)} -->${XMP_SVG.toString("utf-8")}`,
        "utf-8",
      );
      const xmpReply = await invokeRoute(handler, [
        { type: "file", filename: "padded-xmp.svg", content: paddedXmpSvg },
      ]);
      expect(xmpReply.statusCode).toBe(200);
      expect(xmpReply.payload).toMatchObject({
        filename: "padded-xmp.svg",
        fileSize: paddedXmpSvg.length,
      });

      for (const ext of ["svg", "apng", "tga", "dng"]) {
        const overCapReply = await invokeRoute(handler, [
          { type: "file", filename: `padded-over.${ext}`, content: paddedOverCapSvg },
        ]);
        expect(overCapReply.statusCode).toBe(400);
        expect(overCapReply.payload).toEqual({
          error: "SVG exceeds maximum element count of 5000",
          code: "SVG_TOO_LARGE",
        });
      }

      const sanitizeFault = new TypeError("unexpected sanitizer fault on padded SVG");
      mocks.sanitizeSvg.mockImplementationOnce(() => {
        throw sanitizeFault;
      });
      await expect(
        invokeRoute(handler, [{ type: "file", filename: "padded.svg", content: paddedDirtySvg }]),
      ).rejects.toThrow(sanitizeFault);

      const decompressFault = new TypeError("unexpected gunzip fault on padded SVG");
      mocks.decompressSvgz.mockImplementationOnce(() => {
        throw decompressFault;
      });
      await expect(
        invokeRoute(handler, [{ type: "file", filename: "padded.apng", content: paddedDirtySvg }]),
      ).rejects.toThrow(decompressFault);

      const v8Oom = new RangeError("Array buffer allocation failed");
      mocks.sanitizeSvg.mockImplementationOnce(() => {
        throw v8Oom;
      });
      await expect(
        invokeRoute(handler, [{ type: "file", filename: "padded.svg", content: paddedDirtySvg }]),
      ).rejects.toMatchObject({
        name: "DecoderOutOfMemoryError",
        statusCode: 503,
        code: "ENGINE_UNAVAILABLE",
        kind: "operational",
        cause: v8Oom,
      });

      const paddedEntitySvg = Buffer.from(
        `<!-- ${"x".repeat(4500)} --><!DOCTYPE svg [ <!ENTITY foo "bar"> ]><svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><text>&foo;</text></svg>`,
        "utf-8",
      );
      const strippedEntityReply = await invokeRoute(handler, [
        { type: "file", filename: "padded-entity.svg", content: paddedEntitySvg },
      ]);
      expect(strippedEntityReply.statusCode).toBe(422);
      expect(strippedEntityReply.payload).toMatchObject({
        error: "Failed to read image metadata",
      });

      const origMeta = sharp.prototype.metadata;
      let metaCalls = 0;
      // A comment-padded SVG is sanitized before any probe, so its one metadata
      // read is the post-sanitize read.
      const postSanitizeMetaSpy = vi
        .spyOn(sharp.prototype, "metadata")
        .mockImplementation(function (this: Sharp) {
          metaCalls++;
          if (metaCalls === 1) {
            return Promise.reject(v8Oom);
          }
          return origMeta.call(this);
        });
      try {
        await expect(
          invokeRoute(handler, [{ type: "file", filename: "padded.svg", content: paddedDirtySvg }]),
        ).rejects.toMatchObject({
          name: "DecoderOutOfMemoryError",
          statusCode: 503,
          code: "ENGINE_UNAVAILABLE",
          cause: v8Oom,
        });
      } finally {
        postSanitizeMetaSpy.mockRestore();
      }
    });
  });

  describe("POST /api/v1/tools/image/info", () => {
    const handler = routes.get("/api/v1/tools/image/info");

    it("decompresses and sanitizes .svgz and .svg inputs before reading image info", async () => {
      const svgzReply = await invokeRoute(handler, [
        { type: "file", filename: "icon.svgz", content: SCRIPT_LT_SVGZ },
      ]);
      expect(svgzReply.statusCode).toBe(200);
      expect(svgzReply.payload).toMatchObject({
        filename: "icon.svgz",
        fileSize: SCRIPT_LT_SVGZ.length,
        width: 100,
        height: 80,
        format: "svg",
      });

      const svgReply = await invokeRoute(handler, [
        { type: "file", filename: "icon.svg", content: SCRIPT_LT_SVG },
      ]);
      expect(svgReply.statusCode).toBe(200);
      expect(svgReply.payload).toMatchObject({
        filename: "icon.svg",
        fileSize: SCRIPT_LT_SVG.length,
        width: 100,
        height: 80,
        format: "svg",
      });

      const plainSvgzReply = await invokeRoute(handler, [
        { type: "file", filename: "plain.svgz", content: SCRIPT_LT_SVG },
      ]);
      expect(plainSvgzReply.statusCode).toBe(200);
      expect(plainSvgzReply.payload).toMatchObject({
        filename: "plain.svgz",
        fileSize: SCRIPT_LT_SVG.length,
        width: 100,
        height: 80,
        format: "svg",
      });

      const exifJpg = readFixture(fixtures.image.exifGps);
      const misnamedJpgReply = await invokeRoute(handler, [
        { type: "file", filename: "misnamed.svgz", content: exifJpg },
      ]);
      expect(misnamedJpgReply.statusCode).toBe(200);
      expect(misnamedJpgReply.payload).toMatchObject({
        filename: "misnamed.svgz",
        fileSize: exifJpg.length,
        format: "jpeg",
      });

      const brokenXmlSvg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><unclosed>');
      const brokenXmlReply = await invokeRoute(handler, [
        { type: "file", filename: "broken.svg", content: brokenXmlSvg },
      ]);
      expect(brokenXmlReply.statusCode).toBe(422);
      expect(brokenXmlReply.payload).toMatchObject({
        error: "Failed to read image metadata",
      });
    });

    it("returns 400 when .svgz decompression or SVG sanitization rejects", async () => {
      const badSvgzReply = await invokeRoute(handler, [
        { type: "file", filename: "bad.svgz", content: NOT_SVG_SVGZ },
      ]);
      expect(badSvgzReply.statusCode).toBe(400);
      expect(badSvgzReply.payload).toEqual({
        error: "SVGZ file does not contain valid SVG content after decompression",
      });

      const corruptSvgzReply = await invokeRoute(handler, [
        { type: "file", filename: "corrupt.svgz", content: CORRUPT_SVGZ },
      ]);
      expect(corruptSvgzReply.statusCode).toBe(400);

      const nonGzipSvgzReply = await invokeRoute(handler, [
        { type: "file", filename: "broken.svgz", content: NON_GZIP_SVGZ },
      ]);
      expect(nonGzipSvgzReply.statusCode).toBe(400);
      expect(nonGzipSvgzReply.payload).toEqual({
        error: "Invalid SVGZ file",
      });

      const truncated1bSvgzReply = await invokeRoute(handler, [
        { type: "file", filename: "broken.SVGZ", content: TRUNCATED_1B_SVGZ },
      ]);
      expect(truncated1bSvgzReply.statusCode).toBe(400);
      expect(truncated1bSvgzReply.payload).toEqual({
        error: "Invalid SVGZ file",
      });

      const overCapReply = await invokeRoute(handler, [
        { type: "file", filename: "too-many.svg", content: OVER_ELEMENT_SVG },
      ]);
      expect(overCapReply.statusCode).toBe(400);
      expect(overCapReply.payload).toEqual({
        error: "SVG exceeds maximum element count of 5000",
        code: "SVG_TOO_LARGE",
      });

      const prevMaxSvgMb = env.MAX_SVG_SIZE_MB;
      (env as { MAX_SVG_SIZE_MB: number }).MAX_SVG_SIZE_MB = 1;
      try {
        const overSizeReply = await invokeRoute(handler, [
          { type: "file", filename: "too-large.svgz", content: OVER_SIZE_SVGZ },
        ]);
        expect(overSizeReply.statusCode).toBe(400);
        expect(overSizeReply.payload).toEqual({
          error: "SVG exceeds maximum size of 1MB",
          code: "SVG_TOO_LARGE",
        });
      } finally {
        (env as { MAX_SVG_SIZE_MB: number }).MAX_SVG_SIZE_MB = prevMaxSvgMb;
      }

      mocks.decompressSvgz.mockImplementationOnce(() => {
        throw new RangeError("Cannot create a Buffer larger than 52428800");
      });
      const bombReply = await invokeRoute(handler, [
        { type: "file", filename: "bomb.svgz", content: SCRIPT_LT_SVGZ },
      ]);
      expect(bombReply.statusCode).toBe(400);
      expect(bombReply.payload).toEqual({
        error: "Cannot create a Buffer larger than 52428800",
      });
    });

    it("rethrows unexpected faults from decompressSvgz or sanitizeSvg instead of returning 400 or 422 (#3530)", async () => {
      const sanitizeFault = new TypeError("unexpected sanitizer fault");
      mocks.sanitizeSvg.mockImplementationOnce(() => {
        throw sanitizeFault;
      });
      await expect(
        invokeRoute(handler, [{ type: "file", filename: "icon.svg", content: SCRIPT_LT_SVG }]),
      ).rejects.toThrow(sanitizeFault);

      const decompressFault = new TypeError("unexpected gunzip fault");
      mocks.decompressSvgz.mockImplementationOnce(() => {
        throw decompressFault;
      });
      await expect(
        invokeRoute(handler, [{ type: "file", filename: "icon.svgz", content: SCRIPT_LT_SVGZ }]),
      ).rejects.toThrow(decompressFault);

      const v8Oom = new RangeError("Array buffer allocation failed");
      mocks.decompressSvgz.mockImplementationOnce(() => {
        throw v8Oom;
      });
      await expect(
        invokeRoute(handler, [{ type: "file", filename: "icon.svgz", content: SCRIPT_LT_SVGZ }]),
      ).rejects.toMatchObject({
        name: "DecoderOutOfMemoryError",
        statusCode: 503,
        code: "ENGINE_UNAVAILABLE",
        kind: "operational",
        cause: v8Oom,
      });

      mocks.sanitizeSvg.mockImplementationOnce(() => {
        throw v8Oom;
      });
      await expect(
        invokeRoute(handler, [{ type: "file", filename: "icon.svg", content: SCRIPT_LT_SVG }]),
      ).rejects.toMatchObject({
        name: "DecoderOutOfMemoryError",
        statusCode: 503,
        code: "ENGINE_UNAVAILABLE",
        kind: "operational",
        cause: v8Oom,
      });
    });

    it("propagates DecoderOutOfMemoryError when validateImageBuffer hits a V8 allocation RangeError (#3717)", async () => {
      const exifJpg = readFixture(fixtures.image.exifGps);
      const oom = () => new RangeError("Array buffer allocation failed");
      const metaSpy = vi
        .spyOn(sharp.prototype, "metadata")
        .mockRejectedValueOnce(oom())
        .mockRejectedValueOnce(oom())
        .mockRejectedValueOnce(oom())
        .mockRejectedValueOnce(oom())
        .mockRejectedValueOnce(oom());
      try {
        await expect(
          invokeRoute(routes.get("/api/v1/tools/image/edit-metadata"), [
            { type: "file", filename: "sample.jpg", content: exifJpg },
            { type: "field", fieldname: "settings", value: "{}" },
          ]),
        ).rejects.toBeInstanceOf(DecoderOutOfMemoryError);

        await expect(
          invokeRoute(routes.get("/api/v1/tools/image/edit-metadata/inspect"), [
            { type: "file", filename: "misnamed.svgz", content: exifJpg },
          ]),
        ).rejects.toBeInstanceOf(DecoderOutOfMemoryError);

        await expect(
          invokeRoute(routes.get("/api/v1/tools/image/strip-metadata/inspect"), [
            { type: "file", filename: "misnamed.svgz", content: exifJpg },
          ]),
        ).rejects.toBeInstanceOf(DecoderOutOfMemoryError);

        await expect(
          invokeRoute(handler, [{ type: "file", filename: "sample.jpg", content: exifJpg }]),
        ).rejects.toBeInstanceOf(DecoderOutOfMemoryError);
        expect(metaSpy).toHaveBeenCalledTimes(4);

        await expect(
          invokeRoute(handler, [{ type: "file", filename: "misnamed.svgz", content: exifJpg }]),
        ).rejects.toBeInstanceOf(DecoderOutOfMemoryError);
        expect(metaSpy).toHaveBeenCalledTimes(5);
      } finally {
        metaSpy.mockRestore();
      }
    });

    it("propagates DecoderOutOfMemoryError when sharp metadata() or stats() hits an in-process libheif allocation failure in /api/v1/tools/image/info (#3837)", async () => {
      const exifJpg = readFixture(fixtures.image.exifGps);
      const heifOom = new Error(
        "heif: Memory allocation error: Unspecified: Allocating 4147215 bytes failed",
      );
      const statsSpy = vi.spyOn(sharp.prototype, "stats").mockRejectedValueOnce(heifOom);
      try {
        await expect(
          invokeRoute(handler, [{ type: "file", filename: "sample.avif", content: exifJpg }]),
        ).rejects.toMatchObject({
          name: "DecoderOutOfMemoryError",
          statusCode: 503,
          code: "ENGINE_UNAVAILABLE",
          cause: heifOom,
        });
      } finally {
        statsSpy.mockRestore();
      }

      const origMetadata = sharp.prototype.metadata;
      let metaCalls = 0;
      const metaSpy = vi.spyOn(sharp.prototype, "metadata").mockImplementation(function (
        this: Sharp,
      ) {
        metaCalls++;
        // Call 1 is validateImageBuffer; call 2 is info.ts's direct sharp(fileBuffer).metadata() probe.
        if (metaCalls === 2) {
          return Promise.reject(heifOom);
        }
        return origMetadata.call(this);
      });
      try {
        await expect(
          invokeRoute(handler, [{ type: "file", filename: "sample.avif", content: exifJpg }]),
        ).rejects.toMatchObject({
          name: "DecoderOutOfMemoryError",
          statusCode: 503,
          code: "ENGINE_UNAVAILABLE",
          cause: heifOom,
        });
      } finally {
        metaSpy.mockRestore();
      }
    });
  });

  describe("custom SVG tool routes rethrow unexpected sanitizer faults while returning 400/batch-skip on client SVG errors (#3580)", () => {
    it.each([
      {
        name: "POST /api/v1/tools/image/svg-to-raster",
        url: "/api/v1/tools/image/svg-to-raster",
        makeParts: (filename: string, content: Buffer) => [
          { type: "file" as const, filename, content },
          { type: "field" as const, fieldname: "settings", value: "{}" },
        ],
      },
      {
        name: "POST /api/v1/tools/image/stitch",
        url: "/api/v1/tools/image/stitch",
        makeParts: (filename: string, content: Buffer) => [
          { type: "file" as const, filename, content },
          { type: "file" as const, filename: "second.svg", content: DIRTY_SVG },
          { type: "field" as const, fieldname: "settings", value: "{}" },
        ],
      },
      {
        name: "POST /api/v1/tools/image/barcode-read",
        url: "/api/v1/tools/image/barcode-read",
        makeParts: (filename: string, content: Buffer) => [
          { type: "file" as const, filename, content },
          { type: "field" as const, fieldname: "settings", value: "{}" },
        ],
      },
      {
        name: "POST /api/v1/tools/image/split",
        url: "/api/v1/tools/image/split",
        makeParts: (filename: string, content: Buffer) => [
          { type: "file" as const, filename, content },
          { type: "field" as const, fieldname: "settings", value: "{}" },
        ],
      },
      {
        name: "POST /api/v1/tools/image/meme-generator",
        url: "/api/v1/tools/image/meme-generator",
        makeParts: (filename: string, content: Buffer) => [
          { type: "file" as const, filename, content },
          { type: "field" as const, fieldname: "settings", value: "{}" },
        ],
      },
      {
        name: "POST /api/v1/tools/image/color-palette",
        url: "/api/v1/tools/image/color-palette",
        makeParts: (filename: string, content: Buffer) => [
          { type: "file" as const, filename, content },
          { type: "field" as const, fieldname: "settings", value: "{}" },
        ],
      },
      {
        name: "POST /api/v1/tools/image/collage",
        url: "/api/v1/tools/image/collage",
        makeParts: (filename: string, content: Buffer) => [
          { type: "file" as const, filename, content },
          { type: "file" as const, filename: "second.svg", content: DIRTY_SVG },
          { type: "field" as const, fieldname: "settings", value: "{}" },
        ],
      },
      {
        name: "POST /api/v1/tools/image/image-to-pdf",
        url: "/api/v1/tools/image/image-to-pdf",
        makeParts: (filename: string, content: Buffer) => [
          { type: "file" as const, filename, content },
          { type: "file" as const, filename: "second.svg", content: DIRTY_SVG },
          { type: "field" as const, fieldname: "settings", value: "{}" },
        ],
      },
      {
        name: "POST /api/v1/tools/image/favicon",
        url: "/api/v1/tools/image/favicon",
        makeParts: (filename: string, content: Buffer) => [
          { type: "file" as const, filename, content },
          { type: "field" as const, fieldname: "settings", value: "{}" },
        ],
      },
    ])(
      "$name returns 400 on client SVG/SVGZ errors and rethrows unexpected TypeError faults (#3580)",
      async ({ url, makeParts }) => {
        const routeHandler = routes.get(url);

        const overCapReply = await invokeRoute(
          routeHandler,
          makeParts("too-many.svg", OVER_ELEMENT_SVG),
        );
        expect(overCapReply.statusCode).toBe(400);
        expect((overCapReply.payload as { error?: string })?.error).toContain(
          "SVG exceeds maximum element count of 5000",
        );

        const nonSvgReply = await invokeRoute(routeHandler, makeParts("bad.svgz", NOT_SVG_SVGZ));
        expect(nonSvgReply.statusCode).toBe(400);
        expect((nonSvgReply.payload as { error?: string })?.error).toContain(
          "SVGZ file does not contain valid SVG content after decompression",
        );

        const sanitizeFault = new TypeError("unexpected sanitizer fault");
        mocks.sanitizeSvg.mockImplementationOnce(() => {
          throw sanitizeFault;
        });
        await expect(invokeRoute(routeHandler, makeParts("icon.svg", DIRTY_SVG))).rejects.toThrow(
          sanitizeFault,
        );

        const decompressFault = new TypeError("unexpected gunzip fault");
        mocks.decompressSvgz.mockImplementationOnce(() => {
          throw decompressFault;
        });
        await expect(invokeRoute(routeHandler, makeParts("icon.svgz", DIRTY_SVGZ))).rejects.toThrow(
          decompressFault,
        );

        const v8Oom = new RangeError("Array buffer allocation failed");
        mocks.decompressSvgz.mockImplementationOnce(() => {
          throw v8Oom;
        });
        await expect(
          invokeRoute(routeHandler, makeParts("icon.svgz", DIRTY_SVGZ)),
        ).rejects.toMatchObject({
          name: "DecoderOutOfMemoryError",
          statusCode: 503,
          code: "ENGINE_UNAVAILABLE",
          kind: "operational",
          cause: v8Oom,
        });

        mocks.sanitizeSvg.mockImplementationOnce(() => {
          throw v8Oom;
        });
        await expect(
          invokeRoute(routeHandler, makeParts("icon.svg", DIRTY_SVG)),
        ).rejects.toMatchObject({
          name: "DecoderOutOfMemoryError",
          statusCode: 503,
          code: "ENGINE_UNAVAILABLE",
          kind: "operational",
          cause: v8Oom,
        });

        expect(mocks.putObject).not.toHaveBeenCalled();
      },
    );

    it("POST /api/v1/tools/image/svg-to-raster/batch records per-file errors on client SVG/SVGZ rejections and settles failBatchJob before rethrowing unexpected TypeError faults (#3580)", async () => {
      const batchHandler = routes.get("/api/v1/tools/image/svg-to-raster/batch");

      const clientFailReply = await invokeRoute(batchHandler, [
        { type: "file", filename: "bad.svgz", content: NOT_SVG_SVGZ },
        { type: "file", filename: "too-many.svg", content: OVER_ELEMENT_SVG },
        { type: "field", fieldname: "settings", value: "{}" },
      ]);
      expect(clientFailReply.statusCode).toBe(422);
      expect(clientFailReply.payload).toMatchObject({
        error: "All files failed processing",
        errors: [
          {
            filename: "bad.svgz",
            error: "SVGZ file does not contain valid SVG content after decompression",
          },
          {
            filename: "too-many.svg",
            error: "SVG exceeds maximum element count of 5000",
            code: "SVG_TOO_LARGE",
          },
        ],
      });

      mocks.failBatchJob.mockClear();
      const sanitizeFault = new TypeError("unexpected sanitizer fault");
      mocks.sanitizeSvg.mockImplementationOnce(() => {
        throw sanitizeFault;
      });
      await expect(
        invokeRoute(batchHandler, [
          { type: "file", filename: "icon.svg", content: SCRIPT_LT_SVG },
          { type: "field", fieldname: "settings", value: "{}" },
        ]),
      ).rejects.toThrow(sanitizeFault);
      expect(mocks.failBatchJob).toHaveBeenCalledWith(
        expect.objectContaining({
          totalFiles: 1,
          completedFiles: 1,
          failedFiles: 1,
          message: "Internal server error",
          errors: [{ filename: "", error: "Internal server error" }],
        }),
      );

      mocks.failBatchJob.mockClear();
      const decompressFault = new TypeError("unexpected gunzip fault");
      mocks.decompressSvgz.mockImplementationOnce(() => {
        throw decompressFault;
      });
      await expect(
        invokeRoute(batchHandler, [
          { type: "file", filename: "icon.svgz", content: SCRIPT_LT_SVGZ },
          { type: "field", fieldname: "settings", value: "{}" },
        ]),
      ).rejects.toThrow(decompressFault);
      expect(mocks.failBatchJob).toHaveBeenCalledWith(
        expect.objectContaining({
          totalFiles: 1,
          completedFiles: 1,
          failedFiles: 1,
          message: "Internal server error",
          errors: [{ filename: "", error: "Internal server error" }],
        }),
      );

      const oomMessage =
        "The image decoder ran out of memory decoding this image, or was killed. The image may need more memory than this server has.";
      const v8Oom = new RangeError("Array buffer allocation failed");
      mocks.failBatchJob.mockClear();
      mocks.decompressSvgz.mockImplementationOnce(() => {
        throw v8Oom;
      });
      const decompressOomReply = await invokeRoute(batchHandler, [
        { type: "file", filename: "icon.svgz", content: SCRIPT_LT_SVGZ },
        { type: "field", fieldname: "settings", value: "{}" },
      ]);
      expect(decompressOomReply.statusCode).toBe(503);
      expect(decompressOomReply.payload).toEqual({
        error: oomMessage,
        code: "ENGINE_UNAVAILABLE",
        errors: [
          {
            filename: "icon.svgz",
            error: oomMessage,
            code: "ENGINE_UNAVAILABLE",
          },
        ],
      });
      expect(mocks.failBatchJob).toHaveBeenCalledWith(
        expect.objectContaining({
          totalFiles: 1,
          completedFiles: 1,
          failedFiles: 1,
          message: oomMessage,
          code: "ENGINE_UNAVAILABLE",
          errors: [
            {
              filename: "icon.svgz",
              error: oomMessage,
              code: "ENGINE_UNAVAILABLE",
            },
            { filename: "", error: oomMessage },
          ],
        }),
      );

      mocks.failBatchJob.mockClear();
      mocks.sanitizeSvg.mockImplementationOnce(() => {
        throw v8Oom;
      });
      const sanitizeOomReply = await invokeRoute(batchHandler, [
        { type: "file", filename: "icon.svg", content: SCRIPT_LT_SVG },
        { type: "field", fieldname: "settings", value: "{}" },
      ]);
      expect(sanitizeOomReply.statusCode).toBe(503);
      expect(sanitizeOomReply.payload).toEqual({
        error: oomMessage,
        code: "ENGINE_UNAVAILABLE",
        errors: [
          {
            filename: "icon.svg",
            error: oomMessage,
            code: "ENGINE_UNAVAILABLE",
          },
        ],
      });
      expect(mocks.failBatchJob).toHaveBeenCalledWith(
        expect.objectContaining({
          totalFiles: 1,
          completedFiles: 1,
          failedFiles: 1,
          message: oomMessage,
          code: "ENGINE_UNAVAILABLE",
          errors: [
            {
              filename: "icon.svg",
              error: oomMessage,
              code: "ENGINE_UNAVAILABLE",
            },
            { filename: "", error: oomMessage },
          ],
        }),
      );
    });

    it("POST /api/v1/tools/image/svg-to-raster/batch records client SVG rejections in faults and preserves status-bearing SafeError message and code in failBatchJob (#3911)", async () => {
      const batchHandler = routes.get("/api/v1/tools/image/svg-to-raster/batch");
      const allFailedFaultSpy = vi.spyOn(engineUnavailableMod, "allFailedFault");

      try {
        const clientFailReply = await invokeRoute(batchHandler, [
          { type: "file", filename: "bad.svgz", content: NOT_SVG_SVGZ },
          {
            type: "file",
            filename: "not-svg.svg",
            content: Buffer.from("not an svg document", "utf-8"),
          },
          { type: "file", filename: "too-many.svg", content: OVER_ELEMENT_SVG },
          { type: "field", fieldname: "settings", value: "{}" },
        ]);
        expect(clientFailReply.statusCode).toBe(422);
        const expectedClientEntries = [
          {
            filename: "bad.svgz",
            error: "SVGZ file does not contain valid SVG content after decompression",
          },
          {
            filename: "not-svg.svg",
            error: "Not a valid SVG file",
          },
          {
            filename: "too-many.svg",
            error: "SVG exceeds maximum element count of 5000",
            code: "SVG_TOO_LARGE",
          },
        ];
        expect(clientFailReply.payload).toEqual({
          error: "All files failed processing",
          errors: expectedClientEntries,
        });
        expect(allFailedFaultSpy).toHaveBeenCalledWith([], 0, expectedClientEntries, 3);

        mocks.failBatchJob.mockClear();
        const workspaceCap = new SafeError("Workspace storage limit reached", {
          statusCode: 503,
          code: "workspace-cap",
        });
        mocks.sanitizeSvg.mockImplementationOnce(() => {
          throw workspaceCap;
        });
        await expect(
          invokeRoute(batchHandler, [
            {
              type: "file",
              filename: "bad.svg",
              content: Buffer.from("not an svg document", "utf-8"),
            },
            { type: "file", filename: "icon.svg", content: SCRIPT_LT_SVG },
            { type: "field", fieldname: "settings", value: "{}" },
          ]),
        ).rejects.toThrow(workspaceCap);
        expect(mocks.failBatchJob).toHaveBeenCalledWith({
          jobId: expect.any(String),
          totalFiles: 2,
          completedFiles: 2,
          failedFiles: 2,
          message: "Workspace storage limit reached",
          code: "workspace-cap",
          errors: [
            { filename: "bad.svg", error: "Not a valid SVG file" },
            { filename: "", error: "Workspace storage limit reached" },
          ],
        });

        for (const maskedFault of [
          new SafeError("sidecar stderr leak", { code: "INTERNAL_CODE" }),
          Object.assign(new Error("upstream gateway failure"), { statusCode: 502 }),
        ]) {
          mocks.failBatchJob.mockClear();
          mocks.decompressSvgz.mockImplementationOnce(() => {
            throw maskedFault;
          });
          await expect(
            invokeRoute(batchHandler, [
              { type: "file", filename: "icon.svgz", content: SCRIPT_LT_SVGZ },
              { type: "field", fieldname: "settings", value: "{}" },
            ]),
          ).rejects.toThrow(maskedFault);
          expect(mocks.failBatchJob).toHaveBeenCalledWith({
            jobId: expect.any(String),
            totalFiles: 1,
            completedFiles: 1,
            failedFiles: 1,
            message: "Internal server error",
            errors: [{ filename: "", error: "Internal server error" }],
          });
        }

        mocks.failBatchJob.mockClear();
        const clientStatusFault = Object.assign(new Error("Rate limit exceeded"), {
          statusCode: 429,
        });
        mocks.sanitizeSvg.mockImplementationOnce(() => {
          throw clientStatusFault;
        });
        await expect(
          invokeRoute(batchHandler, [
            { type: "file", filename: "icon.svg", content: SCRIPT_LT_SVG },
            { type: "field", fieldname: "settings", value: "{}" },
          ]),
        ).rejects.toThrow(clientStatusFault);
        expect(mocks.failBatchJob).toHaveBeenCalledWith({
          jobId: expect.any(String),
          totalFiles: 1,
          completedFiles: 1,
          failedFiles: 1,
          message: "Rate limit exceeded",
          errors: [{ filename: "", error: "Rate limit exceeded" }],
        });
      } finally {
        allFailedFaultSpy.mockRestore();
      }
    });

    it("POST /api/v1/tools/image/find-duplicates skips client SVG/SVGZ rejections and rethrows unexpected TypeError faults (#3733)", async () => {
      const findDuplicatesHandler = routes.get("/api/v1/tools/image/find-duplicates");

      const clientSkipReply = await invokeRoute(findDuplicatesHandler, [
        { type: "file", filename: "bad.svgz", content: NOT_SVG_SVGZ },
        { type: "file", filename: "too-many.svg", content: OVER_ELEMENT_SVG },
        { type: "field", fieldname: "settings", value: "{}" },
      ]);
      expect(clientSkipReply.statusCode).toBe(400);
      expect(clientSkipReply.payload).toMatchObject({
        error: "No supported images found",
        skippedFiles: [
          { filename: "bad.svgz", reason: "Invalid SVG" },
          { filename: "too-many.svg", reason: "Invalid SVG" },
        ],
      });

      const sanitizeFault = new TypeError("unexpected sanitizer fault");
      mocks.sanitizeSvg.mockImplementationOnce(() => {
        throw sanitizeFault;
      });
      await expect(
        invokeRoute(findDuplicatesHandler, [
          { type: "file", filename: "first.svg", content: DIRTY_SVG },
          { type: "file", filename: "second.svg", content: DIRTY_SVG },
          { type: "field", fieldname: "settings", value: "{}" },
        ]),
      ).rejects.toThrow(sanitizeFault);

      // Mixed batch: valid SVGs succeed while a client-rejected SVG is skipped.
      const mixedReply = await invokeRoute(findDuplicatesHandler, [
        { type: "file", filename: "first.svg", content: DIRTY_SVG },
        { type: "file", filename: "too-many.svg", content: OVER_ELEMENT_SVG },
        { type: "file", filename: "second.svg", content: DIRTY_SVG },
        { type: "field", fieldname: "settings", value: "{}" },
      ]);
      expect(mixedReply.statusCode).toBe(200);
      expect(mixedReply.payload).toMatchObject({
        totalImages: 2,
        skippedFiles: [{ filename: "too-many.svg", reason: "Invalid SVG" }],
      });

      // Second-file fault after a valid first SVG still rethrows out of the route.
      mocks.sanitizeSvg
        .mockImplementationOnce((buf) => buf)
        .mockImplementationOnce(() => {
          throw sanitizeFault;
        });
      await expect(
        invokeRoute(findDuplicatesHandler, [
          { type: "file", filename: "first.svg", content: DIRTY_SVG },
          { type: "file", filename: "second.svg", content: DIRTY_SVG },
          { type: "field", fieldname: "settings", value: "{}" },
        ]),
      ).rejects.toThrow(sanitizeFault);

      const decompressFault = new TypeError("unexpected gunzip fault");
      mocks.decompressSvgz.mockImplementationOnce(() => {
        throw decompressFault;
      });
      await expect(
        invokeRoute(findDuplicatesHandler, [
          { type: "file", filename: "first.svgz", content: DIRTY_SVGZ },
          { type: "file", filename: "second.svg", content: DIRTY_SVG },
          { type: "field", fieldname: "settings", value: "{}" },
        ]),
      ).rejects.toThrow(decompressFault);

      const v8Oom = new RangeError("Array buffer allocation failed");
      mocks.decompressSvgz.mockImplementationOnce(() => {
        throw v8Oom;
      });
      await expect(
        invokeRoute(findDuplicatesHandler, [
          { type: "file", filename: "first.svgz", content: DIRTY_SVGZ },
          { type: "file", filename: "second.svg", content: DIRTY_SVG },
          { type: "field", fieldname: "settings", value: "{}" },
        ]),
      ).rejects.toMatchObject({
        name: "DecoderOutOfMemoryError",
        statusCode: 503,
        code: "ENGINE_UNAVAILABLE",
        kind: "operational",
        cause: v8Oom,
      });

      mocks.sanitizeSvg.mockImplementationOnce(() => {
        throw v8Oom;
      });
      await expect(
        invokeRoute(findDuplicatesHandler, [
          { type: "file", filename: "first.svg", content: DIRTY_SVG },
          { type: "file", filename: "second.svg", content: DIRTY_SVG },
          { type: "field", fieldname: "settings", value: "{}" },
        ]),
      ).rejects.toMatchObject({
        name: "DecoderOutOfMemoryError",
        statusCode: 503,
        code: "ENGINE_UNAVAILABLE",
        kind: "operational",
        cause: v8Oom,
      });
    });

    it("POST /api/v1/tools/image/favicon returns skipped list when multiple SVGs fail client validation and rethrows when a second SVG faults (#3733)", async () => {
      const faviconHandler = routes.get("/api/v1/tools/image/favicon");

      const multiSkipReply = await invokeRoute(faviconHandler, [
        { type: "file", filename: "bad.svgz", content: NOT_SVG_SVGZ },
        { type: "file", filename: "too-many.svg", content: OVER_ELEMENT_SVG },
        { type: "field", fieldname: "settings", value: "{}" },
      ]);
      expect(multiSkipReply.statusCode).toBe(400);
      expect(multiSkipReply.payload).toEqual({
        error: "No images could be decoded",
        skipped: [
          {
            filename: "bad.svgz",
            reason: "SVGZ file does not contain valid SVG content after decompression",
          },
          {
            filename: "too-many.svg",
            reason: "SVG exceeds maximum element count of 5000",
          },
        ],
      });

      const sanitizeFault = new TypeError("unexpected sanitizer fault on second file");
      mocks.sanitizeSvg
        .mockImplementationOnce((buf) => buf)
        .mockImplementationOnce(() => {
          throw sanitizeFault;
        });
      await expect(
        invokeRoute(faviconHandler, [
          { type: "file", filename: "first.svg", content: DIRTY_SVG },
          { type: "file", filename: "second.svg", content: DIRTY_SVG },
          { type: "field", fieldname: "settings", value: "{}" },
        ]),
      ).rejects.toThrow(sanitizeFault);
    });

    it("POST /api/v1/tools/image/image-to-base64 records per-file errors on client SVG/SVGZ rejections and rethrows unexpected TypeError faults (#3733)", async () => {
      const base64Handler = routes.get("/api/v1/tools/image/image-to-base64");

      const commentPaddedOverCapSvg = Buffer.from(
        `<!-- ${"x".repeat(4500)} --><svg xmlns="http://www.w3.org/2000/svg" width="10" height="10">${"<rect/>".repeat(5001)}</svg>`,
        "utf-8",
      );
      const clientFailReply = await invokeRoute(base64Handler, [
        { type: "file", filename: "bad.svgz", content: NOT_SVG_SVGZ },
        { type: "file", filename: "too-many.svg", content: OVER_ELEMENT_SVG },
        { type: "file", filename: "padded-too-many.apng", content: commentPaddedOverCapSvg },
        { type: "field", fieldname: "settings", value: "{}" },
      ]);
      expect(clientFailReply.statusCode).toBe(400);
      expect(clientFailReply.payload).toMatchObject({
        error: "SVGZ file does not contain valid SVG content after decompression",
        results: [],
        errors: [
          {
            filename: "bad.svgz",
            error: "SVGZ file does not contain valid SVG content after decompression",
          },
          {
            filename: "too-many.svg",
            error: "SVG exceeds maximum element count of 5000",
            code: "SVG_TOO_LARGE",
          },
          {
            filename: "padded-too-many.apng",
            error: "SVG exceeds maximum element count of 5000",
            code: "SVG_TOO_LARGE",
          },
        ],
      });

      const sanitizeFault = new TypeError("unexpected sanitizer fault");
      mocks.sanitizeSvg.mockImplementationOnce(() => {
        throw sanitizeFault;
      });
      await expect(
        invokeRoute(base64Handler, [
          { type: "file", filename: "icon.svg", content: DIRTY_SVG },
          { type: "field", fieldname: "settings", value: "{}" },
        ]),
      ).rejects.toThrow(sanitizeFault);

      const decompressFault = new TypeError("unexpected gunzip fault");
      mocks.decompressSvgz.mockImplementationOnce(() => {
        throw decompressFault;
      });
      await expect(
        invokeRoute(base64Handler, [
          { type: "file", filename: "icon.svgz", content: DIRTY_SVGZ },
          { type: "field", fieldname: "settings", value: "{}" },
        ]),
      ).rejects.toThrow(decompressFault);

      // Also cover the fallback SVG path (comment-padded SVG with .apng extension
      // where validation.format is "png" and Sharp metadata detects format === "svg").
      const commentPaddedSvg = Buffer.from(
        `<!-- ${"x".repeat(4500)} --><svg xmlns="http://www.w3.org/2000/svg" width="25" height="25"><rect width="25" height="25"/></svg>`,
        "utf-8",
      );
      mocks.sanitizeSvg.mockImplementationOnce(() => {
        throw sanitizeFault;
      });
      await expect(
        invokeRoute(base64Handler, [
          { type: "file", filename: "padded.apng", content: commentPaddedSvg },
          { type: "field", fieldname: "settings", value: "{}" },
        ]),
      ).rejects.toThrow(sanitizeFault);

      mocks.decompressSvgz.mockImplementationOnce(() => {
        throw decompressFault;
      });
      await expect(
        invokeRoute(base64Handler, [
          { type: "file", filename: "padded.apng", content: commentPaddedSvg },
          { type: "field", fieldname: "settings", value: "{}" },
        ]),
      ).rejects.toThrow(decompressFault);

      const v8Oom = new RangeError("Array buffer allocation failed");
      mocks.decompressSvgz.mockImplementationOnce(() => {
        throw v8Oom;
      });
      await expect(
        invokeRoute(base64Handler, [
          { type: "file", filename: "icon.svgz", content: DIRTY_SVGZ },
          { type: "field", fieldname: "settings", value: "{}" },
        ]),
      ).rejects.toMatchObject({
        name: "DecoderOutOfMemoryError",
        statusCode: 503,
        code: "ENGINE_UNAVAILABLE",
        kind: "operational",
        cause: v8Oom,
      });

      mocks.sanitizeSvg.mockImplementationOnce(() => {
        throw v8Oom;
      });
      await expect(
        invokeRoute(base64Handler, [
          { type: "file", filename: "padded.apng", content: commentPaddedSvg },
          { type: "field", fieldname: "settings", value: "{}" },
        ]),
      ).rejects.toMatchObject({
        name: "DecoderOutOfMemoryError",
        statusCode: 503,
        code: "ENGINE_UNAVAILABLE",
        kind: "operational",
        cause: v8Oom,
      });
    });

    it.each([
      {
        name: "POST /api/v1/tools/image/stitch",
        url: "/api/v1/tools/image/stitch",
        makeParts: (filename: string, content: Buffer) => [
          { type: "file" as const, filename, content },
          { type: "file" as const, filename: "second.svg", content: DIRTY_SVG },
          { type: "field" as const, fieldname: "settings", value: "{}" },
        ],
      },
      {
        name: "POST /api/v1/tools/image/barcode-read",
        url: "/api/v1/tools/image/barcode-read",
        makeParts: (filename: string, content: Buffer) => [
          { type: "file" as const, filename, content },
          { type: "field" as const, fieldname: "settings", value: "{}" },
        ],
      },
      {
        name: "POST /api/v1/tools/image/split",
        url: "/api/v1/tools/image/split",
        makeParts: (filename: string, content: Buffer) => [
          { type: "file" as const, filename, content },
          { type: "field" as const, fieldname: "settings", value: "{}" },
        ],
      },
      {
        name: "POST /api/v1/tools/image/color-palette",
        url: "/api/v1/tools/image/color-palette",
        makeParts: (filename: string, content: Buffer) => [
          { type: "file" as const, filename, content },
          { type: "field" as const, fieldname: "settings", value: "{}" },
        ],
      },
      {
        name: "POST /api/v1/tools/image/collage",
        url: "/api/v1/tools/image/collage",
        makeParts: (filename: string, content: Buffer) => [
          { type: "file" as const, filename, content },
          { type: "file" as const, filename: "second.svg", content: DIRTY_SVG },
          {
            type: "field" as const,
            fieldname: "settings",
            value: JSON.stringify({ templateId: "2-h-equal" }),
          },
        ],
      },
      {
        name: "POST /api/v1/tools/image/image-to-pdf",
        url: "/api/v1/tools/image/image-to-pdf",
        makeParts: (filename: string, content: Buffer) => [
          { type: "file" as const, filename, content },
          { type: "file" as const, filename: "second.svg", content: DIRTY_SVG },
          { type: "field" as const, fieldname: "settings", value: "{}" },
        ],
      },
      {
        name: "POST /api/v1/tools/image/favicon",
        url: "/api/v1/tools/image/favicon",
        makeParts: (filename: string, content: Buffer) => [
          { type: "file" as const, filename, content },
          { type: "field" as const, fieldname: "settings", value: "{}" },
        ],
      },
      {
        name: "POST /api/v1/tools/image/find-duplicates",
        url: "/api/v1/tools/image/find-duplicates",
        makeParts: (filename: string, content: Buffer) => [
          { type: "file" as const, filename, content },
          { type: "file" as const, filename: "second.svg", content: DIRTY_SVG },
          { type: "field" as const, fieldname: "settings", value: "{}" },
        ],
      },
      {
        name: "POST /api/v1/tools/image/info",
        url: "/api/v1/tools/image/info",
        makeParts: (filename: string, content: Buffer) => [
          { type: "file" as const, filename, content },
        ],
      },
      {
        name: "POST /api/v1/tools/image/edit-metadata",
        url: "/api/v1/tools/image/edit-metadata",
        makeParts: (filename: string, content: Buffer) => [
          { type: "file" as const, filename, content },
          { type: "field" as const, fieldname: "settings", value: "{}" },
        ],
      },
    ])(
      "$name sanitizes comment-padded SVGs disguised with .apng, .tga, or .dng extensions (#3749)",
      async ({ url, makeParts }) => {
        const routeHandler = routes.get(url);
        const commentPaddedDirtySvg = Buffer.from(
          `<!-- ${"x".repeat(4500)} --><svg xmlns="http://www.w3.org/2000/svg" width="25" height="25"><script>alert(1)</script><feImage href="http://169.254.169.254/latest/meta-data/"/><rect width="25" height="25" fill="red"/></svg>`,
          "utf-8",
        );
        const commentPaddedOverCapSvg = Buffer.from(
          `<!-- ${"x".repeat(4500)} --><svg xmlns="http://www.w3.org/2000/svg" width="25" height="25">${"<rect/>".repeat(5001)}</svg>`,
          "utf-8",
        );

        for (const ext of ["apng", "tga", "dng"]) {
          let disguisedSanitized = false;
          let pixelDecodedBeforeSanitize = false;
          const origResize = sharp.prototype.resize;
          const origStats = sharp.prototype.stats;
          const resizeSpy = vi.spyOn(sharp.prototype, "resize").mockImplementation(function (
            this: Sharp,
            ...args: Parameters<typeof origResize>
          ) {
            if (!disguisedSanitized) pixelDecodedBeforeSanitize = true;
            return origResize.apply(this, args);
          });
          const statsSpy = vi.spyOn(sharp.prototype, "stats").mockImplementation(function (
            this: Sharp,
            ...args: Parameters<typeof origStats>
          ) {
            if (!disguisedSanitized) pixelDecodedBeforeSanitize = true;
            return origStats.apply(this, args);
          });

          const sanitizedInputs: Buffer[] = [];
          mocks.sanitizeSvg.mockImplementation((buf: Buffer) => {
            if (buf.toString("utf-8").includes("169.254.169.254")) {
              disguisedSanitized = true;
            }
            sanitizedInputs.push(buf);
            return Buffer.from(
              '<svg xmlns="http://www.w3.org/2000/svg" width="25" height="25"><rect width="25" height="25" fill="red"/></svg>',
              "utf-8",
            );
          });

          try {
            const okReply = await invokeRoute(
              routeHandler,
              makeParts(`padded.${ext}`, commentPaddedDirtySvg),
            );
            expect(okReply.statusCode).toBe(200);
            expect(disguisedSanitized).toBe(true);
            expect(pixelDecodedBeforeSanitize).toBe(false);
            expect(
              sanitizedInputs.some((b) => b.toString("utf-8").includes("169.254.169.254")),
            ).toBe(true);
          } finally {
            resizeSpy.mockRestore();
            statsSpy.mockRestore();
            mocks.sanitizeSvg.mockReset();
          }

          const overCapReply = await invokeRoute(
            routeHandler,
            makeParts(`padded-over.${ext}`, commentPaddedOverCapSvg),
          );
          expect(overCapReply.statusCode).toBe(400);
          if (url === "/api/v1/tools/image/find-duplicates") {
            expect(overCapReply.payload).toMatchObject({
              skippedFiles: [{ filename: `padded-over.${ext}`, reason: "Invalid SVG" }],
            });
          } else {
            expect((overCapReply.payload as { error?: string })?.error).toContain(
              "SVG exceeds maximum element count of 5000",
            );
          }

          const sanitizeFault = new TypeError(`unexpected sanitizer fault (${ext})`);
          mocks.sanitizeSvg.mockImplementationOnce(() => {
            throw sanitizeFault;
          });
          await expect(
            invokeRoute(routeHandler, makeParts(`padded.${ext}`, commentPaddedDirtySvg)),
          ).rejects.toThrow(sanitizeFault);

          const v8Oom = new RangeError("Array buffer allocation failed");
          mocks.sanitizeSvg.mockImplementationOnce(() => {
            throw v8Oom;
          });
          await expect(
            invokeRoute(routeHandler, makeParts(`padded.${ext}`, commentPaddedDirtySvg)),
          ).rejects.toMatchObject({
            name: "DecoderOutOfMemoryError",
            statusCode: 503,
            code: "ENGINE_UNAVAILABLE",
            kind: "operational",
            cause: v8Oom,
          });
        }
      },
    );
  });
});
