import { stat } from "node:fs/promises";
import { join } from "node:path";
import { probeMedia, resolveEncoder } from "@snapotter/media-engine";
import { kbToBytes, ToolInputError } from "@snapotter/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  runFfmpegWithProgress,
  runMediaTool,
  stageMediaInputs,
  wavPcmCodec,
} from "../../lib/media-tool.js";
import { createToolRoute } from "../tool-factory.js";

// libmp3lame clamps the bitrate silently above these: MPEG-2.5 (8 kHz) tops out
// at 64 kbps, MPEG-2 (16/22.05 kHz) at 160 kbps. Reject instead of degrading.
const MP3_BITRATE_CAPS: Record<number, number> = { 8000: 64, 16000: 160, 22050: 160 };

/**
 * Target-size mode picks a constant bitrate from the probed duration. Lossy
 * CBR codecs are the only ones whose size follows the bitrate, so its formats
 * are the CBR pair: MP3 and AAC. Vorbis is VBR in this route, and FLAC/WAV are
 * lossless, so a size target cannot be honoured for them (issue #1061).
 */
const TARGET_FORMATS: ReadonlySet<string> = new Set(["mp3", "m4a"]);

/** Lowest bitrate target mode encodes at; below it the target is unreachable. */
export const TARGET_MIN_KBPS = 32;
/** Highest bitrate target mode encodes at, matching the bitrate setting's range. */
export const TARGET_MAX_KBPS = 320;
/**
 * Share of the byte budget the bitrate may spend. MP3 frames pad to a whole
 * frame and AAC/MP3 add container headers, so a bitrate that fits the file
 * exactly lands a little over (#1061).
 */
const TARGET_HEADROOM = 0.98;
/** Re-encodes allowed when measured output still exceeds the target. */
const TARGET_ATTEMPTS = 3;

/**
 * Constant bitrate (kbps) that fits a byte target over a known duration.
 * Rounded down so the estimate never spends more than the budget.
 */
export function targetBitrateKbps(targetBytes: number, durationS: number): number {
  return Math.floor((targetBytes * 8 * TARGET_HEADROOM) / durationS / 1000);
}

/**
 * The bitrate a format and sample rate can actually encode at. libmp3lame
 * caps low sample rates and would clamp a higher bitrate silently, so a
 * computed bitrate above the cap is lowered instead (the file only gets
 * smaller, which still meets a ceiling).
 */
export function targetBitrateCeiling(
  format: string,
  sampleRate: number | null | undefined,
): number {
  if (format !== "mp3" || !sampleRate) return TARGET_MAX_KBPS;
  return MP3_BITRATE_CAPS[sampleRate] ?? TARGET_MAX_KBPS;
}

/** Smallest file a duration can produce at the floor bitrate, in decimal KB. */
export function smallestTargetKbFor(durationS: number): number {
  return Math.ceil((TARGET_MIN_KBPS * durationS) / 8);
}

const settingsSchema = z
  .object({
    format: z.enum(["mp3", "wav", "ogg", "flac", "m4a"]).default("mp3"),
    // "bitrate" keeps the original behaviour; "targetSize" derives the bitrate
    // from the probed duration and the requested file size.
    mode: z.enum(["bitrate", "targetSize"]).default("bitrate"),
    bitrateKbps: z.number().int().min(32).max(320).default(192),
    targetSizeKb: z.number().positive().finite().optional(),
    // Omitted = preserve the source sample rate (no -ar flag).
    sampleRate: z
      .union(
        [
          z.literal(8000),
          z.literal(16000),
          z.literal(22050),
          z.literal(32000),
          z.literal(44100),
          z.literal(48000),
          z.literal(96000),
        ],
        {
          errorMap: () => ({
            message: "must be one of 8000, 16000, 22050, 32000, 44100, 48000, 96000",
          }),
        },
      )
      .optional(),
  })
  .superRefine((val, ctx) => {
    if (val.mode === "targetSize" && val.targetSizeKb === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["targetSizeKb"],
        message: "targetSizeKb is required when mode is targetSize",
      });
    }
    // bitrateKbps is unused in target mode; the derived bitrate is clamped
    // against these caps at encode time instead.
    if (val.format !== "mp3" || !val.sampleRate) return;
    if (val.sampleRate === 96000) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["sampleRate"],
        message: "MP3 output supports sample rates up to 48000 Hz",
      });
      return;
    }
    if (val.mode !== "bitrate") return;
    const cap = MP3_BITRATE_CAPS[val.sampleRate];
    if (cap && val.bitrateKbps > cap) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["bitrateKbps"],
        message: `MP3 at ${val.sampleRate} Hz supports at most ${cap} kbps`,
      });
    }
  });

const CONTENT_TYPES: Record<string, string> = {
  mp3: "audio/mpeg",
  wav: "audio/wav",
  ogg: "audio/ogg",
  flac: "audio/flac",
  m4a: "audio/mp4",
};

