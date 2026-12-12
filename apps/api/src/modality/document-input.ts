import { randomUUID } from "node:crypto";
import { mkdir, open, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  QpdfTimeoutError,
  qpdfAvailable,
  qpdfCheck,
  qpdfPageCount,
  qpdfRequiresPassword,
} from "@snapotter/doc-engine";
import { isEngineCrash } from "@snapotter/shared/server";
import type { FastifyBaseLogger } from "fastify";
import { env } from "../config.js";
import { isBinarySpawnFailure } from "../lib/binary-overrides.js";
import { stripInternalPaths } from "../lib/errors.js";
import { logger } from "../lib/logger.js";
import { type InputHandler, InputValidationError, type PreparedInput } from "./contract.js";

const ZIP_MAGIC = Buffer.from("PK");
/**
 * An encrypted OOXML package is an OLE2 compound file wrapping the encrypted
 * zip, so it fails the zip magic check the rest of the Office containers get.
 * Only a tool that can decrypt one opts in to accepting it.
 */
const OLE2_MAGIC = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);

/** instanceof plus a name check, so a future dual copy of doc-engine cannot silently revert timeouts to "damaged". */
function isQpdfTimeout(err: unknown): boolean {
  return (
    err instanceof QpdfTimeoutError || (err instanceof Error && err.name === "QpdfTimeoutError")
  );
}

function isAbortError(err: unknown): boolean {
  return err instanceof Error && (err.name === "AbortError" || err.message === "Canceled");
}

const PDF_DAMAGED = "PDF_DAMAGED";
const PDF_PASSWORD_PROTECTED = "PDF_PASSWORD_PROTECTED";

/**
 * Not used for a qpdf crash (`isEngineCrash`), which passes through as a
 * reported 500: qpdf faulting is our bug, not proof the upload is damaged
 * (#4684).
 */
function damagedPdfError(err: unknown): InputValidationError {
  return new InputValidationError(
    `Damaged PDF: ${err instanceof Error ? stripInternalPaths(err.message).slice(0, 300) : "structural check failed"}`,
    400,
    undefined,
    PDF_DAMAGED,
  );
}

/**
 * qpdf could not be started at all. `qpdfAvailable()` only checks that a
 * path resolved, so a QPDF_PATH pointing at a missing or non-executable file
 * passes it and every spawn then rejects with ENOENT or EACCES (#1310). That
 * is the operator's container, not the caller's file: say which variable to
 * fix instead of a masked 500 or a "Damaged PDF".
 */
function qpdfUnavailable(err: unknown): InputValidationError | null {
  if (!isBinarySpawnFailure(err)) return null;
  const converted = new InputValidationError(
    "PDF processing is unavailable on this server because qpdf could not be started.",
    503,
    "Check QPDF_PATH: it must point at an executable qpdf binary, or be unset to use the one in the container.",
    "ENGINE_UNAVAILABLE",
  );
  converted.cause = err;
  return converted;
}

export interface PdfPathValidationOptions {
  lenient?: boolean;
  rejectPasswordProtected?: boolean;
  signal?: AbortSignal;
  /**
   * Request-scoped logger for the one warn this validator emits (a qpdf
   * structural check that timed out and was skipped). Defaults to the process
   * logger (#1547).
   */
  log?: Pick<FastifyBaseLogger, "warn">;
}

