import { randomUUID } from "node:crypto";
import { PassThrough } from "node:stream";
import { apiToolPath, hasServerErrorStatus, isSafeMessageError } from "@snapotter/shared";
import archiver from "archiver";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type * as MupdfModule from "mupdf";
import sharp from "sharp";
import { z } from "zod";
import { env } from "../../config.js";
import { db, schema } from "../../db/index.js";
import { claimBatchAlias } from "../../jobs/batch-alias.js";
import { INVALID_CLIENT_JOB_ID_ERROR, parseClientJobIdField } from "../../jobs/types.js";
import { getSecurityHeaders } from "../../lib/csp.js";
import { reportEngineUnavailable } from "../../lib/engine-unavailable.js";
import { formatZodErrors, friendlyError, stripInternalPaths } from "../../lib/errors.js";
import { createUniqueNamer, sanitizeFilename } from "../../lib/filename.js";
import { asDecoderOutOfMemory, isDecoderUnavailable } from "../../lib/format-decoders.js";
import { encodeJxl } from "../../lib/format-encoders.js";
import { encodeHeic } from "../../lib/heic-converter.js";
import { imageSizeLimitError } from "../../lib/image-error.js";
import { multipartFailure } from "../../lib/multipart-parts.js";
import {
  deletePrefix,
  getObjectBuffer,
  getObjectStream,
  isStorageServiceFault,
  normalizeOperationalWriteError,
  normalizeS3ReadFault,
  putObject,
} from "../../lib/object-storage.js";
import { emitInlineBatchAudit } from "../../lib/tool-audit.js";
import { engineUnavailable } from "../../modality/image-input.js";
import { requireToolAccess } from "../../permissions.js";
import { failBatchJob, updateJobProgress } from "../progress.js";

let mupdfPromise: Promise<typeof MupdfModule> | null = null;

function loadMupdf(): Promise<typeof MupdfModule> {
  if (!mupdfPromise) {
    mupdfPromise = import("mupdf").catch((err) => {
      mupdfPromise = null;
      throw err;
    });
  }
  return mupdfPromise;
}

// ── Settings schema ──────────────────────────────────────────────
const settingsSchema = z.object({
  format: z
    .enum(["png", "jpg", "webp", "avif", "tiff", "gif", "heic", "heif", "jxl"])
    .default("png"),
  dpi: z.number().min(36).max(2400).default(150),
  quality: z.number().min(1).max(100).default(85),
  colorMode: z.enum(["color", "grayscale", "bw"]).default("color"),
  pages: z.string().default("all"),
});

// ── Page range parser (exported for unit tests) ──────────────────
export function parsePageRange(input: string, totalPages: number): number[] {
  const trimmed = input.trim();
  if (trimmed === "" || trimmed.toLowerCase() === "all") {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }

  const pages = new Set<number>();
  const segments = trimmed.split(",");

  for (const segment of segments) {
    const seg = segment.trim();
    if (seg === "") {
      throw new Error("Invalid page range format");
    }

    if (seg.includes("-")) {
      const [startStr, endStr] = seg.split("-").map((s) => s.trim());
      const start = Number(startStr);
      const end = Number(endStr);

      if (!Number.isInteger(start) || !Number.isInteger(end)) {
        throw new Error("Invalid page range format");
      }
      if (start < 1 || end < 1) {
        throw new Error("Page numbers must be positive");
      }
      if (start > end) {
        throw new Error("Invalid page range: start exceeds end");
      }
      if (end > totalPages) {
        throw new Error(`Page(s) ${end} out of range (document has ${totalPages} pages)`);
      }

      for (let i = start; i <= end; i++) {
        pages.add(i);
      }
    } else {
      const page = Number(seg);
      if (!Number.isInteger(page)) {
        throw new Error("Invalid page range format");
      }
      if (page < 1) {
        throw new Error("Page numbers must be positive");
      }
      if (page > totalPages) {
        throw new Error(`Page(s) ${page} out of range (document has ${totalPages} pages)`);
      }
      pages.add(page);
    }
  }

  return [...pages].sort((a, b) => a - b);
}

// ── Sharp format mapping ─────────────────────────────────────────
const FORMAT_EXT: Record<string, string> = {
  png: ".png",
  jpg: ".jpg",
  webp: ".webp",
  avif: ".avif",
  tiff: ".tiff",
  gif: ".gif",
  heic: ".heic",
  heif: ".heif",
  jxl: ".jxl",
};

