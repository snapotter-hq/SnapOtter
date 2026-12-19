import type { SharpFormat } from "@snapotter/image-engine";
import sharp, { type Metadata, type OverlayOptions } from "sharp";
import { InputValidationError } from "../modality/contract.js";
import { runPerFrame } from "./animated-image.js";
import { asInputErrorIfUndecodable } from "./image-error.js";
import { type OutputFormat, outputFormatFor, resolveOutputFormat } from "./output-format.js";

export type AnnotateFormat = "auto" | "png" | "jpeg" | "jpg" | "webp" | "avif" | "tiff";
export type AnnotationType = "arrow" | "rect" | "ellipse" | "line" | "text" | "blur";

export interface AnnotationItem {
  type: AnnotationType;
  x: number;
  y: number;
  width: number;
  height: number;
  x2?: number;
  y2?: number;
  points?: number[];
  text?: string;
  color: string;
  fill?: string;
  strokeWidth: number;
  fontSize: number;
  opacity: number;
  blurSigma: number;
}

export interface AnnotateSettings {
  annotations: AnnotationItem[];
  format: AnnotateFormat;
  quality: number;
}

const INVISIBLE_TEXT = /^[\s\u200b-\u200d\u2060\ufeff]*$/;

function escapeMarkup(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function fmt(n: number): string {
  return Number.isFinite(n) ? n.toFixed(2) : "0";
}

function buildArrowSvg(item: AnnotationItem): string {
  const x1 = item.points && item.points.length >= 4 ? item.points[0] : item.x;
  const y1 = item.points && item.points.length >= 4 ? item.points[1] : item.y;
  const x2 =
    item.points && item.points.length >= 4 ? item.points[2] : (item.x2 ?? item.x + item.width);
  const y2 = item.points && item.points.length >= 4 ? item.points[3] : (item.y2 ?? item.y);

  const dx = x2 - x1;
  const dy = y2 - y1;
  const length = Math.hypot(dx, dy);
  if (length < 0.5) return "";

  const ux = dx / length;
  const uy = dy / length;
  const headLen = Math.min(length * 0.65, Math.max(15, item.strokeWidth * 3));
  const headHalf = Math.max(6, Math.round(item.strokeWidth * 2.4)) / 2;

  const shaftEndX = x2 - ux * headLen * 0.7;
  const shaftEndY = y2 - uy * headLen * 0.7;

  const baseX = x2 - ux * headLen;
  const baseY = y2 - uy * headLen;
  const perpX = -uy;
  const perpY = ux;

  const p1x = baseX + perpX * headHalf;
  const p1y = baseY + perpY * headHalf;
  const p2x = baseX - perpX * headHalf;
  const p2y = baseY - perpY * headHalf;

  const opacityAttr = item.opacity < 1 ? ` opacity="${fmt(item.opacity)}"` : "";
  return (
    `<g${opacityAttr}>` +
    `<line x1="${fmt(x1)}" y1="${fmt(y1)}" x2="${fmt(shaftEndX)}" y2="${fmt(shaftEndY)}" ` +
    `stroke="${item.color}" stroke-width="${fmt(item.strokeWidth)}" stroke-linecap="round"/>` +
    `<polygon points="${fmt(x2)},${fmt(y2)} ${fmt(p1x)},${fmt(p1y)} ${fmt(p2x)},${fmt(p2y)}" ` +
    `fill="${item.fill ?? item.color}"/>` +
    "</g>"
  );
}

function buildLineSvg(item: AnnotationItem): string {
  const pts =
    item.points && item.points.length >= 4
      ? item.points.slice(0, item.points.length - (item.points.length % 2))
      : [item.x, item.y, item.x2 ?? item.x + item.width, item.y2 ?? item.y];

  if (pts.length < 4) return "";
  const pairs: string[] = [];
  for (let i = 0; i < pts.length; i += 2) {
    pairs.push(`${fmt(pts[i])},${fmt(pts[i + 1])}`);
  }
  const opacityAttr = item.opacity < 1 ? ` opacity="${fmt(item.opacity)}"` : "";
  return (
    `<polyline points="${pairs.join(" ")}" fill="none" stroke="${item.color}" ` +
    `stroke-width="${fmt(item.strokeWidth)}" stroke-linecap="round" stroke-linejoin="round"${opacityAttr}/>`
  );
}

function buildShapeSvg(item: AnnotationItem): string {
  switch (item.type) {
    case "arrow":
      return buildArrowSvg(item);
    case "line":
      return buildLineSvg(item);
    case "rect": {
      const opacityAttr = item.opacity < 1 ? ` opacity="${fmt(item.opacity)}"` : "";
      const fill = item.fill ?? "none";
      return (
        `<rect x="${fmt(item.x)}" y="${fmt(item.y)}" width="${fmt(item.width)}" height="${fmt(item.height)}" ` +
        `fill="${fill}" stroke="${item.color}" stroke-width="${fmt(item.strokeWidth)}"${opacityAttr}/>`
      );
    }
    case "ellipse": {
      const opacityAttr = item.opacity < 1 ? ` opacity="${fmt(item.opacity)}"` : "";
      const fill = item.fill ?? "none";
      const rx = item.width / 2;
      const ry = item.height / 2;
      const cx = item.x + rx;
      const cy = item.y + ry;
      return (
        `<ellipse cx="${fmt(cx)}" cy="${fmt(cy)}" rx="${fmt(rx)}" ry="${fmt(ry)}" ` +
        `fill="${fill}" stroke="${item.color}" stroke-width="${fmt(item.strokeWidth)}"${opacityAttr}/>`
      );
    }
    default:
      return "";
  }
}

async function renderTextAnnotation(
  item: AnnotationItem,
  canvasWidth: number,
  canvasHeight: number,
): Promise<OverlayOptions | null> {
  if (!item.text || INVISIBLE_TEXT.test(item.text)) return null;

  const left = Math.round(item.x);
  const top = Math.round(item.y);
  const maxRenderWidth = Math.max(32, canvasWidth - Math.max(0, left));
  const alphaPct = Math.max(5, Math.min(100, Math.round(item.opacity * 100)));
  const spanAttrs =
    alphaPct < 100
      ? `foreground="${item.color}" alpha="${alphaPct}%"`
      : `foreground="${item.color}"`;

  const rendered = await sharp({
    text: {
      text: `<span ${spanAttrs}>${escapeMarkup(item.text)}</span>`,
      font: `sans-serif ${Math.round(item.fontSize)}`,
      dpi: 72,
      rgba: true,
      width: maxRenderWidth,
      wrap: "word-char",
    },
  })
    .png()
    .toBuffer({ resolveWithObject: true })
    .catch((err: unknown) => {
      if (err instanceof Error && /too big/i.test(err.message)) {
        throw new InputValidationError(
          "The text annotation is too large to render. Use a smaller font size or shorter text.",
        );
      }
      throw err;
    });

  const x0 = Math.max(0, left);
  const y0 = Math.max(0, top);
  const x1 = Math.min(canvasWidth, left + rendered.info.width);
  const y1 = Math.min(canvasHeight, top + rendered.info.height);
  if (x1 <= x0 || y1 <= y0) return null;

  const fitsWhole =
    x0 === left &&
    y0 === top &&
    x1 - x0 === rendered.info.width &&
    y1 - y0 === rendered.info.height;

  const input = fitsWhole
    ? rendered.data
    : await sharp(rendered.data)
        .extract({ left: x0 - left, top: y0 - top, width: x1 - x0, height: y1 - y0 })
        .png()
        .toBuffer();

  return { input, left: x0, top: y0 };
}

async function applyBlurRegions(
  workingPng: Buffer,
  blurItems: AnnotationItem[],
  width: number,
  height: number,
): Promise<Buffer> {
  if (blurItems.length === 0) return workingPng;
  let current = workingPng;

  for (const item of blurItems) {
    const left = Math.max(0, Math.floor(item.x));
    const top = Math.max(0, Math.floor(item.y));
    const right = Math.min(width, Math.ceil(item.x + item.width));
    const bottom = Math.min(height, Math.ceil(item.y + item.height));
    const regionW = right - left;
    const regionH = bottom - top;
    if (regionW <= 0 || regionH <= 0) continue;

    const sigma = Math.max(0.3, Math.min(100, item.blurSigma));
    const blurredPatch = await sharp(current)
      .extract({ left, top, width: regionW, height: regionH })
      .blur(sigma)
      .png()
      .toBuffer();

    current = await sharp(current)
      .composite([{ input: blurredPatch, left, top }])
      .png()
      .toBuffer();
  }

  return current;
}

export async function resolveAnnotateOutputFormat(
  inputBuffer: Buffer,
  settings: AnnotateSettings,
  filename: string,
): Promise<{ outputFormat: OutputFormat; outFilename: string }> {
  if (settings.format === "auto") {
    const outputFormat = await resolveOutputFormat(inputBuffer, filename, settings.quality);
    return { outputFormat, outFilename: filename };
  }
  const sharpFmt = (settings.format === "jpg" ? "jpeg" : settings.format) as SharpFormat;
  const outputFormat = outputFormatFor(sharpFmt, sharpFmt === "png" ? undefined : settings.quality);
  const stem = filename.replace(/\.[^.]+$/, "") || "annotated";
  return { outputFormat, outFilename: `${stem}.${outputFormat.extension}` };
}

export async function annotateImage(
  inputBuffer: Buffer,
  overlayBuffer: Buffer | undefined,
  settings: AnnotateSettings,
  filename: string,
): Promise<{ buffer: Buffer; filename: string; contentType: string }> {
  const { outputFormat, outFilename } = await resolveAnnotateOutputFormat(
    inputBuffer,
    settings,
    filename,
  );

  // Cache frame-size-invariant overlays (uploaded PNG overlay + declarative vectors)
  // so animated inputs reuse them across frames without re-rendering SVG or resizing (#1083).
  let cachedSizeKey = "";
  let cachedStaticOverlays: OverlayOptions[] = [];

  let overlayMeta: Metadata | null = null;
  if (overlayBuffer) {
    try {
      overlayMeta = await sharp(overlayBuffer).metadata();
    } catch {
      throw new InputValidationError("Invalid annotation overlay image");
    }
  }
  const blurItems = settings.annotations.filter((item) => item.type === "blur");
  const vectorItems = settings.annotations.filter((item) => item.type !== "blur");

  const buildStaticOverlays = async (width: number, height: number): Promise<OverlayOptions[]> => {
    const overlays: OverlayOptions[] = [];

    if (overlayBuffer) {
      const normalizedOverlay =
        overlayMeta?.width === width && overlayMeta?.height === height
          ? overlayBuffer
          : await sharp(overlayBuffer).resize(width, height, { fit: "fill" }).png().toBuffer();
      overlays.push({ input: normalizedOverlay, left: 0, top: 0, blend: "over" });
    }

    if (vectorItems.length > 0) {
      const svgParts = vectorItems
        .map((item) => buildShapeSvg(item))
        .filter((part) => part.length > 0);
      if (svgParts.length > 0) {
        const svg =
          `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" ` +
          `viewBox="0 0 ${width} ${height}">${svgParts.join("")}</svg>`;
        const svgRaster = await sharp(Buffer.from(svg)).png().toBuffer();
        overlays.push({ input: svgRaster, left: 0, top: 0, blend: "over" });
      }

      for (const item of vectorItems) {
        if (item.type !== "text") continue;
        const textLayer = await renderTextAnnotation(item, width, height);
        if (textLayer) overlays.push(textLayer);
      }
    }

    return overlays;
  };

  const core = async (source: Buffer, frameFormat = outputFormat): Promise<Buffer> => {
    const meta = await sharp(source).metadata();
    const width = meta.width ?? 1;
    const height = meta.height ?? 1;
    const key = `${width}x${height}`;

    if (cachedSizeKey !== key) {
      cachedStaticOverlays = await buildStaticOverlays(width, height);
      cachedSizeKey = key;
    }

    let base: Buffer = source;
    if (blurItems.length > 0) {
      // Convert frame to PNG first so extract+blur+composite avoids JPEG generation loss
      // and GIF palette reuse (#1190).
      const pngBase = await sharp(source).png().toBuffer();
      base = await applyBlurRegions(pngBase, blurItems, width, height);
    }

    const pipeline =
      cachedStaticOverlays.length > 0 ? sharp(base).composite(cachedStaticOverlays) : sharp(base);

    return await pipeline.toFormat(frameFormat.format, frameFormat.encoderOptions).toBuffer();
  };

  let buffer: Buffer;
  try {
    buffer = (await runPerFrame(inputBuffer, outputFormat, core)) ?? (await core(inputBuffer));
  } catch (err) {
    throw await asInputErrorIfUndecodable(inputBuffer, err);
  }

  return {
    buffer,
    filename: outFilename,
    contentType: outputFormat.contentType,
  };
}
