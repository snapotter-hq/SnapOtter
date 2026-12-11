import { extname, join } from "node:path";
import { probeMedia } from "@snapotter/media-engine";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { hexColor } from "../../lib/hex-color.js";
import {
  aspectFillFilter,
  assertAspectCanvasFits,
  canvasFor,
  coverCanvasFor,
  runFfmpegWithProgress,
  stageMediaInputs,
  TARGETS,
  type TargetKey,
  videoContentType,
  videoEncodeArgsForContainer,
} from "../../lib/media-tool.js";
import { createToolRoute } from "../tool-factory.js";

/**
 * Aspect ratios that map to a fixed target. `custom` takes ratioW:ratioH.
 * 4:5 is Instagram's feed canvas, 9:16 is Reels/TikTok/Shorts, 16:9 YouTube.
 */
export const aspectPadSettingsSchema = z.object({
  target: z.enum(["16:9", "9:16", "1:1", "4:5", "4:3", "3:4", "custom"]).default("9:16"),
  ratioW: z.number().int().min(1).max(100).default(1),
  ratioH: z.number().int().min(1).max(100).default(1),
  fill: z.enum(["pad", "blur", "crop"]).default("pad"),
  color: hexColor.default("#000000"),
  blur: z.number().min(2).max(50).default(20),
});

type AspectPadSettings = z.infer<typeof aspectPadSettingsSchema>;

function resolveRatio(settings: Pick<AspectPadSettings, "target" | "ratioW" | "ratioH">) {
  return settings.target === "custom"
    ? ([settings.ratioW, settings.ratioH] as const)
    : TARGETS[settings.target as TargetKey];
}

export function registerAspectPad(app: FastifyInstance) {
  createToolRoute(app, {
    toolId: "aspect-pad",
    settingsSchema: aspectPadSettingsSchema,
    // Reject oversized pad/blur canvases before enqueue using the intake probe.
    // Crop uses coverCanvasFor, which stays bounded by the source dimensions.
    preValidate: ({ inputs, settings }) => {
      if (settings.fill === "crop") return;
      const srcW = inputs[0]?.width ?? 0;
      const srcH = inputs[0]?.height ?? 0;
      if (srcW <= 0 || srcH <= 0) return;
      const [rw, rh] = resolveRatio(settings);
      const { cw, ch } = canvasFor(srcW, srcH, rw, rh);
      assertAspectCanvasFits(cw, ch);
    },
    process: async () => {
      throw new Error("aspect-pad is v2-only");
    },
    processV2: async (ctx) => {
      const settings = aspectPadSettingsSchema.parse(ctx.settings);
      const origExt = extname(ctx.inputs[0].filename) || ".mp4";
      const base = ctx.inputs[0].filename.replace(/\.[^.]+$/, "");
      const outName = `${base}_padded${origExt}`;
      const contentType = videoContentType(origExt);

      const [inPath] = await stageMediaInputs(ctx);
      const info = await probeMedia(inPath);
      const v = info.streams.find((s) => s.type === "video");
      const srcW = v?.width ?? 0;
      const srcH = v?.height ?? 0;

      const [rw, rh] = resolveRatio(settings);
      // Padding keeps the native frame and grows the canvas around it; cropping
      // fits the largest canvas inside the source so it never upscales.
      const { cw, ch } =
        settings.fill === "crop"
          ? coverCanvasFor(srcW, srcH, rw, rh)
          : canvasFor(srcW, srcH, rw, rh);
      // Batch and pipeline runs skip preValidate, so check again before FFmpeg.
      if (settings.fill !== "crop") {
        assertAspectCanvasFits(cw, ch);
      }

      const { filter, complex } = aspectFillFilter(
        cw,
        ch,
        settings.fill,
        settings.color,
        settings.blur,
      );

      const outPath = join(ctx.scratchDir, "media", outName);
      await runFfmpegWithProgress(
        ctx,
        [
          "-i",
          inPath,
          ...(complex
            ? ["-filter_complex", filter, "-map", "[v]", "-map", "0:a?"]
            : ["-vf", filter]),
          ...videoEncodeArgsForContainer(origExt),
          "-c:a",
          "copy",
          outPath,
        ],
        info.durationS,
      );

      return {
        scratchPath: outPath,
        filename: outName,
        contentType,
        resultPayload: { width: cw, height: ch, fill: settings.fill },
      };
    },
  });
}
