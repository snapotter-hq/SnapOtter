import {
  MAX_RESIZE_OUTPUT_DIMENSION,
  MAX_RESIZE_PERCENTAGE,
  resize,
  type SharpFormat,
} from "@snapotter/image-engine";
import {
  IMAGE_DPI_FORMATS,
  isSocialMediaPresetId,
  MAX_IMAGE_DPI,
  physicalToPixels,
  SOCIAL_MEDIA_PRESET_BY_ID,
  ToolInputError,
} from "@snapotter/shared";
import type { FastifyInstance } from "fastify";
import sharp from "sharp";
import { z } from "zod";
import { env } from "../../config.js";
import {
  needsPerFrame,
  openAnimated,
  readAnimationFor,
  readTiffPagesFor,
  runPerFrame,
} from "../../lib/animated-image.js";
import { hexColor } from "../../lib/hex-color.js";
import { asInputErrorIfUndecodable, withImageEncodeContext } from "../../lib/image-error.js";
import { inputOutputFormat, resolveOutputFormat } from "../../lib/output-format.js";
import { createToolRoute } from "../tool-factory.js";

/** Output formats whose encoders keep an alpha channel. */
const ALPHA_OUTPUT_FORMATS: ReadonlySet<SharpFormat> = new Set<SharpFormat>([
  "png",
  "webp",
  "avif",
  "gif",
  "tiff",
  "jxl",
]);

const TRANSPARENT_BACKGROUND = { r: 0, g: 0, b: 0, alpha: 0 } as const;

/** Output containers that carry a density tag Sharp writes (see image-dpi). */
const DPI_CAPABLE_FORMATS: ReadonlySet<string> = new Set<string>(IMAGE_DPI_FORMATS);

function parseHex(hex: string) {
  return {
    r: Number.parseInt(hex.slice(1, 3), 16),
    g: Number.parseInt(hex.slice(3, 5), 16),
    b: Number.parseInt(hex.slice(5, 7), 16),
    alpha: 1,
  };
}

const settingsSchema = z
  .object({
    width: z.number().finite().positive().max(MAX_RESIZE_OUTPUT_DIMENSION).optional(),
    height: z.number().finite().positive().max(MAX_RESIZE_OUTPUT_DIMENSION).optional(),
    fit: z.enum(["contain", "cover", "fill", "inside", "outside"]).optional(),
    withoutEnlargement: z.boolean().default(false),
    percentage: z.number().finite().positive().max(MAX_RESIZE_PERCENTAGE).optional(),
    // A named platform canvas. The pixel size lives in SOCIAL_MEDIA_PRESETS so
    // the API and the web picker cannot disagree (#1071).
    preset: z.string().optional(),
    // Padding colour for contain. Without it, alpha formats stay transparent and
    // JPEG keeps Sharp's opaque black.
    background: hexColor.optional(),
    // Physical sizes are converted to pixels at `dpi`; `px` keeps the old
    // dimensions exactly as they always were (#1063).
    unit: z.enum(["px", "cm", "mm", "in"]).default("px"),
    dpi: z.number().int().min(1).max(MAX_IMAGE_DPI).default(300),
  })
  .superRefine((s, ctx) => {
    const physical = s.unit !== "px";
    if (physical) {
      if (s.percentage !== undefined) {
        ctx.addIssue({
          code: "custom",
          path: ["unit"],
          message: "A physical unit cannot be combined with percentage",
        });
      }
      if (s.preset !== undefined) {
        ctx.addIssue({
          code: "custom",
          path: ["unit"],
          message: "A physical unit cannot be combined with a preset",
        });
      }
    }
    if (s.preset !== undefined) {
      if (!isSocialMediaPresetId(s.preset)) {
        ctx.addIssue({
          code: "custom",
          path: ["preset"],
          message: `Unknown preset "${s.preset}"`,
        });
        return;
      }
      if (s.width !== undefined || s.height !== undefined || s.percentage !== undefined) {
        ctx.addIssue({
          code: "custom",
          path: ["preset"],
          message: "A preset sets the size; use width, height, or percentage without a preset",
        });
      }
      return;
    }
    if (s.width === undefined && s.height === undefined && s.percentage === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["width"],
        message: "At least one of width, height, percentage, or preset is required",
      });
      return;
    }
    if (!physical) {
      // Pixel dimensions stay whole. The web panel sends numbers, not strings,
      // so 100.5 is a client bug rather than a value to round behind its back.
      for (const [key, value] of [
        ["width", s.width],
        ["height", s.height],
      ] as const) {
        if (value !== undefined && !Number.isInteger(value)) {
          ctx.addIssue({
            code: "custom",
            path: [key],
            message: "Pixel dimensions must be whole numbers",
          });
        }
      }
      return;
    }
    // Enforce the caps on the converted pixel size, not the physical number.
    const convert = (value: number) => physicalToPixels(value, s.unit, s.dpi);
    const pixels: Array<{ key: "width" | "height"; value: number; px: number }> = [];
    for (const [key, value] of [
      ["width", s.width],
      ["height", s.height],
    ] as const) {
      if (value === undefined) continue;
      const px = convert(value);
      pixels.push({ key, value, px });
      if (px < 1) {
        ctx.addIssue({
          code: "custom",
          path: [key],
          message: `${value} ${s.unit} at ${s.dpi} DPI is less than 1 pixel`,
        });
      } else if (px > MAX_RESIZE_OUTPUT_DIMENSION) {
        ctx.addIssue({
          code: "custom",
          path: [key],
          message: `${key === "width" ? "Width" : "Height"} of ${value} ${s.unit} at ${s.dpi} DPI is ${px} pixels, over the ${MAX_RESIZE_OUTPUT_DIMENSION}-pixel side limit`,
        });
      }
    }
    const maxOutputPixels = env.MAX_RESIZE_OUTPUT_PIXELS;
    if (
      maxOutputPixels > 0 &&
      pixels.length === 2 &&
      pixels[0].px * pixels[1].px > maxOutputPixels
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["width"],
        message: `${pixels[0].value} x ${pixels[1].value} ${s.unit} at ${s.dpi} DPI is ${pixels[0].px} x ${pixels[1].px} pixels, over the ${maxOutputPixels} pixel limit`,
      });
    }
  })
  .transform((s) => {
    // Convert once here so every downstream path, including pipelines, sees the
    // same pixel dimensions the web hint shows.
    const width =
      s.unit !== "px" && s.width !== undefined ? physicalToPixels(s.width, s.unit, s.dpi) : s.width;
    const height =
      s.unit !== "px" && s.height !== undefined
        ? physicalToPixels(s.height, s.unit, s.dpi)
        : s.height;
    if (s.preset === undefined) return { ...s, width, height, fit: s.fit ?? ("contain" as const) };
    const preset = SOCIAL_MEDIA_PRESET_BY_ID[s.preset];
    // A platform canvas is meant to be filled, so a bare preset crops to cover;
    // an explicit fit (contain, fill, ...) still wins.
    return { ...s, width: preset.width, height: preset.height, fit: s.fit ?? ("cover" as const) };
  });

