import { compressDetailed, signatureForForms } from "@snapotter/image-engine";
import {
  formatTargetKb,
  isToolInputError,
  kbToBytes,
  MAX_RESIZE_OUTPUT_DIMENSION,
  MAX_RESIZE_OUTPUT_PIXELS,
  ToolInputError,
} from "@snapotter/shared";
import type { FastifyInstance } from "fastify";
import sharp from "sharp";
import { z } from "zod";
import { asInputErrorIfUndecodable, withImageEncodeContext } from "../../lib/image-error.js";
import { createToolRoute } from "../tool-factory.js";

/** A portal cap above this is not a signature cap; refuse it as a typo. */
const MAX_SIGNATURE_KB = 10_240;

const TOOL_ID = "signature-for-forms";

const settingsSchema = z
  .object({
    width: z.number().int().positive().max(MAX_RESIZE_OUTPUT_DIMENSION).default(140),
    height: z.number().int().positive().max(MAX_RESIZE_OUTPUT_DIMENSION).default(60),
    background: z.enum(["white", "transparent"]).default("white"),
    format: z.enum(["png", "jpeg"]).default("png"),
    maxSizeKb: z.number().finite().positive().max(MAX_SIGNATURE_KB).default(10),
    threshold: z.number().int().min(1).max(254).default(180),
  })
  .refine((s) => s.width * s.height <= MAX_RESIZE_OUTPUT_PIXELS, {
    message: "Signature box exceeds the maximum output pixel count",
    path: ["width"],
  });

type SignatureSettings = z.infer<typeof settingsSchema>;

function unreachableCapError(settings: SignatureSettings, maxBytes: number): ToolInputError {
  return new ToolInputError(
    `Couldn't get this signature under ${formatTargetKb(maxBytes)} at ${settings.width}x${settings.height} px. Raise the size cap or choose a smaller box.`,
    { code: "TARGET_SIZE_UNREACHABLE" },
  );
}

async function runSignature(inputBuffer: Buffer, settings: SignatureSettings, filename: string) {
  // A transparent background has no JPEG representation, so a request for both
  // keeps the transparency and writes PNG. The panel says so beside the toggle.
  const outputFormat = settings.background === "transparent" ? "png" : settings.format;
  const maxBytes = kbToBytes(settings.maxSizeKb);

  let prepared: Awaited<ReturnType<typeof signatureForForms>>;
  try {
    prepared = await signatureForForms(sharp(inputBuffer), {
      width: settings.width,
      height: settings.height,
      background: settings.background,
      threshold: settings.threshold,
    });
  } catch (err) {
    if (isToolInputError(err)) throw err;
    throw await asInputErrorIfUndecodable(inputBuffer, err);
  }

  let encoded: Awaited<ReturnType<typeof compressDetailed>>;
  try {
    // A signature box keeps its exact pixel size, so the search must not
    // scale it down. Skipping those passes also keeps an unreachable cap on a
    // large box from burning seconds before it is refused (#6015).
    encoded = await compressDetailed(prepared.image, {
      format: outputFormat === "jpeg" ? "jpg" : "png",
      targetSizeBytes: maxBytes,
      allowResize: false,
    });
  } catch (err) {
    if (isToolInputError(err)) throw unreachableCapError(settings, maxBytes);
    throw await asInputErrorIfUndecodable(inputBuffer, err);
  }

  const buffer = encoded.buffer;
  if (!buffer || encoded.resizedTo || buffer.length > maxBytes) {
    throw unreachableCapError(settings, maxBytes);
  }

  const extension = outputFormat === "jpeg" ? "jpg" : "png";
  const stem = filename.replace(/\.[^.]+$/, "");
  return {
    buffer,
    filename: `${stem}_signature.${extension}`,
    contentType: outputFormat === "jpeg" ? "image/jpeg" : "image/png",
    resultPayload: {
      width: settings.width,
      height: settings.height,
      background: settings.background,
      format: outputFormat,
      /** True when a transparent background overrode a JPEG request. */
      formatChanged: settings.format !== outputFormat,
      maxSizeKb: settings.maxSizeKb,
      byteSize: buffer.length,
      trimmedTo: prepared.trimmedTo,
    },
  };
}

const guardedSignature = withImageEncodeContext<SignatureSettings>(
  "Signature preparation failed",
  (s) => s?.format ?? "png",
  runSignature,
);

export function registerSignatureForForms(app: FastifyInstance) {
  createToolRoute(app, {
    toolId: TOOL_ID,
    settingsSchema,
    process: async (inputBuffer, settings, filename) => {
      const result = await guardedSignature(inputBuffer, settingsSchema.parse(settings), filename);
      return {
        buffer: result.buffer,
        filename: result.filename,
        contentType: result.contentType,
        resultPayload: result.resultPayload,
      };
    },
    processV2: async (ctx) => {
      const input = ctx.inputs[0];
      return guardedSignature(input.buffer, settingsSchema.parse(ctx.settings), input.filename);
    },
  });
}
