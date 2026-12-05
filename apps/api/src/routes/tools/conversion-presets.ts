import {
  BASE_CONFIG,
  COMPRESS_PRESETS,
  CONVERSION_PRESETS,
  isToolDisabled,
} from "@snapotter/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  type AnyToolRouteConfig,
  createToolRoute,
  getToolConfig,
  type ToolProcessV2,
} from "../tool-factory.js";
import { registerImageToPdfPreset } from "./image-to-pdf.js";
import { registerPdfToImagePreset } from "./pdf-to-image.js";
import { registerSvgToRasterPreset } from "./svg-to-raster.js";
import { videoToGifSettingsSchema } from "./video-to-gif.js";

/**
 * Narrow settings schema per preset base. Presets lock the output format, so
 * they expose only an optional quality/video knob (or the base's own knobs
 * when the preset keeps them). The locked format is merged in and the result
 * parsed through the base's own schema (see delegateToBase). Only
 * registry-group bases reach this; the three custom ZIP bases register through
 * their own parameterized registrars.
 */
function presetSchema(base: string) {
  if (base === "convert") {
    return z.object({ quality: z.number().int().min(1).max(100).optional() });
  }
  if (base === "convert-video") {
    return z.object({ quality: z.enum(["high", "balanced", "small"]).optional() });
  }
  if (base === "video-to-gif") {
    // The GIF presets expose every video-to-gif knob. A bare z.object({})
    // stripped fps/width/durationS, so all four silently ran the defaults
    // (#4467).
    return videoToGifSettingsSchema;
  }
  return z.object({});
}

/**
 * Run a preset through its base tool. The merged settings go through the
 * base's schema first so its defaults apply: a base whose processV2 never
 * re-parses (vectorize wraps a legacy process function) otherwise gets
 * `undefined` for every setting the preset leaves out, and potrace with
 * `threshold: undefined` returned a blank SVG for every raster-to-SVG preset
 * (#4417).
 */
function delegateToBase(
  presetId: string,
  baseId: string,
  baseConfig: AnyToolRouteConfig,
  locked: Record<string, unknown>,
): ToolProcessV2 {
  return async (ctx) => {
    if (!baseConfig.processV2) {
      throw new Error(`Base "${baseId}" has no processV2 for preset "${presetId}"`);
    }
    const settings = baseConfig.settingsSchema.parse({
      ...locked,
      ...(ctx.settings as Record<string, unknown>),
    });
    return baseConfig.processV2({ ...ctx, settings });
  };
}

/**
 * The base's pre-enqueue check, run on the settings the base will see. A
 * preset without it queues input the base refuses up front, so a non-font sent
 * to otf-to-ttf became a failed job instead of a 400 (#5053).
 */
function delegatePreValidate(
  baseConfig: AnyToolRouteConfig,
  locked: Record<string, unknown>,
): AnyToolRouteConfig["preValidate"] {
  const preValidate = baseConfig.preValidate;
  if (!preValidate) return undefined;
  return ({ inputs, settings }) =>
    preValidate({
      inputs,
      settings: baseConfig.settingsSchema.parse({
        ...locked,
        ...(settings as Record<string, unknown>),
      }),
    });
}

/**
 * Register all conversion-preset routes. Registry-group presets delegate to the
 * base tool's registered processV2 with their locked settings merged in, so they
 * MUST be registered after the base tools (ensured by index.ts ordering). The
 * three custom ZIP bases (image-to-pdf, pdf-to-image, svg-to-raster) reuse their
 * own parameterized registrars.
 *
 * A preset is skipped when `skipTools` holds its own id or its base id, so
 * disabling a tool closes every route that runs it. The ZIP registrars and
 * any preset disabled by its own id would otherwise stay live.
 * `skippedByPolicy` counts those; presets lost to a missing base are not in it.
 */
export function registerConversionPresets(
  app: FastifyInstance,
  skipTools: ReadonlySet<string> = new Set(),
): { registered: number; skippedByPolicy: number } {
  let skipped = 0;
  let skippedByPolicy = 0;
  const isSkipped = (preset: { id: string }) => isToolDisabled(preset.id, skipTools);
  for (const preset of CONVERSION_PRESETS) {
    if (isSkipped(preset)) {
      skippedByPolicy++;
      continue;
    }
    const cfg = BASE_CONFIG[preset.base];
    if (cfg.group === "image-to-pdf") {
      registerImageToPdfPreset(app, preset.id, preset.sourceInputs);
      continue;
    }
    if (cfg.group === "pdf-to-image") {
      registerPdfToImagePreset(app, preset.id, preset.locked.format as string);
      continue;
    }
    if (cfg.group === "svg-to-raster") {
      registerSvgToRasterPreset(app, preset.id, preset.locked.outputFormat as string);
      continue;
    }

    // group "registry": delegate to the base tool's processV2 with locked settings merged in.
    const baseConfig = getToolConfig(preset.base);
    if (!baseConfig) {
      // A missing base must degrade to a disabled preset, not a boot crash:
      // one bad environment crash-looped an instance 287 times (Sentry
      // NODE-21). CI still fails hard via the tool-route drift test, so the
      // official image can't ship with a hole.
      app.log.error(
        { presetId: preset.id, base: preset.base },
        "conversion preset base tool missing; preset disabled",
      );
      skipped++;
      continue;
    }
    createToolRoute(app, {
      toolId: preset.id,
      // A subtitle preset's .srt/.vtt/.ass upload must go through the subtitle
      // input handler its base uses, not the video one its modality implies.
      inputKinds: baseConfig.inputKinds,
      settingsSchema: presetSchema(preset.base),
      preValidate: delegatePreValidate(baseConfig, preset.locked),
      process: async () => {
        throw new Error(`${preset.id} is v2-only`);
      },
      processV2: delegateToBase(preset.id, preset.base, baseConfig, preset.locked),
    });
  }

  for (const preset of COMPRESS_PRESETS) {
    if (isSkipped(preset)) {
      skippedByPolicy++;
      continue;
    }
    const baseConfig = getToolConfig(preset.base);
    if (!baseConfig) {
      app.log.error(
        { presetId: preset.id, base: preset.base },
        "compress preset base tool missing; preset disabled",
      );
      skipped++;
      continue;
    }
    createToolRoute(app, {
      toolId: preset.id,
      settingsSchema: presetSchema(preset.base),
      process: async () => {
        throw new Error(`${preset.id} is v2-only`);
      },
      processV2: delegateToBase(preset.id, preset.base, baseConfig, preset.locked),
    });
  }

  return {
    registered: CONVERSION_PRESETS.length + COMPRESS_PRESETS.length - skipped - skippedByPolicy,
    skippedByPolicy,
  };
}
