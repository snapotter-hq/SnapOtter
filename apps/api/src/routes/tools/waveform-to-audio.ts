import { extractWaveformEnvelope } from "@snapotter/image-engine";
import { synthesizeWaveformWav } from "@snapotter/media-engine";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { asInputErrorIfUndecodable } from "../../lib/image-error.js";
import { InputValidationError } from "../../modality/contract.js";
import { createToolRoute } from "../tool-factory.js";

const settingsSchema = z.object({
  /** Seconds of audio to write. The detected columns are spread across it. */
  duration: z.number().min(0.5).max(120).default(5),
  carrier: z.enum(["tone", "noise"]).default("tone"),
  /** Tone pitch in Hz. Ignored when carrier is noise. */
  frequency: z.number().min(40).max(12_000).default(220),
  gainDb: z.number().min(-30).max(24).default(0),
  /**
   * mono reads one waveform. stereo assumes two stacked waveforms, top as the
   * left channel and bottom as the right.
   */
  channelMode: z.enum(["mono", "stereo"]).default("mono"),
});

export function registerWaveformToAudio(app: FastifyInstance) {
  createToolRoute(app, {
    toolId: "waveform-to-audio",
    inputKinds: ["image"],
    settingsSchema,
    process: async () => {
      throw new Error("waveform-to-audio is v2-only");
    },
    processV2: async (ctx) => {
      const settings = settingsSchema.parse(ctx.settings);
      const input = ctx.inputs[0];

      let envelope: Awaited<ReturnType<typeof extractWaveformEnvelope>>;
      try {
        envelope = await extractWaveformEnvelope(input.buffer, {
          channelCount: settings.channelMode === "stereo" ? 2 : 1,
        });
      } catch (err) {
        throw await asInputErrorIfUndecodable(input.buffer, err);
      }
      if (!envelope) {
        throw new InputValidationError(
          "No waveform found in the image. Upload a waveform picture on a plain background.",
        );
      }

      const buffer = synthesizeWaveformWav({
        channels: envelope.channels,
        durationS: settings.duration,
        carrier: settings.carrier,
        frequencyHz: settings.frequency,
        gainDb: settings.gainDb,
      });

      const base = input.filename.replace(/\.[^.]+$/, "");
      return {
        buffer,
        filename: `${base}_waveform.wav`,
        contentType: "audio/wav",
        resultPayload: {
          duration: settings.duration,
          channels: envelope.channels.length,
          columns: envelope.columns,
        },
      };
    },
  });
}