async function convertWithSharp(
  pngBuffer: Uint8Array,
  format: string,
  quality: number,
  colorMode: string,
): Promise<Buffer> {
  let s = sharp(Buffer.from(pngBuffer));

  // Apply color mode before format conversion
  if (colorMode === "grayscale") {
    s = s.grayscale();
  } else if (colorMode === "bw") {
    s = s.grayscale().threshold(128);
  }

  switch (format) {
    case "jpg":
      return s.jpeg({ quality }).toBuffer();
    case "webp":
      return s.webp({ quality }).toBuffer();
    case "avif":
      return s.avif({ quality }).toBuffer();
    case "tiff":
      return s.tiff().toBuffer();
    case "gif":
      return s.gif().toBuffer();
    case "jxl": {
      const pngBuf = await s.png().toBuffer();
      return encodeJxl(pngBuf, quality);
    }
    case "heic":
    case "heif": {
      const pngBuf = await s.png().toBuffer();
      return encodeHeic(pngBuf, quality);
    }
    default:
      return s.png().toBuffer();
  }
}

// ── Render a single page ─────────────────────────────────────────

/**
 * sharp's default limitInputPixels (16383 x 16383). convertWithSharp decodes
 * every render with that default, so a page rendered past it can never become
 * an output; refusing up front skips a render that would only exhaust mupdf's
 * heap first (#4424).
 */
export const MAX_RENDER_PIXELS = 16383 * 16383;

/**
 * mupdf's own refusals of a pixmap it cannot allocate: its WASM heap running
 * out (`malloc (N bytes) failed`) or its size guards. Both mean the page is too
 * big at this DPI, not that the document is broken.
 */
const MUPDF_ALLOCATION_FAILURE = /^(?:malloc \(\d+ bytes\) failed|Overly (?:large|wide) image)$/;

/**
 * A page that would render too large at the requested DPI. Raised from
 * renderPage, possibly after earlier pages were written, so the single-file
 * route clears its outputs before answering 400.
 */
class PdfRenderTooLargeError extends Error {
  readonly code = "RESULT_TOO_LARGE";
}

/** Pixel size mupdf gives a page's pixmap at `dpi`, using its own rect rounding. */
export function renderPixelSize(
  bounds: readonly number[],
  dpi: number,
): { width: number; height: number } {
  const scale = dpi / 72;
  const [x0, y0, x1, y1] = bounds.map((v) => v * scale);
  return {
    width: Math.ceil(x1 - 0.001) - Math.floor(x0 + 0.001),
    height: Math.ceil(y1 - 0.001) - Math.floor(y0 + 0.001),
  };
}

function formatMegapixels(pixels: number): string {
  return (pixels / 1_000_000).toFixed(0);
}

function renderPage(
  mupdf: typeof MupdfModule,
  doc: MupdfModule.Document,
  pageIndex: number,
  dpi: number,
): Uint8Array {
  const page = doc.loadPage(pageIndex);
  try {
    const { width, height } = renderPixelSize(page.getBounds(), dpi);
    if (width * height > MAX_RENDER_PIXELS) {
      throw new PdfRenderTooLargeError(
        `Page ${pageIndex + 1} at ${dpi} DPI would render ${width} x ${height} px (${formatMegapixels(width * height)} MP), which exceeds the ${formatMegapixels(MAX_RENDER_PIXELS)} MP limit. Lower the DPI and try again.`,
      );
    }
    const scale = dpi / 72;
    try {
      const pixmap = page.toPixmap(
        mupdf.Matrix.scale(scale, scale),
        mupdf.ColorSpace.DeviceRGB,
        false,
        true,
      );
      try {
        return pixmap.asPNG();
      } finally {
        pixmap.destroy();
      }
    } catch (err) {
      if (err instanceof Error && MUPDF_ALLOCATION_FAILURE.test(err.message)) {
        throw new PdfRenderTooLargeError(
          `Page ${pageIndex + 1} is too large to render at ${dpi} DPI (${width} x ${height} px). Lower the DPI and try again.`,
          { cause: err },
        );
      }
      throw err;
    }
  } finally {
    page.destroy();
  }
}

// ── Helper: read multipart PDF file ──────────────────────────────
async function readPdfFromParts(
  request: import("fastify").FastifyRequest,
): Promise<{ fileBuffer: Buffer | null; settingsRaw: string | null }> {
  let fileBuffer: Buffer | null = null;
  let settingsRaw: string | null = null;
  const parts = request.parts();
  for await (const part of parts) {
    if (part.type === "file") {
      const chunks: Buffer[] = [];
      for await (const chunk of part.file) {
        chunks.push(chunk);
      }
      fileBuffer = Buffer.concat(chunks);
    } else if (part.fieldname === "settings") {
      settingsRaw = part.value as string;
    }
  }
  return { fileBuffer, settingsRaw };
}

// PDFs begin with "%PDF-" within the first bytes. mupdf.openDocument sniffs the
// real format and would otherwise accept non-PDF inputs (images, etc.),
// violating the .pdf-only contract; gate on the magic bytes up front.
function isPdfBuffer(buf: Buffer): boolean {
  return buf.subarray(0, 1024).includes("%PDF-");
}

