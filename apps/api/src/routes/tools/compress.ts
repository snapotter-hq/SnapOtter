import { compressDetailed, increaseToMinSize } from "@snapotter/image-engine";
import { formatTargetKb, kbToBytes, ToolInputError } from "@snapotter/shared";
import type { FastifyInstance } from "fastify";
import sharp from "sharp";
import { z } from "zod";
import {
  needsPerFrame,
  openAnimated,
  readAnimationFor,
  runPerFrame,
} from "../../lib/animated-image.js";
import { decodeApngFrames, encodeApng, sampleApngFrames } from "../../lib/apng.js";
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
    targetSizeKb: z.number().positive().finite().optional(),
    minSizeKb: z.number().positive().finite().optional(),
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

/** Two frames is the floor: one frame is a still, not an animation. */
const MIN_APNG_FRAMES = 2;
/** Same scale ladder the still target-size search walks. */
const APNG_SCALE_FACTOR = 0.75;
const APNG_MAX_SCALE_PASSES = 8;
const MIN_APNG_SIDE = 10;

interface ApngSource {
  width: number;
  height: number;
  delays: number[];
  loop: number;
}

interface ApngTargetResult {
  buffer: Buffer;
  resizedTo?: { width: number; height: number };
  /** Set only when frames were dropped, so the result can say so (#5930). */
  frames?: { kept: number; original: number };
}

/**
 * Squeeze an APNG under a byte target (#5894).
 *
 * PNG has no lossy setting that survives the APNG writer, and every frame
 * shares one IHDR, so per-frame palette output cannot be joined into one file.
 * What the container does have is time: keeping fewer frames and folding the
 * dropped frames' delays into the ones that remain keeps every kept pixel
 * lossless and the animation's total duration unchanged. Frame rate is the
 * first lever. Only when even two frames at full size miss the target are
 * those two frames scaled down, the same fallback the still path takes.
 */
async function compressApngToTarget(
  inputBuffer: Buffer,
  info: ApngSource,
  targetBytes: number,
): Promise<ApngTargetResult> {
  const frames = await decodeApngFrames(inputBuffer);
  const framesKept = (kept: number) =>
    kept < frames.length ? { frames: { kept, original: frames.length } } : {};

  const full = await encodeApng(frames, info.delays, info.loop);
  if (full.length <= targetBytes) return { buffer: full };

  // Frame count alone is the quality axis, so the largest sample that fits is
  // monotonic enough for a binary search.
  if (frames.length > MIN_APNG_FRAMES) {
    let low = MIN_APNG_FRAMES;
    let high = frames.length - 1;
    let best: { buffer: Buffer; kept: number } | null = null;
    while (low <= high) {
      const keep = Math.floor((low + high) / 2);
      const sample = sampleApngFrames(frames, info.delays, keep);
      const candidate = await encodeApng(sample.frames, sample.delays, info.loop);
      if (candidate.length <= targetBytes) {
        best = { buffer: candidate, kept: keep };
        low = keep + 1;
      } else {
        high = keep - 1;
      }
    }
    if (best) return { buffer: best.buffer, ...framesKept(best.kept) };
  }

  const floorSample = sampleApngFrames(frames, info.delays, MIN_APNG_FRAMES);
  for (let pass = 1; pass <= APNG_MAX_SCALE_PASSES; pass++) {
    const factor = APNG_SCALE_FACTOR ** pass;
    const width = Math.round(info.width * factor);
    const height = Math.round(info.height * factor);
    if (width < MIN_APNG_SIDE || height < MIN_APNG_SIDE) break;
    const resized = await Promise.all(
      floorSample.frames.map((frame) =>
        sharp(frame)
          .resize(width, height)
          .png({ compressionLevel: 9, adaptiveFiltering: true })
          .toBuffer(),
      ),
    );
    const candidate = await encodeApng(resized, floorSample.delays, info.loop);
    if (candidate.length <= targetBytes) {
      return {
        buffer: candidate,
        resizedTo: { width, height },
        ...framesKept(floorSample.frames.length),
      };
    }
  }

  throw new ToolInputError(
    `Couldn't get this animation under ${formatTargetKb(targetBytes)}, even at two frames and its smallest size. Try a larger target.`,
    { code: "TARGET_SIZE_UNREACHABLE" },
  );
}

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

  // APNG frames cannot travel through Sharp's animated pipeline. Quality mode
  // re-encodes each frame losslessly at max zlib compression, and target-size
  // mode trades frame rate first and then size, the levers the container
  // actually has (#1181, #5894). Passing the PNG options through runPerFrame
  // lets encodeApng run the level-9 pass once instead of discarding it behind
  // default re-encodes (#5932).
  if (needsPerFrame(animation)) {
    let buffer: Buffer;
    let resizedTo: ApngTargetResult["resizedTo"];
    let frames: ApngTargetResult["frames"];
    try {
      if (targetKb !== undefined) {
        const result = await compressApngToTarget(
          inputBuffer,
          {
            width: animation.width,
            height: animation.pageHeight,
            delays: animation.delay ?? [],
            loop: animation.loop ?? 0,
          },
          kbToBytes(targetKb),
        );
        buffer = result.buffer;
        resizedTo = result.resizedTo;
        frames = result.frames;
      } else {
        const perFrame = await runPerFrame(
          inputBuffer,
          {
            ...outputFormatFor("png"),
            encoderOptions: { compressionLevel: 9, adaptiveFiltering: true },
          },
          async (frame) => frame,
        );
        if (!perFrame) throw new Error("APNG frames must compress one at a time");
        buffer = perFrame;
      }
    } catch (err) {
      throw await asInputErrorIfUndecodable(inputBuffer, err);
    }
    return {
      buffer,
      filename,
      contentType: outputFormat.contentType,
      resultPayload: targetKb ? { targetKb, resizedTo, frames } : undefined,
    };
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
