import { compressDetailed, increaseToMinSize } from "@snapotter/image-engine";
import { kbToBytes, ToolInputError } from "@snapotter/shared";
import type { FastifyInstance } from "fastify";
import sharp from "sharp";
import { z } from "zod";
import {
  needsPerFrame,
  openAnimated,
  readAnimationFor,
  runPerFrame,
} from "../../lib/animated-image.js";
import { asInputErrorIfUndecodable, withImageEncodeContext } from "../../lib/image-error.js";
import {
  inputOutputFormat,
  outputFormatFor,
  resolveOutputFormat,
} from "../../lib/output-format.js";
import { createToolRoute } from "../tool-factory.js";

const settingsSchema = z
  .object({
    mode: z.enum(["quality", "targetSize", "minSize"]).default("quality"),
    quality: z.number().int().min(1).max(100).optional(),
    targetSizeKb: z.number().positive().optional(),
    minSizeKb: z.number().positive().optional(),
  })
  .refine((s) => s.mode !== "targetSize" || s.targetSizeKb !== undefined, {
    message: "targetSizeKb is required when mode is targetSize",
    path: ["targetSizeKb"],
  })
  .refine((s) => s.mode !== "minSize" || s.minSizeKb !== undefined, {
    message: "minSizeKb is required when mode is minSize",
    path: ["minSizeKb"],
  });

type CompressSettings = z.infer<typeof settingsSchema>;

async function runCompress(inputBuffer: Buffer, settings: CompressSettings, filename: string) {
  const outputFormat = await resolveOutputFormat(inputBuffer, filename);

  if (settings.mode === "minSize") {
    const animation = await readAnimationFor(inputBuffer, outputFormat.format);
    const minSizeBytes = kbToBytes(settings.minSizeKb ?? 0);
    if (needsPerFrame(animation)) {
      // Sharp cannot stack APNG frames, so the engine would silently keep
      // frame 1. An APNG already at the floor passes through untouched; one
      // below it is refused rather than flattened (#1065, #1181).
      if (inputBuffer.length >= minSizeBytes) {
        return {
          buffer: inputBuffer,
          filename,
          contentType: outputFormat.contentType,
          resultPayload: { minSizeKb: settings.minSizeKb, minSizeAlreadyAbove: true },
        };
      }
      throw new ToolInputError(
        "This animated PNG can't be raised to a minimum size without losing its frames. Convert it to an animated GIF or WebP first.",
        { code: "MULTI_FRAME_UNSUPPORTED" },
      );
    }
    let raised: Awaited<ReturnType<typeof increaseToMinSize>>;
    try {
      raised = await increaseToMinSize(inputBuffer, {
        minSizeBytes,
        format: outputFormat.format,
        animated: animation.animated,
      });
    } catch (err) {
      throw await asInputErrorIfUndecodable(inputBuffer, err);
    }
    return {
      buffer: raised.buffer,
      filename,
      contentType: outputFormat.contentType,
      resultPayload: {
        minSizeKb: settings.minSizeKb,
        ...(raised.alreadyAbove ? { minSizeAlreadyAbove: true } : {}),
        ...(raised.upscaledTo ? { minSizeUpscaledTo: raised.upscaledTo } : {}),
        ...(raised.padded ? { minSizePadded: true } : {}),
      },
    };
  }

  const animation = await readAnimationFor(inputBuffer, outputFormat.format);
  const targetKb = settings.mode === "targetSize" ? settings.targetSizeKb : undefined;

  // APNG frames cannot travel through Sharp's animated pipeline, and PNG has no
  // lossy knob, so each frame is re-encoded losslessly and the whole-file
  // target is checked against the assembled result (#1181). That is the honest
  // outcome for a container with no quality setting.
  if (needsPerFrame(animation)) {
    let buffer: Buffer;
    try {
      const perFrame = await runPerFrame(inputBuffer, outputFormatFor("png"), async (frame) =>
        sharp(frame).png({ compressionLevel: 9, adaptiveFiltering: true }).toBuffer(),
      );
      if (!perFrame) throw new Error("APNG frames must compress one at a time");
      buffer = perFrame;
    } catch (err) {
      throw await asInputErrorIfUndecodable(inputBuffer, err);
    }
    if (targetKb !== undefined && buffer.length > kbToBytes(targetKb)) {
      throw new ToolInputError("Compressed image exceeded target size", {
        code: "TARGET_SIZE_EXCEEDED",
      });
    }
    return { buffer, filename, contentType: outputFormat.contentType };
  }

  const image = openAnimated(inputBuffer, animation);

  const compressOptions: {
    quality?: number;
    targetSizeBytes?: number;
    animated?: boolean;
  } = { animated: animation.animated };

  if (targetKb) {
    compressOptions.targetSizeBytes = kbToBytes(targetKb);
  } else {
    compressOptions.quality = settings.quality ?? 80;
  }

  let buffer: Buffer;
  let resizedTo: { width: number; height: number } | undefined;
  try {
    const result = await compressDetailed(image, compressOptions);
    buffer = result.buffer ?? (await result.image.toBuffer());
    resizedTo = result.resizedTo;
  } catch (err) {
    throw await asInputErrorIfUndecodable(inputBuffer, err);
  }
  if (
    compressOptions.targetSizeBytes !== undefined &&
    buffer.length > compressOptions.targetSizeBytes
  ) {
    // The target is beyond what the encoder can reach, so this is the
    // request's fault, not a server bug. The tool input error carries the
    // stable code both the route and the failed job row answer with (#4471).
    throw new ToolInputError("Compressed image exceeded target size", {
      code: "TARGET_SIZE_EXCEEDED",
    });
  }
  return {
    buffer,
    filename,
    contentType: outputFormat.contentType,
    resultPayload: targetKb ? { targetKb, resizedTo } : undefined,
  };
}

const guardedCompress = withImageEncodeContext<CompressSettings>(
  "Image compression failed",
  (s) => s?.mode ?? "quality",
  runCompress,
);

export function registerCompress(app: FastifyInstance) {
  createToolRoute(app, {
    toolId: "compress",
    settingsSchema,
    outputFormat: inputOutputFormat,
    process: async (inputBuffer, settings, filename) => {
      const { buffer, contentType } = await guardedCompress(
        inputBuffer,
        settingsSchema.parse(settings),
        filename,
      );
      return { buffer, filename, contentType };
    },
    // v2 so target-size runs can tell the client whether the image was shrunk to fit.
    processV2: async (ctx) => {
      const input = ctx.inputs[0];
      return guardedCompress(input.buffer, settingsSchema.parse(ctx.settings), input.filename);
    },
  });
}