/**
 * A caller-fixable problem with one document: it is locked, or the requested
 * page range does not fit it. Separated from render failures so the
 * single-file route answers 400 rather than 422, and so the batch route can
 * report the reason against the file that caused it.
 */
class PdfInputError extends Error {}

interface RenderedPages {
  pages: Array<{ page: number; downloadUrl: string; size: number }>;
  filenames: string[];
  totalPages: number;
  selectedPages: number[];
}

/**
 * Render the settings-selected pages of one PDF into `outputs/<jobId>/`.
 * Each page is written to storage as soon as it is encoded, so peak memory
 * stays at a single page no matter how long the document is.
 */
async function renderPdfPages(
  fileBuffer: Buffer,
  settings: z.infer<typeof settingsSchema>,
  jobId: string,
): Promise<RenderedPages> {
  const mupdf = await loadMupdf();
  let doc: MupdfModule.Document | null = null;
  try {
    doc = mupdf.Document.openDocument(fileBuffer, "application/pdf");
    if (doc.needsPassword()) {
      throw new PdfInputError("Password-protected PDFs are not supported");
    }

    const totalPages = doc.countPages();
    let selectedPages: number[];
    try {
      selectedPages = parsePageRange(settings.pages, totalPages);
    } catch (err) {
      throw new PdfInputError(err instanceof Error ? err.message : "Invalid page range");
    }

    // mupdf repairs and opens a document whose page tree is empty, which would
    // otherwise render nothing and hand back a valid but empty ZIP labelled a
    // success.
    if (selectedPages.length === 0) {
      throw new PdfInputError("This PDF has no pages to convert");
    }

    const ext = FORMAT_EXT[settings.format] ?? ".png";
    const pages: RenderedPages["pages"] = [];
    const filenames: string[] = [];

    for (const pageNum of selectedPages) {
      const pngBytes = renderPage(mupdf, doc, pageNum - 1, settings.dpi);
      const imageBuffer = await convertWithSharp(
        pngBytes,
        settings.format,
        settings.quality,
        settings.colorMode,
      );
      const filename = `page-${pageNum}${ext}`;
      await putObject(`outputs/${jobId}/${filename}`, imageBuffer);
      filenames.push(filename);
      pages.push({
        page: pageNum,
        downloadUrl: `/api/v1/download/${jobId}/${encodeURIComponent(filename)}`,
        size: imageBuffer.length,
      });
    }

    return { pages, filenames, totalPages, selectedPages };
  } finally {
    doc?.destroy();
  }
}

/**
 * Read back an output this route wrote a moment ago. A failure here is never
 * the client's: an error without a 5xx status is tagged 500 so it reaches the
 * error handler instead of the route's 422 catch-all (#2120).
 */
async function readOwnOutput(key: string): Promise<Buffer> {
  try {
    return await getObjectBuffer(key);
  } catch (rawErr) {
    const s3Normalized = isStorageServiceFault(rawErr) ? normalizeS3ReadFault(rawErr) : rawErr;
    const err = normalizeOperationalWriteError(s3Normalized);
    if (hasServerErrorStatus(err)) throw err;
    throw Object.assign(new Error("Could not read back a stored output", { cause: rawErr }), {
      statusCode: 500,
    });
  }
}

/**
 * Zip one job's already-stored page images, reading a single entry at a time.
 * The finished archive is materialized in memory, so peak cost is one whole
 * document's worth of encoded pages.
 */
async function buildPagesZip(jobId: string, filenames: string[]): Promise<Buffer> {
  const archive = archiver("zip", { zlib: { level: 5 } });
  const chunks: Buffer[] = [];
  archive.on("data", (chunk: Buffer) => chunks.push(chunk));
  const done = new Promise<void>((resolve, reject) => {
    archive.on("end", resolve);
    archive.on("error", reject);
  });
  for (const filename of filenames) {
    archive.append(await readOwnOutput(`outputs/${jobId}/${filename}`), { name: filename });
  }
  await archive.finalize();
  await done;
  return Buffer.concat(chunks);
}