export function registerConvertAudio(app: FastifyInstance) {
  createToolRoute(app, {
    toolId: "convert-audio",
    settingsSchema,
    process: async () => {
      throw new Error("convert-audio is v2-only");
    },
    processV2: async (ctx) => {
      const settings = settingsSchema.parse(ctx.settings);
      const base = ctx.inputs[0].filename.replace(/\.[^.]+$/, "");
      const outName = `${base}.${settings.format}`;
      const rate = settings.sampleRate ? ["-ar", String(settings.sampleRate)] : [];

      const encodeArgs = (inPath: string, outPath: string, bitrateKbps: number): string[] => {
        switch (settings.format) {
          case "ogg": {
            // libvorbis ABR (-b:a) fails with "encoder setup failed" when the bitrate is
            // too high for the source sample rate (e.g. 8 kHz). Use quality VBR (-q:a),
            // which adapts to the rate. Map bitrate -> quality (~bitrate/32: 192k -> q6).
            const quality = (bitrateKbps / 32).toFixed(1);
            return [
              "-i",
              inPath,
              "-vn",
              "-c:a",
              resolveEncoder("vorbis"),
              "-q:a",
              quality,
              ...rate,
              outPath,
            ];
          }
          case "flac":
            return ["-i", inPath, "-vn", "-c:a", "flac", ...rate, outPath];
          case "m4a":
            return [
              "-i",
              inPath,
              "-vn",
              "-c:a",
              "aac",
              "-b:a",
              `${bitrateKbps}k`,
              ...rate,
              outPath,
            ];
          default:
            return [
              "-i",
              inPath,
              "-vn",
              "-c:a",
              resolveEncoder("mp3"),
              "-b:a",
              `${bitrateKbps}k`,
              ...rate,
              outPath,
            ];
        }
      };

      if (settings.mode === "targetSize") {
        const targetKb = settings.targetSizeKb as number;
        if (!TARGET_FORMATS.has(settings.format)) {
          throw new ToolInputError(
            `Target size needs MP3 or M4A output, not ${settings.format.toUpperCase()}`,
            { code: "AUDIO_TARGET_FORMAT_UNSUPPORTED" },
          );
        }

        const [inPath] = await stageMediaInputs(ctx);
        const info = await probeMedia(inPath);
        const audio = info.streams.find((s) => s.type === "audio");
        const durationS = info.durationS;
        if (!durationS || durationS <= 0) {
          throw new ToolInputError(
            "The audio's length could not be read, so a target size cannot be computed",
            { code: "AUDIO_DURATION_UNKNOWN" },
          );
        }

        const targetBytes = kbToBytes(targetKb);
        // The cap follows the rate the encoder will run at, not the source's:
        // resampling down lowers libmp3lame's ceiling (#1061).
        const ceiling = targetBitrateCeiling(
          settings.format,
          settings.sampleRate ?? audio?.sampleRate ?? null,
        );
        let bitrateKbps = Math.min(ceiling, targetBitrateKbps(targetBytes, durationS));

        if (bitrateKbps < TARGET_MIN_KBPS) {
          throw new ToolInputError(
            `A ${targetKb} KB target is too small: ${Math.round(durationS)} s of audio needs at least about ${smallestTargetKbFor(durationS)} KB at ${TARGET_MIN_KBPS} kbps`,
            { code: "AUDIO_TARGET_UNREACHABLE" },
          );
        }

        const outPath = join(ctx.scratchDir, "media", outName);
        let smallestSize = Number.POSITIVE_INFINITY;
        for (let attempt = 0; attempt < TARGET_ATTEMPTS; attempt++) {
          ctx.signal.throwIfAborted();
          await runFfmpegWithProgress(ctx, encodeArgs(inPath, outPath, bitrateKbps), durationS);
          const size = (await stat(outPath)).size;
          smallestSize = Math.min(smallestSize, size);
          if (size <= targetBytes) {
            return {
              scratchPath: outPath,
              filename: outName,
              contentType: CONTENT_TYPES[settings.format],
              resultPayload: { targetKb, targetMet: true, bitrateKbps },
            };
          }
          // Already at the floor and still over: no lower bitrate exists.
          if (bitrateKbps === TARGET_MIN_KBPS) break;
          const scaled = Math.floor((bitrateKbps * targetBytes * 0.95) / size);
          if (scaled >= bitrateKbps) break;
          bitrateKbps = Math.max(TARGET_MIN_KBPS, scaled);
        }
        // The computed bitrate fit the budget but frame padding or headers
        // pushed the real file over, even after the floor re-encode. Say what
        // the audio can actually reach instead of the theoretical minimum.
        throw new ToolInputError(
          `A ${targetKb} KB target is too small: the smallest output this audio allows is about ${Math.ceil(smallestSize / 1000)} KB`,
          { code: "AUDIO_TARGET_UNREACHABLE" },
        );
      }

      const { outPath } = await runMediaTool(ctx, outName, (inPath, out, { audio }) => {
        // WAV keeps the source's bit depth, so it needs the probed stream.
        if (settings.format === "wav") {
          return ["-i", inPath, "-vn", "-c:a", wavPcmCodec([audio]), ...rate, out];
        }
        return encodeArgs(inPath, out, settings.bitrateKbps);
      });
      return {
        scratchPath: outPath,
        filename: outName,
        contentType: CONTENT_TYPES[settings.format],
      };
    },
  });
}
