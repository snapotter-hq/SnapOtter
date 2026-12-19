/**
 * Shared types for modality input handlers. Lives in its own file to
 * break the import cycle between input-handler.ts (registry) and the
 * per-modality implementations that reference these types.
 */

import type { FastifyBaseLogger } from "fastify";

export class InputValidationError extends Error {
  statusCode: number;
  details?: string;
  /**
   * Machine-readable reason, matching the codes the rest of the API already
   * emits such as FEATURE_NOT_INSTALLED. Prose gets reworded; a caller deciding
   * whether a failure is its own fault needs something that does not.
   */
  code?: string;
  constructor(message: string, statusCode = 400, details?: string, code?: string) {
    super(message);
    this.name = "InputValidationError";
    this.statusCode = statusCode;
    if (details !== undefined) this.details = details;
    if (code !== undefined) this.code = code;
  }
}

export interface PreparedInput {
  buffer: Buffer;
  filename: string;
  /**
   * Duration read by the media handler's intake ffprobe. Video/audio/image
   * handlers set it (null when the probe reports none); document and
   * subtitle handlers leave it undefined. Lets a tool's preValidate reject a
   * start offset past the end before enqueue without a second ffprobe.
   */
  durationS?: number | null;
  /**
   * Video stream dimensions read by the media handler's intake ffprobe (null
   * when no video stream reports them). Lets video tools like aspect-pad
   * validate derived output canvases in preValidate without a second ffprobe.
   */
  width?: number | null;
  height?: number | null;
}

/**
 * Modality-specific upload validation/normalization (spec 4.5). Throws
 * InputValidationError (400) on rejection. The factory owns storage and
 * enqueueing; handlers own format logic only.
 */
export interface InputHandler {
  prepare(
    raw: Buffer,
    filename: string,
    opts: {
      scratchDir: string;
      /**
       * When true, skip structural validation (qpdfCheck, page caps) but
       * keep header-magic checks. Used by tools that intentionally accept
       * damaged inputs (e.g. repair-pdf).
       */
      lenient?: boolean;
      /** Reject encrypted PDFs when the consuming tool has no password input. */
      rejectPasswordProtected?: boolean;
      /** Accept an encrypted OOXML container (an OLE2 file) for a tool that decrypts it. */
      allowEncryptedOffice?: boolean;
      /** Reject images whose decoded dimensions exceed this pixel count. */
      maxPixels?: number;
      /** Reject images whose decoded width or height exceeds this side length. */
      maxDimension?: number;
      /** Pixels per inch an SVG input is rasterized at; defaults to sharp's 72. */
      svgDensity?: number;
      /** Hand an SVG input to the tool as sanitized SVG instead of rasterizing it. */
      keepSvgVector?: boolean;
      /** Abort validation, external decoders, and normalization with the job. */
      signal?: AbortSignal;
      /**
       * Request-scoped logger for the lines the handler emits while
       * normalizing (autoOrient's rotate failures, the qpdf timeout skip,
       * the AVIF decoder fallback).
       * Defaults to the process logger, which has no request binding (#1417).
       */
      log?: FastifyBaseLogger;
      /**
       * The format the tool will write, for autoOrient to decide whether a
       * rotated multi-page TIFF it can't turn as one stack is refused or cut
       * to page 1 (#5133). Built by orientOutputFormat in the tool factory.
       */
      outputFormat?: (input: Buffer) => Promise<string | undefined>;
      /**
       * Source extensions this tool promises (a conversion preset's
       * sourceInputs). Media handlers compare them with the probed container
       * and the image handler with the validated format, so m4a-to-mp3
       * refuses an MP3 and jpg-to-png refuses a PNG instead of transcoding
       * them (#4412, #5622). Generic converters leave this unset and accept
       * any decodable input.
       */
      acceptedSourceInputs?: readonly string[];
    },
  ): Promise<PreparedInput>;
}