// ── Route registration ───────────────────────────────────────────
export function registerPdfToImageRoute(
  app: FastifyInstance,
  opts: { toolId: string; lockedFormat?: string },
) {
  const basePath = apiToolPath(opts.toolId);

  // ── Info endpoint ────────────────────────────────────────────
  app.post(`${basePath}/info`, async (request, reply) => {
    if (!(await requireToolAccess(request, reply, opts.toolId))) return reply;

    let fileBuffer: Buffer | null = null;
    try {
      const result = await readPdfFromParts(request);
      fileBuffer = result.fileBuffer;
    } catch (err) {
      const failure = multipartFailure(err);
      return reply.status(failure.status).send(failure.body);
    }

    if (!fileBuffer || fileBuffer.length === 0) {
      return reply.status(400).send({ error: "No PDF file provided" });
    }

    if (!isPdfBuffer(fileBuffer)) {
      return reply.status(400).send({ error: "Invalid or corrupt PDF file" });
    }

    let doc: MupdfModule.Document | null = null;
    try {
      const mupdf = await loadMupdf();
      doc = mupdf.Document.openDocument(fileBuffer, "application/pdf");
      if (doc.needsPassword()) {
        return reply.status(400).send({ error: "Password-protected PDFs are not supported" });
      }
      const pageCount = doc.countPages();
      return reply.send({ pageCount });
    } catch (err) {
      if (
        err instanceof Error &&
        (err.message.includes("password") || err.message.includes("Password"))
      ) {
        return reply.status(400).send({ error: "Password-protected PDFs are not supported" });
      }
      return reply.status(400).send({ error: "Invalid or corrupt PDF file" });
    } finally {
      doc?.destroy();
    }
  });

  // ── Preview endpoint (thumbnails) ─────────────────────────────
  app.post(`${basePath}/preview`, async (request, reply) => {
    if (!(await requireToolAccess(request, reply, opts.toolId))) return reply;

    let fileBuffer: Buffer | null = null;
    try {
      const result = await readPdfFromParts(request);
      fileBuffer = result.fileBuffer;
    } catch (err) {
      const failure = multipartFailure(err);
      return reply.status(failure.status).send(failure.body);
    }

    if (!fileBuffer || fileBuffer.length === 0) {
      return reply.status(400).send({ error: "No PDF file provided" });
    }

    if (!isPdfBuffer(fileBuffer)) {
      return reply.status(400).send({ error: "Invalid or corrupt PDF file" });
    }

    let doc: MupdfModule.Document | null = null;
    try {
      const mupdf = await loadMupdf();
      doc = mupdf.Document.openDocument(fileBuffer, "application/pdf");
      if (doc.needsPassword()) {
        return reply.status(400).send({ error: "Password-protected PDFs are not supported" });
      }
      const pageCount = doc.countPages();
      const maxPages = env.MAX_PDF_PAGES > 0 ? Math.min(pageCount, env.MAX_PDF_PAGES) : pageCount;
      const thumbnails: Array<{
        page: number;
        dataUrl: string;
        width: number;
        height: number;
      }> = [];

      for (let i = 0; i < maxPages; i++) {
        const pngBytes = renderPage(mupdf, doc, i, 72);
        const thumb = await sharp(Buffer.from(pngBytes))
          .resize({ width: 300, withoutEnlargement: true })
          .jpeg({ quality: 60 })
          .toBuffer();
        const meta = await sharp(thumb).metadata();
        thumbnails.push({
          page: i + 1,
          dataUrl: `data:image/jpeg;base64,${thumb.toString("base64")}`,
          width: meta.width ?? 0,
          height: meta.height ?? 0,
        });
      }

      return reply.send({ pageCount, thumbnails });
    } catch (rawErr) {
      const err = normalizeOperationalWriteError(asDecoderOutOfMemory(rawErr));
      if (isDecoderUnavailable(err) || hasServerErrorStatus(err)) {
        const unavailable = engineUnavailable(err);
        reportEngineUnavailable(unavailable, opts.toolId, request.log);
        return reply.status(unavailable.statusCode).send({
          error: unavailable.message,
          ...(unavailable.code !== undefined && { code: unavailable.code }),
        });
      }
      if (
        err instanceof Error &&
        (err.message.includes("password") || err.message.includes("Password"))
      ) {
        return reply.status(400).send({ error: "Password-protected PDFs are not supported" });
      }
      return reply.status(400).send({ error: "Invalid or corrupt PDF file" });
    } finally {
      doc?.destroy();
    }
  });

  // ── Batch endpoint ───────────────────────────────────────────
  //
  // This literal path takes priority over the generic
  // `/api/v1/tools/:section/:toolId/batch` route, which only knows tools in
  // the createToolRoute/registerToolProcessFn registry. pdf-to-image and its
  // presets never register there, so without this they 404 the moment the web
  // client sends a second file (issue #632).
  //
  // One PDF fans out to many page images, so the per-file result is a ZIP,
  // matching what the single-file route already returns. The response is
  // therefore a ZIP of per-document ZIPs, one per input, in upload order.
  app.post(
    `${basePath}/batch`,
    { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const authUser = await requireToolAccess(request, reply, opts.toolId);
      if (!authUser) return reply;

      // Rasterizing several documents can outrun the default socket timeout.
      request.raw.socket?.setTimeout?.(0);

      const files: Array<{ buffer: Buffer; filename: string }> = [];
      let settingsRaw: string | null = null;
      let clientJobId: string | null = null;
      let clientJobIdRaw: string | null = null;

      try {
        for await (const part of request.parts()) {
          if (part.type === "file") {
            const chunks: Buffer[] = [];
            for await (const chunk of part.file) {
              chunks.push(chunk);
            }
            // Empty parts keep their slot: the client maps results back onto
            // its own file list by index, so dropping one here would label a
            // converted document with a different file's name.
            files.push({
              buffer: Buffer.concat(chunks),
              filename: sanitizeFilename(part.filename ?? "document.pdf"),
            });
          } else if (part.fieldname === "settings") {
            settingsRaw = part.value as string;
          } else if (part.fieldname === "clientJobId") {
            clientJobIdRaw = part.value as string;
          }
        }
      } catch (err) {
        const failure = multipartFailure(err);
        return reply.status(failure.status).send(failure.body);
      }

      // The id is also an object-key segment and a response header value after
      // hijack; the shared pattern keeps both safe (no CR/LF, no '..').
      const clientJobIdField = parseClientJobIdField(clientJobIdRaw);
      if (clientJobIdField === null) {
        return reply.status(400).send({ error: INVALID_CLIENT_JOB_ID_ERROR });
      }
      clientJobId = clientJobIdField ?? null;

      if (files.length === 0) {
        return reply.status(400).send({ error: "No PDF files provided" });
      }

      // Backstop only: the multipart iterator reads MAX_BATCH_SIZE per call and
      // busboy stops at the limit first, so this rarely fires.
      if (env.MAX_BATCH_SIZE > 0 && files.length > env.MAX_BATCH_SIZE) {
        return reply.status(400).send({
          error: `Too many files. Maximum batch size is ${env.MAX_BATCH_SIZE}`,
        });
      }

      let settings: z.infer<typeof settingsSchema>;
      try {
        const parsed = settingsRaw ? JSON.parse(settingsRaw) : {};
        const result = settingsSchema.safeParse(parsed);
        if (!result.success) {
          return reply
            .status(400)
            .send({ error: "Invalid settings", details: formatZodErrors(result.error.issues) });
        }
        settings = result.data;
      } catch {
        return reply.status(400).send({ error: "Settings must be valid JSON" });
      }

      if (opts.lockedFormat) {
        settings.format = opts.lockedFormat as typeof settings.format;
      }

      // The id names every document's pages under outputs/<jobId>-f<n>/,
      // which the public download route serves by id alone, so it is always
      // ours. A clientJobId only gets an alias row that SSE and cancel follow.
      const jobId = randomUUID();
      const progressJobId = clientJobId ?? jobId;

      // Reserve the row before the first progress write, which updates
      // whatever row has this id (#1554). No toolId: reconciliation treats a
      // non-terminal row with a tool id as queued work, and this inline run
      // has no queue entry.
      await db.insert(schema.jobs).values({
        id: jobId,
        userId: authUser.id,
        type: "batch",
        status: "processing",
        inputRefs: [],
      });
      if (clientJobId) {
        const claim = await claimBatchAlias({
          clientJobId,
          batchJobId: jobId,
          userId: authUser.id,
          toolId: opts.toolId,
        });
        // "attach" stays a conflict here: this route streams its ZIP and
        // keeps nothing a resent request could attach to.
        if (claim !== "claimed") {
          await db.delete(schema.jobs).where(eq(schema.jobs.id, jobId));
          return reply.status(409).send({ error: "Job ID already in use", code: "CONFLICT" });
        }
      }

      const results: Array<{ key: string; prefix: string; filename: string } | null> = new Array(
        files.length,
      ).fill(null);
      const errors: Array<{ filename: string; error: string }> = [];

      const settleFaultedBatch = async (
        failedFiles: number,
        batchErrors: Array<{ filename: string; error: string }>,
        message: string,
        code?: string,
      ) => {
        const applied = await failBatchJob({
          jobId,
          totalFiles: files.length,
          completedFiles: files.length,
          failedFiles,
          errors: batchErrors,
          message,
          ...(code ? { code } : {}),
        }).catch((settleErr) => {
          request.log.error({ err: settleErr, jobId }, "failed to settle a faulted PDF batch");
          return null;
        });
        if (applied === false) {
          request.log.warn(
            { jobId },
            "faulted PDF batch progress row was missing or already terminal; no terminal frame announced",
          );
        }
      };

      const publishProgress = (completedFiles: number, currentFile?: string) =>
        updateJobProgress({
          jobId,
          status: "processing",
          totalFiles: files.length,
          completedFiles,
          failedFiles: errors.length,
          errors,
          ...(currentFile ? { currentFile } : {}),
        });

      publishProgress(0);

      // Sequential on purpose: mupdf rasterization is synchronous and CPU-bound,
      // so interleaving documents mostly multiplies peak memory.
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        const childJobId = `${jobId}-f${i}`;
        try {
          publishProgress(i, file.filename);
          if (file.buffer.length === 0) {
            throw new PdfInputError("File is empty");
          }
          if (!isPdfBuffer(file.buffer)) {
            throw new PdfInputError("Invalid or corrupt PDF file");
          }
          const prefix = `outputs/${childJobId}`;
          const { filenames } = await renderPdfPages(file.buffer, settings, childJobId);
          const zipName = `${file.filename.replace(/\.pdf$/i, "")}-pages.zip`;
          const key = `${prefix}/${zipName}`;
          await putObject(key, await buildPagesZip(childJobId, filenames));
          results[i] = { key, prefix, filename: zipName };
        } catch (rawErr) {
          const err = normalizeOperationalWriteError(asDecoderOutOfMemory(rawErr));
          // A storage or infrastructure fault is not a bad document. Let it
          // reach the error handler (which logs it, reports it, and honors its
          // status) instead of telling the user their PDF is broken.
          const statusCode = (err as { statusCode?: unknown })?.statusCode;
          if (
            isDecoderUnavailable(err) ||
            hasServerErrorStatus(err) ||
            typeof statusCode === "number"
          ) {
            const resolvedStatus = typeof statusCode === "number" ? statusCode : 503;
            // But settle the progress row first: skipping the terminal frame
            // below left a client watching this job over SSE on "processing"
            // until the next restart (#1443). Guarded, so it never overwrites a
            // terminal row, and a failed settle can't mask the real fault.
            const safe = isSafeMessageError(err);
            const message =
              resolvedStatus >= 500 && !safe
                ? "Internal server error"
                : friendlyError(err instanceof Error ? err.message : String(err));
            await settleFaultedBatch(
              files.length,
              [...errors, { filename: "", error: message }],
              message,
              safe ? err.code : undefined,
            );
            // Nothing will be sent, so what this run already rendered (every
            // document up to this one) is only stranded storage with no jobs
            // row for retention to find. On a full workspace this is the space
            // the next request needs, so a failed delete is said out loud.
            await Promise.all(
              files.slice(0, i + 1).map((_, n) => {
                const prefix = `outputs/${jobId}-f${n}`;
                return deletePrefix(prefix).catch((cleanupErr) =>
                  request.log.warn(
                    { err: cleanupErr, jobId, prefix },
                    "faulted PDF batch cleanup failed",
                  ),
                );
              }),
            );
            if (isDecoderUnavailable(err)) {
              const unavailable = engineUnavailable(err);
              reportEngineUnavailable(unavailable, opts.toolId, request.log);
              return reply.status(unavailable.statusCode).send({
                error: unavailable.message,
                ...(unavailable.code !== undefined && { code: unavailable.code }),
              });
            }
            throw err;
          }

          // A file that fails mid-render leaves its already-written pages
          // stranded on the volume. Clear its prefix now so it doesn't wait
          // for the storage sweep.
          await deletePrefix(`outputs/${childJobId}`).catch((cleanupErr) =>
            request.log.warn(
              { err: cleanupErr, jobId, childJobId, toolId: opts.toolId },
              "cleanup of a failed PDF batch file failed",
            ),
          );

          const tooLarge = imageSizeLimitError(err);
          if (err instanceof PdfInputError || err instanceof PdfRenderTooLargeError) {
            errors.push({ filename: file.filename, error: err.message });
          } else if (tooLarge) {
            errors.push({ filename: file.filename, error: tooLarge.message });
          } else {
            request.log.error(
              { err, filename: file.filename, toolId: opts.toolId },
              "PDF batch file conversion failed",
            );
            // Generic on purpose: only messages this route authors are safe to
            // echo, and internal errors can carry absolute paths.
            errors.push({ filename: file.filename, error: "PDF conversion failed" });
          }
        }
      }

      if (errors.length === files.length) {
        // Awaited: this route owns the row, and until it is terminal it counts
        // against the user's concurrent-job limit (#1688, #2765).
        await settleFaultedBatch(errors.length, errors, "All files failed processing");
        // parseApiError on the client reads `error` and `details`, so the
        // per-file reasons have to ride in `details` to be seen at all.
        return reply.status(422).send({
          error: "All files failed processing",
          details: errors.map((e) => `${e.filename}: ${e.error}`),
          errors,
        });
      }

      const uniqueName = createUniqueNamer();
      const fileResultsMap: Record<string, string> = {};
      for (let i = 0; i < results.length; i++) {
        const entry = results[i];
        if (!entry) continue;
        entry.filename = uniqueName(entry.filename);
        fileResultsMap[String(i)] = entry.filename;
      }

      // Hijack and stream the ZIP response
      reply.hijack();
      reply.raw.writeHead(200, {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="batch-${opts.toolId}-${progressJobId.slice(0, 8)}.zip"`,
        "Transfer-Encoding": "chunked",
        "X-Job-Id": progressJobId,
        "X-File-Results": encodeURIComponent(JSON.stringify(fileResultsMap)),
        ...getSecurityHeaders(),
      });

      const archive = archiver("zip", { zlib: { level: 5 } });
      const openedStreams: Array<{ destroy?: (err?: Error) => void }> = [];

      // Headers are already out, so a failure here cannot change the status.
      // Destroy the socket rather than end() it: a clean end on a chunked
      // response is indistinguishable from success, and the client would keep
      // a truncated ZIP believing it complete.
      let streamError = null as Error | null;
      let rejectStream: ((err: Error) => void) | null = null;
      const streamDone = new Promise<void>((resolve, reject) => {
        rejectStream = reject;
        archive.on("end", resolve);
      });
      streamDone.catch(() => {});

      const failStream = (rawErr: unknown, msg: string) => {
        if (streamError) return;
        const normalized = normalizeOperationalWriteError(rawErr);
        const err = normalized instanceof Error ? normalized : new Error(String(normalized));
        streamError = err;
        request.log.error({ err, jobId }, msg);
        archive.abort();
        for (const s of openedStreams) {
          s.destroy?.();
        }
        rejectStream?.(err);
      };

      archive.on("error", (err) => failStream(err, "Archiver error during PDF batch processing"));
      const onReplyClose = () => {
        if (!archive.readableEnded) {
          failStream(
            new Error("Response stream closed before PDF batch ZIP finished"),
            "Response stream closed during PDF batch processing",
          );
        }
      };
      const onReplyError = (err: Error) =>
        failStream(err, "Response stream error during PDF batch processing");
      reply.raw.on("close", onReplyClose);
      reply.raw.on("error", onReplyError);
      // Keep reply.raw open until the terminal progress write settles (#1688,
      // #1555): ending the socket is what resolves the client's request, so
      // settling after pipe's default auto-end would race the next request's
      // concurrency check, and settling before the stream finishes would leave
      // the row completed when the ZIP stream fails.
      archive.pipe(reply.raw, { end: false });
      if (reply.raw.destroyed) {
        onReplyClose();
      }

      const normalizeSourceError = (err: unknown) =>
        isStorageServiceFault(err) ? normalizeS3ReadFault(err) : err;

      try {
        try {
          for (const entry of results) {
            if (!entry) continue;
            if (streamError) break;
            let stream: Awaited<ReturnType<typeof getObjectStream>>;
            try {
              stream = await getObjectStream(entry.key);
            } catch (err) {
              throw normalizeSourceError(err);
            }
            const entryStream = new PassThrough();
            // The local backend resolves the stream and only then emits ENOENT,
            // so the catch below never sees it. Without this listener the error
            // is unhandled and the request hangs instead of terminating. Never
            // hand archiver a stream that can emit 'error' directly: end the
            // PassThrough wrapper quietly after failStream aborts the archive.
            stream.on("error", (err: Error) => {
              failStream(
                normalizeSourceError(err),
                "Object stream error during PDF batch processing",
              );
              entryStream.end();
            });
            if (streamError) {
              (stream as { destroy?: () => void }).destroy?.();
              entryStream.destroy();
              break;
            }
            openedStreams.push(stream as { destroy?: (err?: Error) => void });
            stream.pipe(entryStream);
            archive.append(entryStream, { name: entry.filename });
          }
          if (!streamError) {
            void archive
              .finalize()
              .catch((err) =>
                failStream(err, "Failed to finalize ZIP during PDF batch processing"),
              );
          }
          await streamDone;
        } catch (err) {
          failStream(err, "Failed to stream ZIP entries during PDF batch processing");
        }

        // The per-page images and per-document ZIPs exist only to build the
        // response, which is now buffered into the archive stream. Delete them
        // before settling terminal progress so any reply.raw error during
        // cleanup still routes through settleFaultedBatch.
        await Promise.all(
          results.map((entry) =>
            entry
              ? deletePrefix(entry.prefix).catch((cleanupErr) =>
                  request.log.warn(
                    { err: cleanupErr, jobId, prefix: entry.prefix },
                    "failed to clean up temporary batch PDF prefix",
                  ),
                )
              : null,
          ),
        );

        if (streamError) {
          const message = isSafeMessageError(streamError)
            ? friendlyError(streamError.message)
            : "Failed to package batch results";
          await settleFaultedBatch(
            errors.length,
            [...errors, { filename: "", error: message }],
            message,
            isSafeMessageError(streamError) ? streamError.code : undefined,
          );
        } else {
          await updateJobProgress({
            jobId,
            status: "completed",
            totalFiles: files.length,
            completedFiles: files.length,
            failedFiles: errors.length,
            errors,
          }).catch((err) =>
            request.log.error({ err, jobId }, "failed to persist a PDF batch's terminal progress"),
          );
          await emitInlineBatchAudit(request, {
            totalFiles: files.length,
            completedFiles: files.length - errors.length,
            failedFiles: errors.length,
          });
        }
      } finally {
        reply.raw.removeListener("close", onReplyClose);
        reply.raw.removeListener("error", onReplyError);
      }

      if (streamError) {
        if (!reply.raw.destroyed) {
          reply.raw.once("error", () => {});
        }
        reply.raw.destroy(streamError);
      } else {
        reply.raw.end();
      }
    },
  );

  // ── Main processing endpoint ─────────────────────────────────
  app.post(basePath, async (request, reply) => {
    if (!(await requireToolAccess(request, reply, opts.toolId))) return reply;

    let fileBuffer: Buffer | null = null;
    let settingsRaw: string | null = null;

    try {
      const result = await readPdfFromParts(request);
      fileBuffer = result.fileBuffer;
      settingsRaw = result.settingsRaw;
    } catch (err) {
      const failure = multipartFailure(err);
      return reply.status(failure.status).send(failure.body);
    }

    if (!fileBuffer || fileBuffer.length === 0) {
      return reply.status(400).send({ error: "No PDF file provided" });
    }

    if (!isPdfBuffer(fileBuffer)) {
      return reply.status(400).send({ error: "Invalid or corrupt PDF file" });
    }

    let settings: z.infer<typeof settingsSchema>;
    try {
      const parsed = settingsRaw ? JSON.parse(settingsRaw) : {};
      const result = settingsSchema.safeParse(parsed);
      if (!result.success) {
        return reply
          .status(400)
          .send({ error: "Invalid settings", details: formatZodErrors(result.error.issues) });
      }
      settings = result.data;
    } catch {
      return reply.status(400).send({ error: "Settings must be valid JSON" });
    }

    if (opts.lockedFormat) {
      settings.format = opts.lockedFormat as typeof settings.format;
    }

    const jobId = randomUUID();
    try {
      const { pages, filenames, totalPages, selectedPages } = await renderPdfPages(
        fileBuffer,
        settings,
        jobId,
      );

      const zipFilename = "pdf-pages.zip";
      const zipBuffer = await buildPagesZip(jobId, filenames);
      await putObject(`outputs/${jobId}/${zipFilename}`, zipBuffer);
      const zipUrl = `/api/v1/download/${jobId}/${encodeURIComponent(zipFilename)}`;

      return reply.send({
        jobId,
        downloadUrl: zipUrl,
        originalSize: fileBuffer.length,
        processedSize: zipBuffer.length,
        pageCount: totalPages,
        selectedPages,
        format: settings.format,
        pages,
        zipUrl,
        zipSize: zipBuffer.length,
      });
    } catch (rawErr) {
      const err = normalizeOperationalWriteError(asDecoderOutOfMemory(rawErr));
      // Raised before the first page is written, so there is nothing to clear.
      if (err instanceof PdfInputError) {
        return reply.status(400).send({ error: err.message });
      }
      // No response will link to the pages written so far, and no jobs row
      // exists for retention or GDPR deletion to find them. On a full
      // workspace they are also the space the next request needs (#2158).
      await deletePrefix(`outputs/${jobId}`).catch((cleanupErr) =>
        request.log.warn(
          { err: cleanupErr, jobId, toolId: opts.toolId },
          "cleanup of a failed PDF conversion failed",
        ),
      );
      if (isDecoderUnavailable(err)) {
        const unavailable = engineUnavailable(err);
        reportEngineUnavailable(unavailable, opts.toolId, request.log);
        return reply.status(unavailable.statusCode).send({
          error: unavailable.message,
          ...(unavailable.code !== undefined && { code: unavailable.code }),
        });
      }
      if (hasServerErrorStatus(err)) throw err;
      if (err instanceof PdfRenderTooLargeError) {
        return reply.status(400).send({ error: err.message, code: err.code });
      }
      const tooLarge = imageSizeLimitError(err);
      if (tooLarge) return reply.status(400).send({ error: tooLarge.message });
      request.log.error({ err, toolId: opts.toolId }, "PDF conversion failed");
      return reply.status(422).send({
        error: "PDF conversion failed",
        details: stripInternalPaths(err instanceof Error ? err.message : "Unknown error"),
      });
    }
  });
}

export function registerPdfToImage(app: FastifyInstance) {
  registerPdfToImageRoute(app, { toolId: "pdf-to-image" });
}

/**
 * Register a "PDF to <format>" conversion preset that reuses the pdf-to-image
 * route logic (ZIP output, info/preview endpoints) with the format locked.
 */
export function registerPdfToImagePreset(
  app: FastifyInstance,
  toolId: string,
  lockedFormat: string,
) {
  registerPdfToImageRoute(app, { toolId, lockedFormat });
}