/** Validate a PDF in place so large callers never need a Node.js Buffer. */
export async function validatePdfPath(
  filePath: string,
  opts: PdfPathValidationOptions = {},
): Promise<void> {
  opts.signal?.throwIfAborted();
  const handle = await open(filePath, "r");
  let failed = false;
  try {
    const header = Buffer.alloc(5);
    const { bytesRead } = await handle.read(header, 0, header.length, 0);
    if (bytesRead === 0) {
      throw new InputValidationError(
        "This file is empty (0 bytes). Choose a valid file and try again.",
      );
    }
    if (bytesRead < header.length || header.toString() !== "%PDF-") {
      throw new InputValidationError(
        "This file isn't a valid PDF (missing PDF header). Choose a valid PDF file and try again.",
      );
    }
  } catch (err) {
    failed = true;
    throw err;
  } finally {
    await handle.close().catch((closeErr: unknown) => {
      if (!failed) throw closeErr;
    });
  }

  opts.signal?.throwIfAborted();
  if (opts.lenient || !qpdfAvailable()) return;

  const qpdfOpts = opts.signal ? { signal: opts.signal } : undefined;

  let passwordProtected: boolean;
  try {
    passwordProtected = await qpdfRequiresPassword(filePath, ...(qpdfOpts ? [qpdfOpts] : []));
  } catch (err) {
    opts.signal?.throwIfAborted();
    if (isAbortError(err)) throw err;
    const unavailable = qpdfUnavailable(err);
    if (unavailable) throw unavailable;
    if (isEngineCrash(err)) throw err;
    if (!isQpdfTimeout(err)) throw damagedPdfError(err);
    // --requires-password only reads the encryption dictionary, so it does not
    // scale with content the way --check does: a stall here is anomalous (a
    // pathological xref forcing reconstruction, a dead disk, a crafted file),
    // not a big-but-healthy file outliving the budget. Fail closed with an
    // honest message rather than letting the raw QpdfTimeoutError become a 500,
    // mirroring the page-count probe below.
    throw new InputValidationError(
      "Could not inspect this PDF within the time limit. It may be malformed; try a different file.",
    );
  }
  opts.signal?.throwIfAborted();
  if (passwordProtected) {
    if (opts.rejectPasswordProtected) {
      throw new InputValidationError(
        "This PDF is password-protected. Unlock it first with the Unlock PDF tool, then try again.",
        400,
        undefined,
        PDF_PASSWORD_PROTECTED,
      );
    }
    // Without a password qpdf cannot safely inspect the structure or pages.
    return;
  }

  try {
    await qpdfCheck(filePath, ...(qpdfOpts ? [qpdfOpts] : []));
  } catch (err) {
    opts.signal?.throwIfAborted();
    if (isAbortError(err)) throw err;
    const unavailable = qpdfUnavailable(err);
    if (unavailable) throw unavailable;
    if (isEngineCrash(err)) throw err;
    if (!isQpdfTimeout(err)) throw damagedPdfError(err);
    // A big-but-healthy PDF on a slow host can outlive the check budget
    // (issue #920). That is inconclusive, not damage: proceed like the
    // password-protected branch above, where qpdf also cannot inspect the
    // structure. Tradeoff: a file crafted to stall qpdf passes this gate,
    // but every downstream engine (qpdf, ghostscript, LibreOffice, ...)
    // runs under its own timeout and fails loudly on a broken file.
    // A failed stat leaves bytes out rather than logging 0, which would read
    // as an empty PDF (an empty file is rejected before qpdf ever runs).
    const size = await stat(filePath)
      .then((s): number | undefined => s.size)
      .catch(() => undefined);
    // Goes through pino so the line reaches the log file and carries the
    // request binding when the caller has one (#1547).
    (opts.log ?? logger).warn(
      { err, filePath, bytes: size },
      "document-input: qpdf structural check timed out, skipping it",
    );
  }
  opts.signal?.throwIfAborted();

  if (env.MAX_PDF_PAGES > 0) {
    let pages: number;
    try {
      pages = await qpdfPageCount(filePath, ...(qpdfOpts ? [qpdfOpts] : []));
    } catch (err) {
      opts.signal?.throwIfAborted();
      if (isAbortError(err)) throw err;
      const unavailable = qpdfUnavailable(err);
      if (unavailable) throw unavailable;
      if (isEngineCrash(err)) throw err;
      if (!isQpdfTimeout(err)) throw damagedPdfError(err);
      // Fail closed: the cap is a resource guard, so a file that stalls the
      // page-count probe must not slip past it. Say so instead of a 500.
      throw new InputValidationError(
        `Could not count this PDF's pages within the time limit, and this server caps PDFs at ${env.MAX_PDF_PAGES} pages. Try a smaller file.`,
      );
    }
    opts.signal?.throwIfAborted();
    if (pages > env.MAX_PDF_PAGES) {
      throw new InputValidationError(
        `PDF has ${pages} pages, exceeding the maximum of ${env.MAX_PDF_PAGES}`,
      );
    }
  }
}

/**
 * Documents: header magic + qpdf structural check + page caps for PDFs
 * (spec 4.5/4.7). Office/EPUB containers get a zip-magic sanity check in
 * phase 3; deep validation happens when conversion engines consume them.
 * The "file" modality (csv/json/...) shares this handler as a passthrough.
 */
export class DocumentInputHandler implements InputHandler {
  async prepare(
    raw: Buffer,
    filename: string,
    opts: {
      scratchDir: string;
      lenient?: boolean;
      rejectPasswordProtected?: boolean;
      allowEncryptedOffice?: boolean;
      signal?: AbortSignal;
      log?: FastifyBaseLogger;
    },
  ): Promise<PreparedInput> {
    opts.signal?.throwIfAborted();
    if (raw.length === 0) {
      throw new InputValidationError(
        "This file is empty (0 bytes). Choose a valid file and try again.",
      );
    }
    const lower = filename.toLowerCase();
    // PDF-only consumers set rejectPasswordProtected. Do not let a misleading
    // client filename bypass their PDF magic and structural validation.
    if (opts.rejectPasswordProtected || lower.endsWith(".pdf")) {
      if (raw.subarray(0, 5).toString() !== "%PDF-") {
        throw new InputValidationError(
          "This file isn't a valid PDF (missing PDF header). Choose a valid PDF file and try again.",
        );
      }
      // When lenient, skip qpdfCheck + page-cap (repair-pdf's input is
      // intentionally damaged). The %PDF- header check above still runs.
      if (!opts.lenient && qpdfAvailable()) {
        const dir = join(opts.scratchDir, `qpdf-${randomUUID()}`);
        await mkdir(dir, { recursive: true });
        const p = join(dir, "input.pdf");
        try {
          opts.signal?.throwIfAborted();
          await writeFile(p, raw, { signal: opts.signal });
          await validatePdfPath(p, opts);
        } catch (err) {
          opts.signal?.throwIfAborted();
          throw err;
        } finally {
          await rm(dir, { recursive: true, force: true }).catch(() => {});
        }
      }
    } else if (
      [".docx", ".xlsx", ".pptx", ".epub", ".odt", ".ods", ".odp"].some((e) => lower.endsWith(e))
    ) {
      const zipped = raw.subarray(0, 2).equals(ZIP_MAGIC);
      const encryptedOffice =
        opts.allowEncryptedOffice === true && raw.subarray(0, 8).equals(OLE2_MAGIC);
      if (!zipped && !encryptedOffice) {
        throw new InputValidationError(
          "This file couldn't be opened as an Office or EPUB document. It may be damaged or in a different format.",
        );
      }
    }
    return { buffer: raw, filename };
  }
}
