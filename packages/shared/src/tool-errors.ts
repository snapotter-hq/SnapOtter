/**
 * Error classes shared by api, web, and the engine packages.
 *
 * SafeError: an error whose message was AUTHORED BY US and is safe to send to
 * Sentry verbatim. RULE: the message must be a CONSTANT string; anything
 * variable (exit codes, versions, counts) goes into `code` so Sentry grouping
 * stays stable. An HTTP status goes into `statusCode`, which the web reporter
 * sends as the `status_code` Sentry tag (#1351). Detection is by marker
 * property, not instanceof, so it survives error copying across module
 * boundaries.
 *
 * ToolInputError: the user's input was the problem (bad CSV, corrupt media).
 * Never reported to Sentry. Engine packages can import these helpers
 * directly; the raw marker form Object.assign(err, { isToolInputError: true })
 * remains the wire format for contexts where an import is undesirable, and
 * because instanceof is brittle across duplicate module instances.
 */
export type SafeErrorKind = "operational" | "bug";

export class SafeError extends Error {
  readonly isSafeMessage = true;
  readonly kind: SafeErrorKind;
  readonly code?: string;
  readonly statusCode?: number;

  constructor(
    message: string,
    opts: { kind?: SafeErrorKind; code?: string; statusCode?: number; cause?: unknown } = {},
  ) {
    super(message, opts.cause !== undefined ? { cause: opts.cause } : undefined);
    this.name = "SafeError";
    this.kind = opts.kind ?? "operational";
    this.code = opts.code;
    this.statusCode = opts.statusCode;
  }
}

/**
 * Marker-detected errors that were copied across module boundaries may lack
 * `kind`, `code`, or `statusCode`, so consumers must tolerate their absence.
 */
export function isSafeMessageError(err: unknown): err is SafeError {
  return err instanceof Error && (err as { isSafeMessage?: unknown }).isSafeMessage === true;
}

/**
 * The input has more pixels than a decoder will take (sharp's limitInputPixels,
 * Pillow's decompression-bomb check). One sentence for every decoder, so the
 * user reads the same reason whichever one refused the image.
 */
export const PIXEL_LIMIT_IMAGE_MESSAGE =
  "This image is too large to process. Reduce its dimensions and try again.";

/**
 * `code` is a constant, machine-readable reason (DOCUMENT_UNREADABLE). It rides
 * the failed job row and the 400 body, and the web app translates it from
 * `errors.codes`; without one the user sees the generic failure text (#4679).
 */
export class ToolInputError extends Error {
  readonly isToolInputError = true;
  readonly statusCode = 400;
  readonly code?: string;

  constructor(message: string, opts?: { cause?: unknown; code?: string }) {
    super(message, opts?.cause !== undefined ? { cause: opts.cause } : undefined);
    this.name = "ToolInputError";
    if (opts?.code !== undefined) this.code = opts.code;
  }
}

/** The input has more pixels than a decoder will take; see PIXEL_LIMIT_IMAGE_MESSAGE. */
export function pixelLimitImageError(cause?: unknown): ToolInputError {
  return new ToolInputError(PIXEL_LIMIT_IMAGE_MESSAGE, { cause, code: "IMAGE_TOO_LARGE" });
}

/**
 * The code of a ToolInputError built with one, or the code markToolInputError
 * gave a library's error. A marked error's own `code` is never read: it is
 * whatever that library set (an errno, an exit status), not ours.
 */
export function toolInputErrorCode(err: unknown): string | undefined {
  if (!isToolInputError(err)) return undefined;
  const code =
    err.name === "ToolInputError"
      ? (err as { code?: unknown }).code
      : (err as { toolInputCode?: unknown }).toolInputCode;
  return typeof code === "string" && code.length > 0 ? code : undefined;
}

export function isToolInputError(err: unknown): err is Error & { isToolInputError: true } {
  return err instanceof Error && (err as { isToolInputError?: unknown }).isToolInputError === true;
}

/**
 * Flags a library's error as the user's input fault in place. `code` is the
 * translatable reason (IMAGE_UNDECODABLE); it rides `toolInputCode` so the
 * library's own `code` stays as it was (#4734).
 */
export function markToolInputError<E extends Error>(err: E, code?: string): E {
  return Object.assign(err, { isToolInputError: true }, code ? { toolInputCode: code } : {});
}

/**
 * True when the error carries a 5xx `statusCode` (storage full, engine
 * unavailable, ...). Tool routes rethrow these from their catch-all so the
 * error handler answers with the real status instead of a 422 that blames the
 * user's file.
 */
export function hasServerErrorStatus(err: unknown): err is Error & { statusCode: number } {
  const code = (err as { statusCode?: unknown } | null)?.statusCode;
  return err instanceof Error && typeof code === "number" && code >= 500 && code <= 599;
}

/**
 * The `code` a text-extraction tool answers with when the PDF has no text layer
 * (a scan). The web app keys its "run OCR instead" offer on it, since the
 * message is prose and gets reworded or translated.
 */
export const NO_TEXT_LAYER_CODE = "NO_TEXT_LAYER";

/**
 * The `code` the image-extraction tool answers with when a PDF has no image
 * objects left after the page range and minimum-size filter. A panel can key
 * its next step (render the pages instead) on it, since the message is prose.
 */
export const NO_EMBEDDED_IMAGES_CODE = "NO_EMBEDDED_IMAGES";