export function registerResize(app: FastifyInstance) {
  createToolRoute(app, {
    toolId: "resize",
    settingsSchema,
    outputFormat: inputOutputFormat,
    process: withImageEncodeContext<z.infer<typeof settingsSchema>>(
      "Image resize failed",
      (s) => s?.fit ?? "contain",
      async (inputBuffer, settings, filename) => {
        const outputFormat = await resolveOutputFormat(inputBuffer, filename);
        // resize is page-aware, so a GIF/WebP animation and a TIFF page stack
        // both keep every frame through it.
        const frames =
          outputFormat.format === "tiff"
            ? await readTiffPagesFor(inputBuffer, outputFormat.format)
            : await readAnimationFor(inputBuffer, outputFormat.format);
        // A physical size only prints right when the output carries the density
        // tag, and that tag is global to the file. Refuse inputs whose writer
        // rebuilds or shares headers instead of returning a file that prints at
        // the wrong size (#1063).
        if (settings.unit !== "px") {
          if (!DPI_CAPABLE_FORMATS.has(outputFormat.format)) {
            throw new ToolInputError(
              `A ${outputFormat.format} file cannot store a print resolution. Resize by pixels, or convert it to PNG, JPEG, or TIFF first.`,
              { code: "DPI_UNSUPPORTED_FORMAT" },
            );
          }
          if (needsPerFrame(frames)) {
            throw new ToolInputError(
              "Resizing to a physical size is not supported for animated APNGs because the density tag rebuilds their frames. Resize by pixels instead.",
              { code: "INVALID_SETTINGS" },
            );
          }
          if (frames.animated && frames.pages > 1) {
            // A TIFF page stack comes back without a container label; the
            // format gate above already refused every density-less container.
            throw new ToolInputError(
              "Resizing to a physical size is not supported for multi-page TIFFs because the density tag applies to the whole file. Resize by pixels instead.",
              { code: "INVALID_SETTINGS" },
            );
          }
        }
        // A named preset and its fit are resolved by the schema, so build one
        // option set for both paths and drop the two string settings. Sharp pads
        // contain with opaque black. Use the requested colour when one is
        // given, else transparent padding when the output can carry alpha; JPEG
        // keeps the opaque default.
        const background =
          settings.fit === "contain"
            ? settings.background
              ? parseHex(settings.background)
              : ALPHA_OUTPUT_FORMATS.has(outputFormat.format)
                ? TRANSPARENT_BACKGROUND
                : undefined
            : undefined;
        const resizeOptions = {
          width: settings.width,
          height: settings.height,
          fit: settings.fit,
          withoutEnlargement: settings.withoutEnlargement,
          percentage: settings.percentage,
          // Operator setting: 0 lifts the pixel cap, undefined would fall back
          // to the shared default. The per-side ceiling still applies.
          maxOutputPixels: env.MAX_RESIZE_OUTPUT_PIXELS,
          ...(background ? { background } : {}),
        };
        // Sharp cannot stack APNG frames, so those resize one frame at a time
        // and go back out through the APNG writer (#1181).
        if (needsPerFrame(frames)) {
          const perFrame = await runPerFrame(inputBuffer, outputFormat, async (frame) => {
            const result = await resize(sharp(frame), resizeOptions);
            return result.toFormat("png").toBuffer();
          });
          if (!perFrame) throw new Error("APNG frames must resize one at a time");
          return { buffer: perFrame, filename, contentType: outputFormat.contentType };
        }
        const image = openAnimated(inputBuffer, frames);
        const resized = await resize(image, resizeOptions);
        // Density is only written in physical mode, so px requests keep the
        // exact bytes and metadata they had before this mode existed.
        const result =
          settings.unit !== "px" ? resized.withMetadata({ density: settings.dpi }) : resized;
        let buffer: Buffer;
        try {
          buffer = await result
            .toFormat(outputFormat.format, outputFormat.encoderOptions)
            .toBuffer();
        } catch (err) {
          throw await asInputErrorIfUndecodable(inputBuffer, err);
        }
        return { buffer, filename, contentType: outputFormat.contentType };
      },
    ),
  });
}
