import { createReadStream } from "node:fs";
import { join } from "node:path";
import type { MultipartFile } from "@fastify/multipart";
import { parsePdfPageSpec } from "@snapotter/ai";
import { qpdfAvailable, qpdfPageCount } from "@snapotter/doc-engine";
import { isToolInputError } from "@snapotter/shared";
import type { FastifyBaseLogger } from "fastify";
import { validatePdfPath } from "../modality/document-input.js";
import { sanitizeFilename } from "./filename.js";
import { logger } from "./logger.js";
import { copyReadableToFile, deleteObject, putObjectStream } from "./object-storage.js";

export interface SpooledMultipartFile {
  path: string;
  filename: string;
  size: number;
}

export function configuredUploadLimit(maxUploadSizeMb: number): number | undefined {
  if (!Number.isFinite(maxUploadSizeMb) || maxUploadSizeMb <= 0) return undefined;
  return Math.floor(maxUploadSizeMb * 1024 * 1024);
}

/** Stream a multipart file to request scratch without accumulating chunks. */
export async function spoolMultipartFile(
  part: MultipartFile,
  scratchDir: string,
  index: number,
  opts: { maxBytes?: number; signal?: AbortSignal } = {},
): Promise<SpooledMultipartFile> {
  const filename = sanitizeFilename(part.filename || "file");
  const path = join(scratchDir, `${index}-${filename}`);
  const size = await copyReadableToFile(part.file, path, opts);
  return { path, filename, size };
}

/** Read the pages selection out of an ocr-pdf settings object, defaulting to all pages. */
export function ocrPdfPagesSetting(settings: unknown): string {
  if (typeof settings !== "object" || settings === null) return "all";
  const pages = (settings as { pages?: unknown }).pages;
  return typeof pages === "string" && pages.length > 0 ? pages : "all";
}

/**
 * Resolve a page selection against the PDF's real page count before the job is
 * queued, so an over-limit selection is a 400 instead of a 202 that fails in
 * the worker. A qpdf probe failure leaves the cap to the worker's backstop; a
 * rejected selection is rethrown as the caller's ToolInputError.
 */
export async function assertOcrPdfPageSelection(
  filePath: string,
  pages: string,
  opts: {
    maxPages?: number;
    signal?: AbortSignal;
    log?: Pick<FastifyBaseLogger, "warn">;
  } = {},
): Promise<void> {
  if (!qpdfAvailable()) return;
  try {
    const totalPages = await qpdfPageCount(
      filePath,
      opts.signal ? { signal: opts.signal } : undefined,
    );
    parsePdfPageSpec(pages, totalPages, opts.maxPages);
  } catch (err) {
    if (isToolInputError(err)) throw err;
    opts.signal?.throwIfAborted();
    if (err instanceof Error && err.name === "AbortError") throw err;
    (opts.log ?? logger).warn(
      { err },
      "PDF OCR page-count probe failed; leaving the selection cap to the worker",
    );
  }
}

/** Validate a spooled PDF by path, then stream the same bytes to its final object ref. */
export async function storeValidatedOcrPdf(
  file: SpooledMultipartFile,
  key: string,
  opts: {
    maxBytes: number;
    signal?: AbortSignal;
    beforeStore?: () => Promise<void>;
    log?: Pick<FastifyBaseLogger, "warn">;
  },
): Promise<number> {
  await validatePdfPath(file.path, {
    rejectPasswordProtected: true,
    signal: opts.signal,
    log: opts.log,
  });
  await opts.beforeStore?.();
  const stream = createReadStream(file.path);
  try {
    let written: number;
    try {
      written = await putObjectStream(key, stream, opts);
    } finally {
      stream.on("error", () => {});
      if (!stream.destroyed) {
        stream.destroy();
      }
    }
    if (written !== file.size) {
      throw new Error(`OCR PDF scratch file changed size (${file.size} to ${written} bytes)`);
    }
    return written;
  } catch (error) {
    await deleteObject(key).catch((err) => {
      (opts.log ?? logger).warn({ err, key }, "Failed to delete failed OCR PDF upload");
    });
    throw error;
  }
}
