import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { open, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { resolveFfmpeg } from "@snapotter/media-engine";
import { hasServerErrorStatus, isSafeMessageError, SafeError } from "@snapotter/shared";
import { wrapWithMemoryLimit } from "@snapotter/shared/server";
import sharp from "sharp";
import { isBinarySpawnFailure } from "./binary-overrides.js";
import { friendlyError } from "./errors.js";
import { isRawExtension } from "./file-validation.js";
import { logger } from "./logger.js";
import { normalizeOperationalWriteError } from "./object-storage.js";

const execFileAsync = promisify(execFile);

/**
 * A decoder CLI is not installed or could not be started. That is the
 * operator's container, not the caller's file, so it carries the same 503
 * ENGINE_UNAVAILABLE the media and document input handlers use instead of the
 * plain Error a corrupt upload produces (#795). As a SafeError with a status,
 * the global error handler logs it, reports it, and shows its message. The
 * decoders also use it when the server runs out of memory mid-decode, for the
 * same reason (#1577, #1751).
 */
export class DecoderUnavailableError extends SafeError {
  constructor(message: string, cause?: unknown) {
    super(message, { kind: "operational", code: "ENGINE_UNAVAILABLE", statusCode: 503, cause });
    this.name = "DecoderUnavailableError";
  }
}

/**
 * The server ran out of memory mid-decode. Still ENGINE_UNAVAILABLE, so every
 * route that answers a missing decoder with a 503 answers this one the same
 * way (#1577), but named apart so reporting doesn't fold an intermittent
 * fault into a permanent one (#1628).
 */
export class DecoderOutOfMemoryError extends DecoderUnavailableError {
  constructor(message: string, cause?: unknown) {
    super(message, cause);
    this.name = "DecoderOutOfMemoryError";
  }
}

/**
 * A missing decoder is the server's fault, not the upload's. Routes that
 * answer a decode failure with a 4xx check this first and rethrow, so the
 * global handler answers 503 and logs and reports it (#795, #1428). Marker
 * check rather than instanceof, per the SafeError convention in
 * @snapotter/shared.
 */
export function isDecoderUnavailable(err: unknown): boolean {
  return isSafeMessageError(err) && err.code === "ENGINE_UNAVAILABLE";
}

const fallbackReported = new Set<string>();
export const __test_clearFallbackReported = () => fallbackReported.clear();

export function noteDecoderFallback(
  err: unknown,
  format: string,
  log?: { warn: (obj: object, msg: string) => void },
): void {
  if (isDecoderUnavailable(err)) {
    const key = `${format}-fallback`;
    if (!fallbackReported.has(key) || process.env.NODE_ENV === "test") {
      (log ?? logger).warn({ err, format }, "CLI decoder unavailable, taking Sharp fallback");
      fallbackReported.add(key);
    }
  }
}

const MAX_CAUSE_MESSAGE = 240;

function decodeCauseMessage(err: unknown): string {
  const message = err instanceof Error ? err.message : err == null ? "" : String(err);
  const cleaned = friendlyError(message).replace(/\s+/g, " ").trim();
  if (cleaned.length <= MAX_CAUSE_MESSAGE) return cleaned;
  return `${cleaned.slice(0, MAX_CAUSE_MESSAGE).trimEnd()}...`;
}

/**
 * The user-facing `details` for a CLI-decoded format whose decoder and Sharp
 * fallback both failed (#4072). Both causes matter: the decoder's error says
 * why the format failed, and the probe's says why reading it directly did not
 * work. Without the second, a 422 hides that a fallback was even attempted.
 * Each cause is path-scrubbed and bounded so raw stderr and stack traces never
 * reach the client.
 */
export function cliDecodeFailureDetails(decodeErr: unknown, probeErr?: unknown): string {
  const decoder = decodeCauseMessage(decodeErr) || "unknown error";
  const details = `CLI decoder failed: ${decoder}`;
  const fallback = decodeCauseMessage(probeErr);
  return fallback ? `${details} Fallback also failed: ${fallback}` : details;
}

/**
 * The error for a probe loop that found no working decoder. Only "every
 * candidate failed to spawn" proves the decoder is absent; a `--version` that
 * timed out on a loaded host or exited non-zero means it is there but unwell,
 * so that stays a plain Error rather than telling the operator to install
 * something they already have.
 */
export function noDecoderFound(message: string, probeFailures: unknown[]): Error {
  for (const err of probeFailures) {
    const outOfMemory = asDecoderOutOfMemory(err);
    if (outOfMemory !== err) return outOfMemory as Error;
  }
  const notInstalled = probeFailures.every(cannotStart);
  if (notInstalled) return new DecoderUnavailableError(message, probeFailures.at(-1));
  return new Error(message, { cause: probeFailures.find((err) => !cannotStart(err)) });
}

/**
 * A decoder binary that exists on PATH at probe time can still fail to start
 * (removed since, not executable, wrong architecture), and a decoder with no
 * probe (ffmpeg for EXR) is only ever found by spawning it. Both reject with a
 * spawn syscall; everything else is the decoder's verdict on the file.
 */
export function asDecoderUnavailable(err: unknown): unknown {
  if (err instanceof DecoderUnavailableError) return err;
  if (cannotStart(err)) {
    return new DecoderUnavailableError(
      "An image decoder on this server could not be started. Check that the container's decoder binaries are installed and executable.",
      err,
    );
  }
  if (lacksFormatSupport(err)) {
    return new DecoderUnavailableError(
      blockedBySecurityPolicy(err)
        ? "An image decoder on this server has no support for this format because ImageMagick's security policy (policy.xml) blocks it."
        : "An image decoder on this server has no support for this format. Check the container's decoder packages (ImageMagick delegates, libheif plugins).",
      err,
    );
  }
  return err;
}

/**
 * The binary never ran: a failed spawn, or exit 127, which from a shell-less
 * execFile means its shared libraries wouldn't load (#1429).
 */
function cannotStart(err: unknown): boolean {
  return isBinarySpawnFailure(err) || (err as { code?: unknown } | null)?.code === 127;
}

const POLICY_BLOCKED = /not allowed by the security policy/i;

/**
 * Ghostscript's own fatal banner on a bad PostScript/EPS input, or an
 * ImageMagick 7 `FailedToExecuteCommand` line carrying exit status 1 (`256`
 * from waitpid, or `1`) rather than `/bin/sh`'s exit 127 (`32512`).
 * ImageMagick 7 follows every non-zero Ghostscript exit with
 * `FailedToExecuteCommand `'gs' ...'`, so `FailedToExecuteCommand` naming `gs`
 * only means Ghostscript was missing when Ghostscript itself never ran (#1461).
 */
const GHOSTSCRIPT_VERDICT =
  /Ghostscript.*Unrecoverable error|FailedToExecuteCommand\s+[`"']*gs\b[^\r\n]*\((?:256|1)\)/i;

/**
 * The decoder ran but can't handle the format at all, so it never judged the
 * file: ImageMagick without the delegate, blocked by policy.xml, or missing
 * Ghostscript (#1461), or libheif without its HEVC/AV1 plugin (newer and
 * 1.15-1.17 wording, heif-enc missing an encoder plugin (#3884), and a build
 * without plugin loading). Only stderr is read: the command line in the error
 * message carries a temp path derived from the upload (#1429).
 */
const MISSING_SUPPORT =
  /no decode delegate for this image format|delegate library support not built-in|not allowed by the security policy|FailedToExecuteCommand\s+[`"']*gs\b|No decoding plugin installed|No decoder for this image format|No [A-Z0-9]+ encoder available|Unsupported feature: Unsupported codec|Support for this compression format has not been built in/i;

function blockedBySecurityPolicy(err: unknown): boolean {
  const stderr = (err as { stderr?: unknown } | null)?.stderr;
  return stderr !== undefined && POLICY_BLOCKED.test(String(stderr));
}

function hasGhostscriptVerdict(err: unknown): boolean {
  const stderr = (err as { stderr?: unknown } | null)?.stderr;
  return stderr !== undefined && GHOSTSCRIPT_VERDICT.test(String(stderr));
}

export function lacksFormatSupport(err: unknown): boolean {
  const stderr = (err as { stderr?: unknown } | null)?.stderr;
  if (stderr === undefined || hasGhostscriptVerdict(err)) return false;
  return MISSING_SUPPORT.test(String(stderr));
}

/**
 * The server running out of memory mid-decode, which says nothing about the
 * upload. It gets the same 503 ENGINE_UNAVAILABLE as a missing decoder, so
 * every caller that already lets isDecoderUnavailable through answers it that
 * way instead of a 422 blaming the file (#1577). The message doesn't promise a
 * retry will work: with no pixel limits passed, a very large image can exhaust
 * memory every time.
 *
 * - V8 unable to allocate a buffer for the decoded output.
 * - SIGKILL, the kernel OOM killer's signal. execFile's own timeout and abort
 *   send SIGTERM, which is often a hostile file, so that stays out.
 * - libheif's "Allocating <n> bytes failed", which only fires after the size
 *   passed libheif's security limits (#1629). Security limits share the
 *   "Memory allocation error" heading but are the file's fault, so the match
 *   is on "failed".
 * - A decoder thread that couldn't start: an abort on std::system_error
 *   "Resource temporarily unavailable" (EAGAIN from pthread_create), or
 *   libgomp's "Thread creation failed" (#1751). In a container that's as
 *   often a pids or thread limit as memory, so it gets its own message.
 *
 * The libheif and thread shapes are stderr from the shipped image under
 * `ulimit -v`: heif-dec, and ImageMagick decoding a HEIC through libheif.
 * Not matched: an uncaught std::bad_alloc and ImageMagick's "memory
 * allocation failed", since nothing bounds those allocations and a crafted
 * file can raise them on a healthy host, and ImageMagick's "cache resources
 * exhausted", which our own -limit flags produce. For child processes, stderr
 * is read rather than the message, which adds the command line; for in-process
 * Sharp errors (no stderr or cmd), the message itself carries libheif's error
 * (#3837).
 */
const LIBHEIF_ALLOCATION_FAILED = /\bAllocating \d+ bytes failed\b/;

// V8 raises a RangeError for a buffer it cannot allocate. "Array buffer
// allocation failed" is the out-of-memory wording. "Invalid typed array length:
// N" carries the requested size, so only a size past 2^31 is an allocation the
// server could not hold. A negative or small N is a caller bug, and the bare
// "Invalid array buffer length" is raised for both a negative and an oversized
// length, so it cannot be told apart and is left as an ordinary error.
const BUFFER_ALLOCATION_FAILED = /^Array buffer allocation failed/;
const TYPED_ARRAY_TOO_LARGE = /^Invalid typed array length: (\d+)$/;
const MIN_OUT_OF_MEMORY_LENGTH = 2 ** 31;

function isBufferAllocationFailure(message: string): boolean {
  if (BUFFER_ALLOCATION_FAILED.test(message)) return true;
  const size = TYPED_ARRAY_TOO_LARGE.exec(message)?.[1];
  return size !== undefined && Number(size) >= MIN_OUT_OF_MEMORY_LENGTH;
}
const THREAD_START_ABORTED =
  /instance of 'std::system_error'\s+what\(\):\s+Resource temporarily unavailable/;
const OPENMP_THREAD_FAILED = /libgomp: Thread creation failed: Resource temporarily unavailable/;

export function asDecoderOutOfMemory(err: unknown): unknown {
  if (err instanceof DecoderOutOfMemoryError) return err;
  const { cmd, signal, stderr } = (err ?? {}) as {
    cmd?: unknown;
    signal?: unknown;
    stderr?: unknown;
  };
  const decoderOutput =
    typeof stderr === "string" ? stderr : Buffer.isBuffer(stderr) ? stderr.toString("utf8") : "";
  if (
    (signal === "SIGABRT" && THREAD_START_ABORTED.test(decoderOutput)) ||
    OPENMP_THREAD_FAILED.test(decoderOutput)
  ) {
    return new DecoderOutOfMemoryError(
      "The image decoder couldn't start its decoding threads. The server hit a memory, thread or process limit.",
      err,
    );
  }
  const inProcessMessage =
    stderr === undefined &&
    cmd === undefined &&
    err instanceof Error &&
    !err.message.startsWith("Command failed:")
      ? err.message
      : "";
  const outOfMemory =
    (err instanceof RangeError && isBufferAllocationFailure(err.message)) ||
    signal === "SIGKILL" ||
    LIBHEIF_ALLOCATION_FAILED.test(decoderOutput) ||
    LIBHEIF_ALLOCATION_FAILED.test(inProcessMessage);
  if (!outOfMemory) return err;
  return new DecoderOutOfMemoryError(
    "The image decoder ran out of memory decoding this image, or was killed. The image may need more memory than this server has.",
    err,
  );
}

/**
 * asDecoderOutOfMemory plus the allocation failures of cjxl and heif-enc under
 * SUBPROCESS_MEMORY_LIMIT_MB (#5263). The decoder rule leaves an uncaught
 * std::bad_alloc alone because a crafted upload can raise one. An encoder's
 * input is a PNG the server produced (Sharp or an AI sidecar), never the
 * uploaded bytes, so an allocation failure there is about the server's memory.
 *
 * - heif-enc: an abort on std::bad_alloc, or x265's "memory allocation
 *   failure, aborting encode" (exit 1).
 * - cjxl: SIGILL on `JXL_CHECK: bytes_.get()`, libjxl 0.7's null check right
 *   after AllocateArray in lib/jxl/image.cc.
 *
 * Shapes are stderr from the shipped image encoding 24 MP under `ulimit -v`.
 */
const ENCODER_BAD_ALLOC = /instance of 'std::bad_alloc'/;
const X265_ALLOCATION_FAILED = /memory allocation failure, aborting encode/;
const LIBJXL_ALLOCATION_FAILED = /JXL_CHECK: bytes_\.get\(\)/;

export function asEncoderOutOfMemory(err: unknown): unknown {
  const decoderVerdict = asDecoderOutOfMemory(err);
  if (decoderVerdict !== err) return decoderVerdict;
  const { signal, stderr } = (err ?? {}) as { signal?: unknown; stderr?: unknown };
  const encoderOutput =
    typeof stderr === "string" ? stderr : Buffer.isBuffer(stderr) ? stderr.toString("utf8") : "";
  const outOfMemory =
    (signal === "SIGABRT" && ENCODER_BAD_ALLOC.test(encoderOutput)) ||
    X265_ALLOCATION_FAILED.test(encoderOutput) ||
    (signal === "SIGILL" && LIBJXL_ALLOCATION_FAILED.test(encoderOutput));
  if (!outOfMemory) return err;
  return new DecoderOutOfMemoryError(
    "The image encoder ran out of memory encoding this image. If SUBPROCESS_MEMORY_LIMIT_MB is set, it may be too low for an image this size.",
    err,
  );
}

/** Killed or timed out, or exited 0 without writing its output: no verdict either way. */
function inconclusive(err: unknown): boolean {
  const e = err as { killed?: unknown; signal?: unknown; code?: unknown; syscall?: unknown } | null;
  if (e?.killed === true || (typeof e?.signal === "string" && e.signal !== "")) return true;
  return e?.code === "ENOENT" && e.syscall === "open";
}

function unavailable(err: unknown): boolean {
  return err instanceof DecoderUnavailableError || cannotStart(err) || lacksFormatSupport(err);
}

/**
 * The error a failed fallback chain surfaces: the first decoder that actually
 * judged the file, so a real rejection keeps its 422 even when a later
 * fallback can't read the format at all. With no verdict, a decoder that ran
 * out of memory, then the first that was unavailable (the chain's own
 * decoder, named in the cause), which the caller turns into a 503 (#1429).
 * Out of memory goes first among those so a killed decoder followed by one
 * without the delegate reads as the server's memory, not a missing package,
 * and is reported as the intermittent fault it is (#1751). A real verdict
 * still wins over it: the other decoder judged the file.
 */
function chainFailure(failures: unknown[]): unknown {
  const verdict = failures.find(
    (err) => !unavailable(err) && !inconclusive(err) && !outOfMemory(err),
  );
  return verdict ?? failures.find(outOfMemory) ?? failures.find(unavailable) ?? failures[0];
}

function outOfMemory(err: unknown): boolean {
  return err instanceof DecoderOutOfMemoryError || asDecoderOutOfMemory(err) !== err;
}

export interface DecodeSafetyOptions {
  /** Maximum decoded width * height accepted by this operation. */
  maxPixels?: number;
  /** Maximum decoded width or height accepted by this operation. */
  maxDimension?: number;
  /** Cancels external decoder processes when the owning job is canceled. */
  signal?: AbortSignal;
}

function commandOptions(options: DecodeSafetyOptions, timeout: number) {
  return { timeout, signal: options.signal };
}

function assertDimensionsWithinLimit(
  width: number | undefined,
  height: number | undefined,
  options: DecodeSafetyOptions,
): void {
  if (width === undefined || height === undefined || width <= 0 || height <= 0) {
    return;
  }
  if (
    options.maxDimension !== undefined &&
    (width > options.maxDimension || height > options.maxDimension)
  ) {
    throw new Error(
      `Decoded image exceeds the ${options.maxDimension.toLocaleString("en-US")} pixel dimension safety limit (${width.toLocaleString("en-US")}x${height.toLocaleString("en-US")})`,
    );
  }
  if (options.maxPixels !== undefined && width * height > options.maxPixels) {
    throw new Error(
      `Decoded image exceeds the ${options.maxPixels.toLocaleString("en-US")} pixel safety limit (${width}x${height})`,
    );
  }
}

async function assertDecodedWithinLimit(
  buffer: Buffer,
  options: DecodeSafetyOptions,
): Promise<Buffer> {
  options.signal?.throwIfAborted();
  if (options.maxPixels !== undefined || options.maxDimension !== undefined) {
    try {
      const metadata = await sharp(buffer, {
        limitInputPixels: options.maxPixels ?? false,
      }).metadata();
      assertDimensionsWithinLimit(metadata.width, metadata.height, options);
    } catch (error) {
      options.signal?.throwIfAborted();
      throw asDecoderOutOfMemory(error);
    }
  }
  options.signal?.throwIfAborted();
  return buffer;
}

interface ImageDimensions {
  width: number;
  height: number;
}

function readKnownEncodedDimensions(buffer: Buffer, format: string): ImageDimensions | undefined {
  if (format === "qoi" && buffer.length >= 14) {
    return { width: buffer.readUInt32BE(4), height: buffer.readUInt32BE(8) };
  }
  if (format === "psd" && buffer.length >= 22 && buffer.subarray(0, 4).toString() === "8BPS") {
    return { width: buffer.readUInt32BE(18), height: buffer.readUInt32BE(14) };
  }
  if (format === "tga" && buffer.length >= 18) {
    return { width: buffer.readUInt16LE(12), height: buffer.readUInt16LE(14) };
  }
  if (format === "bmp" && buffer.length >= 26 && buffer.subarray(0, 2).toString() === "BM") {
    const dibSize = buffer.readUInt32LE(14);
    if (dibSize === 12) {
      return { width: buffer.readUInt16LE(18), height: buffer.readUInt16LE(20) };
    }
    return { width: Math.abs(buffer.readInt32LE(18)), height: Math.abs(buffer.readInt32LE(22)) };
  }
  if (format === "dds" && buffer.length >= 20 && buffer.subarray(0, 4).toString() === "DDS ") {
    return { width: buffer.readUInt32LE(16), height: buffer.readUInt32LE(12) };
  }
  if ((format === "ico" || format === "cur") && buffer.length >= 6) {
    const count = buffer.readUInt16LE(4);
    let largest: ImageDimensions | undefined;
    for (let index = 0; index < count && 6 + index * 16 + 16 <= buffer.length; index++) {
      const offset = 6 + index * 16;
      const width = buffer[offset] || 256;
      const height = buffer[offset + 1] || 256;
      if (!largest || width * height > largest.width * largest.height) largest = { width, height };
    }
    return largest;
  }
  if (format === "hdr") {
    const match = buffer
      .subarray(0, Math.min(buffer.length, 64 * 1024))
      .toString("ascii")
      .match(/[+-]Y\s+(\d+)\s+[+-]X\s+(\d+)/i);
    if (match) return { width: Number(match[2]), height: Number(match[1]) };
  }
  if (format === "ppm" || format === "pgm" || format === "pbm") {
    const header = buffer.subarray(0, Math.min(buffer.length, 64 * 1024)).toString("ascii");
    if (/^P7(?:\s|$)/.test(header)) {
      const width = header.match(/^WIDTH\s+(\d+)/im)?.[1];
      const height = header.match(/^HEIGHT\s+(\d+)/im)?.[1];
      if (width && height) return { width: Number(width), height: Number(height) };
    } else {
      const tokens = header
        .replace(/#[^\r\n]*/g, " ")
        .trim()
        .split(/\s+/);
      if (/^P[1-6]$/.test(tokens[0] ?? "") && tokens[1] && tokens[2]) {
        return { width: Number(tokens[1]), height: Number(tokens[2]) };
      }
    }
  }
  if (format === "dpx" && buffer.length >= 780) {
    const magic = buffer.subarray(0, 4).toString("ascii");
    if (magic === "SDPX") {
      return { width: buffer.readUInt32BE(772), height: buffer.readUInt32BE(776) };
    }
    if (magic === "XPDS") {
      return { width: buffer.readUInt32LE(772), height: buffer.readUInt32LE(776) };
    }
  }
  if (format === "fits") {
    const header = buffer.subarray(0, Math.min(buffer.length, 1024 * 1024)).toString("ascii");
    const width = header.match(/(?:^|\s)NAXIS1\s*=\s*(\d+)/)?.[1];
    const height = header.match(/(?:^|\s)NAXIS2\s*=\s*(\d+)/)?.[1];
    if (width && height) return { width: Number(width), height: Number(height) };
  }
  if (format === "eps") {
    // BoundingBox is normally near the prolog, or near the trailer when the
    // prolog says `(atend)`. Avoid duplicating a potentially large EPS buffer
    // as a JavaScript string just to inspect those two regions.
    const sampleSize = 1024 * 1024;
    const source =
      buffer.length <= sampleSize * 2
        ? buffer.toString("latin1")
        : `${buffer.subarray(0, sampleSize).toString("latin1")}\n${buffer
            .subarray(buffer.length - sampleSize)
            .toString("latin1")}`;
    const matches = [
      ...source.matchAll(
        /^%%(?:HiRes)?BoundingBox:\s*(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)/gim,
      ),
    ];
    const match = matches.at(-1);
    if (match) {
      // EPS is rasterized by this module at 300 DPI; bounding boxes use points.
      return {
        width: Math.ceil(((Number(match[3]) - Number(match[1])) * 300) / 72),
        height: Math.ceil(((Number(match[4]) - Number(match[2])) * 300) / 72),
      };
    }
  }
  return undefined;
}

async function preflightEncodedDimensions(
  buffer: Buffer,
  format: string,
  ext: string | undefined,
  options: DecodeSafetyOptions,
): Promise<void> {
  if (options.maxPixels === undefined && options.maxDimension === undefined) return;
  options.signal?.throwIfAborted();

  const known = readKnownEncodedDimensions(buffer, format);
  if (
    known &&
    Number.isFinite(known.width) &&
    Number.isFinite(known.height) &&
    known.width > 0 &&
    known.height > 0
  ) {
    assertDimensionsWithinLimit(known.width, known.height, options);
    return;
  }

  // ExifTool reads container metadata without rasterizing pixels and supports
  // the hard-to-parse formats here (camera RAW, EXR, JXL and JPEG 2000). It is
  // part of every supported container image alongside these decoders.
  const id = randomUUID();
  const cleanExt = ext?.toLowerCase().replace(/[^a-z0-9]/g, "");
  const candidateExt =
    format === "raw"
      ? cleanExt && isRawExtension(cleanExt)
        ? cleanExt
        : format
      : cleanExt || format;
  const safeExt = (candidateExt || "img").replace(/[^a-z0-9]/gi, "") || "img";
  const inputPath = join(tmpdir(), `dimensions-${id}.${safeExt}`);
  let exiftoolFailure: unknown;
  try {
    try {
      await writeTempExclusive(inputPath, buffer);
    } catch (error) {
      options.signal?.throwIfAborted();
      const classified = normalizeOperationalWriteError(asDecoderOutOfMemory(error));
      if (
        classified instanceof DecoderOutOfMemoryError ||
        (hasServerErrorStatus(classified) && !isDecoderUnavailable(classified))
      ) {
        throw classified;
      }
      throw new DecoderUnavailableError(
        "The server could not write a temporary file to check image dimensions.",
        isSafeMessageError(classified) && classified.cause !== undefined
          ? classified.cause
          : classified,
      );
    }
    try {
      const { stdout } = await execFileAsync(
        ...wrapWithMemoryLimit("exiftool", [
          "-fast2",
          "-s3",
          "-ImageWidth",
          "-ImageHeight",
          inputPath,
        ]),
        {
          timeout: 15_000,
          maxBuffer: 64 * 1024,
          signal: options.signal,
        },
      );
      const values = String(stdout).trim().split(/\s+/).map(Number);
      if (values.length >= 2 && values.every((v) => Number.isFinite(v) && v > 0)) {
        assertDimensionsWithinLimit(values[0], values[1], options);
        return;
      }
    } catch (error) {
      options.signal?.throwIfAborted();
      if (isImageSafetyError(error)) throw error;
      // Without exiftool the safety limits can't be checked at all, whatever
      // the file: that's the host, not the upload (#1428).
      if (
        ((error as NodeJS.ErrnoException).code === "ENOENT" && isBinarySpawnFailure(error)) ||
        shellFoundNoExiftool(error)
      ) {
        throw new DecoderUnavailableError(
          "No exiftool found. Install exiftool (libimage-exiftool-perl) to check image dimensions safely.",
          error,
        );
      }
      const unavailable = asDecoderUnavailable(asDecoderOutOfMemory(error));
      if (unavailable !== error) throw unavailable;
      if (inconclusive(error)) {
        throw new DecoderUnavailableError(
          "Exiftool timed out or was terminated before it could check image dimensions.",
          error,
        );
      }
      exiftoolFailure = error;
    }
  } finally {
    await rm(inputPath, { force: true }).catch(() => {});
  }

  throw new Error(
    `Cannot safely decode ${format.toUpperCase()}: encoded dimensions are unavailable for the configured image safety limits`,
    exiftoolFailure !== undefined ? { cause: exiftoolFailure } : undefined,
  );
}

/**
 * Under SUBPROCESS_MEMORY_LIMIT_MB the /bin/sh shim starts fine, so a missing
 * exiftool is the shell's exit 127 and its "not found" line rather than
 * ENOENT (#5204). A bare 127 stays apart: from a direct spawn it means the
 * binary's shared libraries wouldn't load (#1429).
 */
function shellFoundNoExiftool(err: unknown): boolean {
  const { code, stderr } = (err ?? {}) as { code?: unknown; stderr?: unknown };
  return code === 127 && /\bexiftool: not found/.test(String(stderr ?? ""));
}

/**
 * Write a buffer to a temp file exclusively (O_CREAT | O_EXCL | O_WRONLY).
 * Prevents symlink / race-condition attacks on predictable temp paths.
 */
async function writeTempExclusive(filePath: string, buffer: Buffer): Promise<void> {
  try {
    const fh = await open(filePath, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY);
    let fileWriteErr: unknown;
    try {
      await fh.writeFile(buffer);
    } catch (err) {
      fileWriteErr = err;
      throw err;
    } finally {
      await fh.close().catch((closeErr: unknown) => {
        if (fileWriteErr === undefined) throw closeErr;
      });
    }
  } catch (err) {
    throw normalizeOperationalWriteError(asDecoderOutOfMemory(err));
  }
}

/**
 * Formats that need external CLI tools to decode; Sharp cannot handle them on
 * its own.
 *
 * `heif` is deliberately absent. HEIC/HEIF is decoded by `decodeHeic()` before
 * any caller asks `needsCliDecode()`, and `decodeToSharpCompat()` has no heif
 * case to route to. `file-validation.ts` keeps a second list,
 * `SKIPS_SHARP_METADATA`, that is this set plus `heif`: the prebuilt Sharp
 * cannot read HEVC bitstreams, so the upload validator's metadata probe has to
 * skip the format even though decoding never reaches here.
 * `tests/unit/api/cli-decoded-formats-parity.test.ts` pins the gap at exactly
 * `heif`.
 */
export const CLI_DECODED_FORMATS: ReadonlySet<string> = new Set([
  "raw",
  "ico",
  "tga",
  "psd",
  "exr",
  "hdr",
  "bmp",
  "jxl",
  "jp2",
  "qoi",
  "eps",
  "dds",
  "cur",
  "dpx",
  "ppm",
  "pgm",
  "pbm",
  "fits",
]);

export function needsCliDecode(format: string): boolean {
  return CLI_DECODED_FORMATS.has(format);
}

/**
 * Main entry point - routes to the right decoder based on format.
 * Returns a PNG buffer that Sharp can process downstream.
 *
 * @param buffer - The raw file buffer
 * @param format - The detected format string (e.g. "raw", "psd", "ico")
 * @param ext    - Optional original file extension (e.g. "cr3", "nef").
 *                 Passed to decodeRaw so the temp file uses the correct
 *                 extension, which helps ExifTool and ImageMagick identify
 *                 the RAW variant.
 */
export async function decodeToSharpCompat(
  buffer: Buffer,
  format: string,
  ext?: string,
  options: DecodeSafetyOptions = {},
): Promise<Buffer> {
  options.signal?.throwIfAborted();
  await preflightEncodedDimensions(buffer, format, ext, options);
  let decoded: Buffer;
  try {
    decoded = await decodeByFormat(buffer, format, ext, options);
  } catch (err) {
    throw normalizeOperationalWriteError(asDecoderUnavailable(asDecoderOutOfMemory(err)));
  }
  return assertDecodedWithinLimit(decoded, options);
}

async function decodeByFormat(
  buffer: Buffer,
  format: string,
  ext: string | undefined,
  options: DecodeSafetyOptions,
): Promise<Buffer> {
  let decoded: Buffer;
  switch (format) {
    case "raw":
      decoded = await decodeRaw(buffer, ext, options);
      break;
    case "ico":
      decoded = await decodeIco(buffer, options);
      break;
    case "psd":
      decoded = await decodePsd(buffer, options);
      break;
    case "tga":
      decoded = await decodeTga(buffer, options);
      break;
    case "exr":
      decoded = await decodeExr(buffer, options);
      break;
    case "hdr":
      decoded = await decodeHdr(buffer, options);
      break;
    case "bmp":
      decoded = await decodeBmp(buffer, options);
      break;
    case "jxl":
      decoded = await decodeJxl(buffer, options);
      break;
    case "jp2":
      decoded = await decodeJp2(buffer, options);
      break;
    case "eps":
      decoded = await decodeEps(buffer, options);
      break;
    case "dds":
      decoded = await decodeDds(buffer, options);
      break;
    case "cur":
      decoded = await decodeIco(buffer, options); // CUR is structurally identical to ICO
      break;
    case "dpx":
      decoded = await decodeDpx(buffer, options);
      break;
    case "fits":
      decoded = await decodeFits(buffer, options);
      break;
    case "qoi":
      decoded = await decodeQoi(buffer, options);
      break;
    case "ppm":
    case "pgm":
    case "pbm":
      decoded = await decodeNetpbm(buffer, format, options);
      break;
    default:
      decoded = buffer;
  }
  return decoded;
}

/**
 * Last-resort decode: convert any image to PNG via ImageMagick.
 * Used when Sharp's bundled decoders fail (e.g. AVIF 2.0 bitstreams).
 */
export async function decodeAnyFormat(
  buffer: Buffer,
  format: string,
  options: DecodeSafetyOptions = {},
): Promise<Buffer> {
  options.signal?.throwIfAborted();
  await preflightEncodedDimensions(buffer, format, undefined, options);
  const cmd = await findMagickCmd(options);
  const id = randomUUID();
  const ext = format || "img";
  const inputPath = join(tmpdir(), `any-in-${id}.${ext}`);
  const outputPath = join(tmpdir(), `any-out-${id}.png`);

  try {
    await writeTempExclusive(inputPath, buffer);
    await execFileAsync(
      cmd,
      magickArgs(cmd, [inputPath, "-colorspace", "sRGB", `png:${outputPath}`], options),
      commandOptions(options, 120_000),
    ).catch((err: unknown) => {
      throw asDecoderUnavailable(asDecoderOutOfMemory(err));
    });
    // V8 unable to allocate ImageMagick's output is the server's memory too.
    const decoded = await readFile(outputPath).catch((err: unknown) => {
      throw asDecoderOutOfMemory(err);
    });
    return await assertDecodedWithinLimit(decoded, options);
  } finally {
    await rm(inputPath, { force: true }).catch(() => {});
    await rm(outputPath, { force: true }).catch(() => {});
  }
}

// ── ImageMagick helpers ────────────────────────────────────────

let cachedMagickCmd: string | null = null;

async function findMagickCmd(options: DecodeSafetyOptions = {}): Promise<string> {
  options.signal?.throwIfAborted();
  if (cachedMagickCmd) return cachedMagickCmd;
  const probeFailures: unknown[] = [];
  for (const cmd of ["magick", "convert"]) {
    try {
      await execFileAsync(cmd, ["--version"], commandOptions(options, 5_000));
      cachedMagickCmd = cmd;
      return cmd;
    } catch (err) {
      options.signal?.throwIfAborted();
      const outOfMemory = asDecoderOutOfMemory(err);
      if (outOfMemory !== err) throw outOfMemory;
      probeFailures.push(err);
    }
  }
  throw noDecoderFound(
    "No ImageMagick found. Install imagemagick (provides convert/magick).",
    probeFailures,
  );
}

/** Build resource limits with syntax shared by ImageMagick 6 and 7. */
export function buildImageMagickResourceLimitArgs(options: DecodeSafetyOptions = {}): string[] {
  // Defense in depth for the conversion subprocess. ImageMagick's `area`
  // limit is a cache/spill threshold, not the strict pixel-product check;
  // preflightEncodedDimensions and assertDecodedWithinLimit provide that.
  const pixelCacheBytes = options.maxPixels === undefined ? undefined : options.maxPixels * 16;
  const sideLimit = options.maxDimension ?? options.maxPixels;
  if (sideLimit === undefined || pixelCacheBytes === undefined) return [];

  // Width and height are pixel counts when unitless. A trailing `P` is not a
  // pixel unit: ImageMagick 6 treats it as an overflowing SI prefix and
  // resolves the limit to zero, while ImageMagick 7 clamps it near infinity.
  return [
    "-limit",
    "width",
    String(sideLimit),
    "-limit",
    "height",
    String(sideLimit),
    "-limit",
    "area",
    `${pixelCacheBytes}B`,
    "-limit",
    "memory",
    `${pixelCacheBytes}B`,
    "-limit",
    "map",
    `${pixelCacheBytes}B`,
    "-limit",
    "disk",
    `${pixelCacheBytes * 2}B`,
  ];
}

// ImageMagick stays outside SUBPROCESS_MEMORY_LIMIT_MB (#5204): these -limit
// flags bound it already, and its OpenMP threads reserve far more address
// space than they use, so a `ulimit -v` cap sized for the other decoders could
// fail ordinary decodes.
function magickArgs(cmd: string, args: string[], options: DecodeSafetyOptions = {}): string[] {
  const limits = buildImageMagickResourceLimitArgs(options);
  const convertArgs = [...limits, ...args];
  return cmd === "magick" ? ["convert", ...convertArgs] : convertArgs;
}

function isImageSafetyError(error: unknown): error is Error {
  return (
    error instanceof Error &&
    /(?:pixel (?:dimension )?safety limit|input image exceeds pixel limit)/i.test(error.message)
  );
}

// ── ICO decoder ────────────────────────────────────────────────

async function decodeIco(buffer: Buffer, options: DecodeSafetyOptions): Promise<Buffer> {
  const cmd = await findMagickCmd(options);
  const id = randomUUID();
  const inputPath = join(tmpdir(), `ico-in-${id}.ico`);
  const outputPath = join(tmpdir(), `ico-out-${id}.png`);

  try {
    await writeTempExclusive(inputPath, buffer);
    // ICO contains multiple sizes; extract the largest by sorting
    await execFileAsync(
      cmd,
      magickArgs(cmd, [`${inputPath}[-1]`, `png:${outputPath}`], options),
      commandOptions(options, 120_000),
    );
    return await readFile(outputPath);
  } finally {
    await rm(inputPath, { force: true }).catch(() => {});
    await rm(outputPath, { force: true }).catch(() => {});
  }
}

// ── RAW decoder (LibRaw-first, ExifTool + ImageMagick fallbacks) ──
//
// Strategy: decode the full-resolution RAW with dcraw_emu (LibRaw), which is
// actively maintained and handles modern Camera RAW including iPhone ProRAW
// DNG. We prefer this over extracting the embedded JPEG preview so a
// full-resolution RAW never silently comes back as a reduced-size preview.
//
// Fallbacks, in order: the embedded full-size JPEG (ExifTool JpgFromRaw),
// then the embedded preview (ExifTool PreviewImage), then ImageMagick. The
// ImageMagick delegate is last because on many distros it is the deprecated
// ufraw-batch, which fails outright on newer RAW formats (see issue #289).

async function decodeRaw(
  buffer: Buffer,
  ext: string | undefined,
  options: DecodeSafetyOptions,
): Promise<Buffer> {
  const id = randomUUID();
  // Use the original extension so LibRaw / ExifTool / ImageMagick can identify
  // the RAW variant.
  // The extension comes from the upload's filename; keep it alphanumeric so it
  // can't smuggle text into the decoders' command lines and stderr (#1429), and
  // only accept recognised RAW extensions so a bare filename token never steers
  // ImageMagick into a missing-delegate 503 (#3246).
  const safeExt = ext?.toLowerCase().replace(/[^a-z0-9]/g, "");
  const suffix = safeExt && isRawExtension(safeExt) ? `.${safeExt}` : ".dng";
  const inputPath = join(tmpdir(), `raw-in-${id}${suffix}`);
  const outputPath = join(tmpdir(), `raw-out-${id}.png`);
  // dcraw_emu APPENDS the output extension to the full input path
  // (raw-in-X.dng -> raw-in-X.dng.tiff); it does NOT replace the extension.
  const dcrawOutput = `${inputPath}.tiff`;

  try {
    await writeTempExclusive(inputPath, buffer);

    // Attempt 1: dcraw_emu (direct LibRaw decode to TIFF) -- full resolution.
    let dcrawFailure: unknown;
    try {
      await execFileAsync(
        ...wrapWithMemoryLimit("dcraw_emu", ["-T", "-w", "-o", "1", inputPath]),
        commandOptions(options, 120_000),
      );
      const tiffBuf = await readFile(dcrawOutput);
      if (tiffBuf.length > 0) {
        // Sharp handles TIFF natively.
        return await sharp(tiffBuf, { limitInputPixels: options.maxPixels }).png().toBuffer();
      }
    } catch (error) {
      options.signal?.throwIfAborted();
      if (isImageSafetyError(error)) throw error;
      const outOfMemory = asDecoderOutOfMemory(error);
      if (outOfMemory !== error) throw outOfMemory;
      // dcraw_emu not available or unsupported format -- fall through
      dcrawFailure = error;
    }

    // Attempt 2: ExifTool full-size embedded JPEG (JpgFromRaw). Many formats
    // (NEF, RW2, ...) embed a full-resolution JPEG under this tag.
    try {
      const { stdout } = await execFileAsync(
        ...wrapWithMemoryLimit("exiftool", ["-b", "-JpgFromRaw", inputPath]),
        {
          encoding: "buffer",
          maxBuffer: 50 * 1024 * 1024,
          timeout: 30_000,
          signal: options.signal,
        } as never,
      );
      // stdout is a Buffer when encoding is "buffer"
      const jpegBuf = stdout as unknown as Buffer;
      // length guard + JPEG SOI marker
      if (jpegBuf && jpegBuf.length > 1000 && jpegBuf[0] === 0xff && jpegBuf[1] === 0xd8) {
        return jpegBuf;
      }
    } catch (error) {
      options.signal?.throwIfAborted();
      const outOfMemory = asDecoderOutOfMemory(error);
      if (outOfMemory !== error) throw outOfMemory;
      // ExifTool not available or no embedded JPEG -- fall through
    }

    // Attempt 3: ExifTool PreviewImage (some formats store the embedded image
    // under a different tag than JpgFromRaw).
    try {
      const { stdout } = await execFileAsync(
        ...wrapWithMemoryLimit("exiftool", ["-b", "-PreviewImage", inputPath]),
        {
          encoding: "buffer",
          maxBuffer: 50 * 1024 * 1024,
          timeout: 30_000,
          signal: options.signal,
        } as never,
      );
      const previewBuf = stdout as unknown as Buffer;
      if (
        previewBuf &&
        previewBuf.length > 1000 &&
        previewBuf[0] === 0xff &&
        previewBuf[1] === 0xd8
      ) {
        return previewBuf;
      }
    } catch (error) {
      options.signal?.throwIfAborted();
      const outOfMemory = asDecoderOutOfMemory(error);
      if (outOfMemory !== error) throw outOfMemory;
      // fall through
    }

    // Attempt 4: ImageMagick (last resort -- its RAW delegate may be the
    // deprecated ufraw-batch, which fails on modern formats).
    try {
      const cmd = await findMagickCmd(options);
      await execFileAsync(
        cmd,
        magickArgs(
          cmd,
          [inputPath, "-colorspace", "sRGB", "-auto-orient", `png:${outputPath}`],
          options,
        ),
        commandOptions(options, 120_000),
      );
    } catch (error) {
      options.signal?.throwIfAborted();
      // dcraw_emu is the image's RAW decoder. ImageMagick's RAW path hands off
      // to ufraw or darktable, which fail with messages no pattern can tell
      // from a bad file, so a dcraw_emu that can't start decides it (#1429).
      if (cannotStart(dcrawFailure) && !outOfMemory(error)) throw dcrawFailure;
      throw chainFailure([dcrawFailure, error].filter((err) => err !== undefined));
    }
    return await readFile(outputPath);
  } finally {
    await rm(inputPath, { force: true }).catch(() => {});
    await rm(outputPath, { force: true }).catch(() => {});
    // Always clean up the dcraw_emu output, even when a later tier won.
    await rm(dcrawOutput, { force: true }).catch(() => {});
  }
}

// ── ImageMagick decoders (PSD, TGA, EXR, HDR) ──────────────────

/**
 * Decode PSD to PNG. Uses [0] to read only the flattened composite layer.
 */
async function decodePsd(buffer: Buffer, options: DecodeSafetyOptions): Promise<Buffer> {
  const cmd = await findMagickCmd(options);
  const id = randomUUID();
  const inputPath = join(tmpdir(), `psd-in-${id}.psd`);
  const outputPath = join(tmpdir(), `psd-out-${id}.png`);

  try {
    await writeTempExclusive(inputPath, buffer);
    await execFileAsync(
      cmd,
      magickArgs(cmd, [`${inputPath}[0]`, `png:${outputPath}`], options),
      commandOptions(options, 120_000),
    );
    return await readFile(outputPath);
  } finally {
    await rm(inputPath, { force: true }).catch(() => {});
    await rm(outputPath, { force: true }).catch(() => {});
  }
}

/**
 * Decode TGA to PNG. ImageMagick 6.9.11 (Debian bookworm, which the arm64 image
 * ran on before it moved to Ubuntu 24.04) keeps a bottom-left TGA's rows as stored and only reports the origin as
 * orientation, so without -auto-orient the PNG comes out upside down (#4400).
 * Newer versions flip while reading and report TopLeft, making it a no-op.
 */
async function decodeTga(buffer: Buffer, options: DecodeSafetyOptions): Promise<Buffer> {
  const cmd = await findMagickCmd(options);
  const id = randomUUID();
  const inputPath = join(tmpdir(), `tga-in-${id}.tga`);
  const outputPath = join(tmpdir(), `tga-out-${id}.png`);

  try {
    await writeTempExclusive(inputPath, buffer);
    await execFileAsync(
      cmd,
      magickArgs(cmd, [inputPath, "-auto-orient", `png:${outputPath}`], options),
      commandOptions(options, 120_000),
    );
    return await readFile(outputPath);
  } finally {
    await rm(inputPath, { force: true }).catch(() => {});
    await rm(outputPath, { force: true }).catch(() => {});
  }
}

/**
 * Decode EXR to PNG. Colorspace conversion from linear to sRGB is needed
 * because EXR files are typically stored in linear light.
 */
async function decodeExr(buffer: Buffer, options: DecodeSafetyOptions): Promise<Buffer> {
  const id = randomUUID();
  const inputPath = join(tmpdir(), `exr-in-${id}.exr`);
  const outputPath = join(tmpdir(), `exr-out-${id}.png`);

  try {
    await writeTempExclusive(inputPath, buffer);

    // ImageMagick needs the OpenEXR delegate which is often missing on macOS
    let magickFailure: unknown;
    try {
      const cmd = await findMagickCmd(options);
      await execFileAsync(
        cmd,
        magickArgs(
          cmd,
          [inputPath, "-colorspace", "sRGB", "-depth", "8", `png:${outputPath}`],
          options,
        ),
        commandOptions(options, 120_000),
      );
      return await readFile(outputPath).catch((err: unknown) => {
        throw asDecoderOutOfMemory(err);
      });
    } catch (error) {
      options.signal?.throwIfAborted();
      if (error instanceof DecoderOutOfMemoryError) throw error;
      // ImageMagick failed, try ffmpeg
      magickFailure = error;
    }

    try {
      await execFileAsync(
        ...wrapWithMemoryLimit(resolveFfmpeg() ?? "ffmpeg", [
          "-y",
          "-i",
          inputPath,
          "-pix_fmt",
          "rgba",
          "-update",
          "1",
          outputPath,
        ]),
        commandOptions(options, 120_000),
      );
    } catch (error) {
      options.signal?.throwIfAborted();
      throw chainFailure([magickFailure, error]);
    }
    return await readFile(outputPath);
  } finally {
    await rm(inputPath, { force: true }).catch(() => {});
    await rm(outputPath, { force: true }).catch(() => {});
  }
}

/**
 * Decode Radiance HDR to PNG. Same colorspace handling as EXR.
 */
async function decodeHdr(buffer: Buffer, options: DecodeSafetyOptions): Promise<Buffer> {
  const cmd = await findMagickCmd(options);
  const id = randomUUID();
  const inputPath = join(tmpdir(), `hdr-in-${id}.hdr`);
  const outputPath = join(tmpdir(), `hdr-out-${id}.png`);

  try {
    await writeTempExclusive(inputPath, buffer);
    await execFileAsync(
      cmd,
      magickArgs(
        cmd,
        [inputPath, "-colorspace", "sRGB", "-depth", "8", `png:${outputPath}`],
        options,
      ),
      commandOptions(options, 120_000),
    );
    return await readFile(outputPath);
  } finally {
    await rm(inputPath, { force: true }).catch(() => {});
    await rm(outputPath, { force: true }).catch(() => {});
  }
}

async function decodeBmp(buffer: Buffer, options: DecodeSafetyOptions): Promise<Buffer> {
  const cmd = await findMagickCmd(options);
  const id = randomUUID();
  const inputPath = join(tmpdir(), `bmp-in-${id}.bmp`);
  const outputPath = join(tmpdir(), `bmp-out-${id}.png`);

  try {
    await writeTempExclusive(inputPath, buffer);
    await execFileAsync(
      cmd,
      magickArgs(cmd, [inputPath, `png:${outputPath}`], options),
      commandOptions(options, 120_000),
    );
    return await readFile(outputPath);
  } finally {
    await rm(inputPath, { force: true }).catch(() => {});
    await rm(outputPath, { force: true }).catch(() => {});
  }
}

async function decodeJxl(buffer: Buffer, options: DecodeSafetyOptions): Promise<Buffer> {
  const id = randomUUID();
  const inputPath = join(tmpdir(), `jxl-in-${id}.jxl`);
  const outputPath = join(tmpdir(), `jxl-out-${id}.png`);

  try {
    await writeTempExclusive(inputPath, buffer);

    // Try djxl first (from libjxl-tools), works even when ImageMagick
    // lacks a JXL delegate (common on Ubuntu stock packages).
    let djxlFailure: unknown;
    try {
      await execFileAsync(
        ...wrapWithMemoryLimit("djxl", [inputPath, outputPath]),
        commandOptions(options, 120_000),
      );
      return await readFile(outputPath).catch((err: unknown) => {
        throw asDecoderOutOfMemory(err);
      });
    } catch (error) {
      options.signal?.throwIfAborted();
      if (error instanceof DecoderOutOfMemoryError) throw error;
      // djxl not available, fall back to ImageMagick
      djxlFailure = error;
    }

    try {
      const cmd = await findMagickCmd(options);
      await execFileAsync(
        cmd,
        magickArgs(cmd, [inputPath, `png:${outputPath}`], options),
        commandOptions(options, 120_000),
      );
    } catch (error) {
      options.signal?.throwIfAborted();
      throw chainFailure([djxlFailure, error]);
    }
    return await readFile(outputPath);
  } finally {
    await rm(inputPath, { force: true }).catch(() => {});
    await rm(outputPath, { force: true }).catch(() => {});
  }
}

// ── JPEG 2000 decoder (opj_decompress-first, ImageMagick fallback) ──

async function decodeJp2(buffer: Buffer, options: DecodeSafetyOptions): Promise<Buffer> {
  const id = randomUUID();
  const inputPath = join(tmpdir(), `jp2-in-${id}.jp2`);
  const outputPath = join(tmpdir(), `jp2-out-${id}.png`);
  try {
    await writeTempExclusive(inputPath, buffer);
    let opjFailure: unknown;
    try {
      await execFileAsync(
        ...wrapWithMemoryLimit("opj_decompress", ["-i", inputPath, "-o", outputPath]),
        {
          timeout: 60_000,
          signal: options.signal,
        },
      );
      return await readFile(outputPath).catch((err: unknown) => {
        throw asDecoderOutOfMemory(err);
      });
    } catch (error) {
      options.signal?.throwIfAborted();
      if (error instanceof DecoderOutOfMemoryError) throw error;
      // opj_decompress not available, fall back to ImageMagick
      opjFailure = error;
    }
    try {
      const cmd = await findMagickCmd(options);
      await execFileAsync(
        cmd,
        magickArgs(cmd, [inputPath, `png:${outputPath}`], options),
        commandOptions(options, 120_000),
      );
    } catch (error) {
      options.signal?.throwIfAborted();
      throw chainFailure([opjFailure, error]);
    }
    return await readFile(outputPath);
  } finally {
    await rm(inputPath, { force: true }).catch(() => {});
    await rm(outputPath, { force: true }).catch(() => {});
  }
}

// ── EPS decoder (ImageMagick + Ghostscript delegate) ──

const MAX_EPS_SIZE = 50 * 1024 * 1024;

async function decodeEps(buffer: Buffer, options: DecodeSafetyOptions): Promise<Buffer> {
  if (buffer.length > MAX_EPS_SIZE) {
    throw new Error(
      `EPS file too large (${(buffer.length / 1024 / 1024).toFixed(1)}MB, limit: 50MB)`,
    );
  }
  const cmd = await findMagickCmd(options);
  const id = randomUUID();
  const inputPath = join(tmpdir(), `eps-in-${id}.eps`);
  const outputPath = join(tmpdir(), `eps-out-${id}.png`);
  try {
    await writeTempExclusive(inputPath, buffer);
    try {
      await execFileAsync(
        cmd,
        magickArgs(
          cmd,
          [
            "-density",
            "300",
            "-define",
            "gs:MaxBitmap=500000000",
            inputPath,
            "-colorspace",
            "sRGB",
            `png:${outputPath}`,
          ],
          options,
        ),
        commandOptions(options, 30_000),
      );
    } catch (error) {
      options.signal?.throwIfAborted();
      if (
        !unavailable(error) &&
        !outOfMemory(error) &&
        !inconclusive(error) &&
        !hasGhostscriptVerdict(error)
      ) {
        // ImageMagick 6 without Ghostscript exits 1 with `delegate failed` or
        // `no images defined`, the same wording a corrupt EPS produces (#1461).
        try {
          await execFileAsync("gs", ["--version"], commandOptions(options, 5_000));
        } catch (gsErr) {
          options.signal?.throwIfAborted();
          const outOfMemory = asDecoderOutOfMemory(gsErr);
          if (outOfMemory !== gsErr) throw outOfMemory;
          if (cannotStart(gsErr)) throw gsErr;
        }
      }
      throw error;
    }
    return await readFile(outputPath);
  } finally {
    await rm(inputPath, { force: true }).catch(() => {});
    await rm(outputPath, { force: true }).catch(() => {});
  }
}

// ── DDS decoder ──

async function decodeDds(buffer: Buffer, options: DecodeSafetyOptions): Promise<Buffer> {
  const cmd = await findMagickCmd(options);
  const id = randomUUID();
  const inputPath = join(tmpdir(), `dds-in-${id}.dds`);
  const outputPath = join(tmpdir(), `dds-out-${id}.png`);
  try {
    await writeTempExclusive(inputPath, buffer);
    await execFileAsync(
      cmd,
      magickArgs(cmd, [`${inputPath}[0]`, `png:${outputPath}`], options),
      commandOptions(options, 120_000),
    );
    return await readFile(outputPath);
  } finally {
    await rm(inputPath, { force: true }).catch(() => {});
    await rm(outputPath, { force: true }).catch(() => {});
  }
}

// ── DPX / Cineon decoder ──

async function decodeDpx(buffer: Buffer, options: DecodeSafetyOptions): Promise<Buffer> {
  const cmd = await findMagickCmd(options);
  const id = randomUUID();
  const inputPath = join(tmpdir(), `dpx-in-${id}.dpx`);
  const outputPath = join(tmpdir(), `dpx-out-${id}.png`);
  try {
    await writeTempExclusive(inputPath, buffer);
    await execFileAsync(
      cmd,
      magickArgs(cmd, [inputPath, "-colorspace", "sRGB", `png:${outputPath}`], options),
      commandOptions(options, 120_000),
    );
    return await readFile(outputPath);
  } finally {
    await rm(inputPath, { force: true }).catch(() => {});
    await rm(outputPath, { force: true }).catch(() => {});
  }
}

// ── FITS decoder ──

async function decodeFits(buffer: Buffer, options: DecodeSafetyOptions): Promise<Buffer> {
  const cmd = await findMagickCmd(options);
  const id = randomUUID();
  const inputPath = join(tmpdir(), `fits-in-${id}.fits`);
  const outputPath = join(tmpdir(), `fits-out-${id}.png`);
  try {
    await writeTempExclusive(inputPath, buffer);
    await execFileAsync(
      cmd,
      magickArgs(
        cmd,
        [`${inputPath}[0]`, "-normalize", "-colorspace", "sRGB", `png:${outputPath}`],
        options,
      ),
      commandOptions(options, 120_000),
    );
    return await readFile(outputPath);
  } finally {
    await rm(inputPath, { force: true }).catch(() => {});
    await rm(outputPath, { force: true }).catch(() => {});
  }
}

// ── QOI decoder ──

async function decodeQoi(buffer: Buffer, options: DecodeSafetyOptions): Promise<Buffer> {
  options.signal?.throwIfAborted();
  if (buffer.length < 14 || buffer.subarray(0, 4).toString("ascii") !== "qoif") {
    throw new Error("Invalid QOI header");
  }
  assertDimensionsWithinLimit(buffer.readUInt32BE(4), buffer.readUInt32BE(8), options);
  const { qoiDecode } = await import("@snapotter/image-engine");
  options.signal?.throwIfAborted();
  const { header, pixels } = qoiDecode(new Uint8Array(buffer));
  assertDimensionsWithinLimit(header.width, header.height, options);
  return sharp(Buffer.from(pixels), {
    raw: { width: header.width, height: header.height, channels: 4 },
  })
    .png()
    .toBuffer();
}

// ── Netpbm (PPM/PGM/PBM) decoder ──

async function decodeNetpbm(
  buffer: Buffer,
  format: string,
  options: DecodeSafetyOptions,
): Promise<Buffer> {
  options.signal?.throwIfAborted();
  try {
    return await sharp(buffer, { limitInputPixels: options.maxPixels }).png().toBuffer();
  } catch (error) {
    options.signal?.throwIfAborted();
    if (isImageSafetyError(error)) throw error;
    const outOfMemory = asDecoderOutOfMemory(error);
    if (outOfMemory !== error) throw outOfMemory;
    const cmd = await findMagickCmd(options);
    const id = randomUUID();
    const ext = format === "pgm" ? "pgm" : format === "pbm" ? "pbm" : "ppm";
    const inputPath = join(tmpdir(), `netpbm-in-${id}.${ext}`);
    const outputPath = join(tmpdir(), `netpbm-out-${id}.png`);
    try {
      await writeTempExclusive(inputPath, buffer);
      await execFileAsync(
        cmd,
        magickArgs(cmd, [inputPath, `png:${outputPath}`], options),
        commandOptions(options, 120_000),
      );
      return await readFile(outputPath);
    } finally {
      await rm(inputPath, { force: true }).catch(() => {});
      await rm(outputPath, { force: true }).catch(() => {});
    }
  }
}
