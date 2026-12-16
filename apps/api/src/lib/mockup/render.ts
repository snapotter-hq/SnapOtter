import { ToolInputError } from "@snapotter/shared";
import sharp, { type OverlayOptions } from "sharp";
import { generateBackground } from "../beautify/backgrounds.js";
import { loadDeviceFrame } from "../beautify/frames.js";
import { applyShadow } from "../beautify/shadow.js";
import { assertOutputRasterFits } from "../output-budget.js";
import {
  DegenerateQuadError,
  isConvexQuad,
  type Quad,
  quadArea,
  warpToQuad,
} from "./homography.js";
import { getMockupTemplate, pixelQuad } from "./templates.js";

export type MockupFit = "cover" | "contain" | "stretch";

export type MockupSource =
  | { kind: "builtin"; id: string }
  | { kind: "custom"; image: Buffer; corners: Quad };

export interface MockupBackground {
  type: "transparent" | "solid" | "linear-gradient" | "radial-gradient";
  color: string;
  stops: Array<{ color: string; position: number }>;
  angle: number;
}

export interface MockupShadow {
  blur: number;
  offsetX: number;
  offsetY: number;
  color: string;
  opacity: number;
}

export interface MockupRenderOptions {
  design: Buffer;
  source: MockupSource;
  fit: MockupFit;
  background: MockupBackground;
  padding: number;
  shadow: MockupShadow;
}

export interface MockupRender {
  /** PNG with transparency kept; the encoder decides whether to flatten it. */
  png: Buffer;
  width: number;
  height: number;
  /** Where the design's corners (TL, TR, BR, BL) landed in the output. */
  designCorners: Quad;
}

/** Which input a decode failure came from, so the route can probe the right file. */
export class MockupTemplateDecodeError extends Error {
  constructor(readonly cause: unknown) {
    super("Template image could not be decoded");
    this.name = "MockupTemplateDecodeError";
  }
}

/** Thrown for a quad or template the caller supplied that cannot carry a design. */
export class MockupQuadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MockupQuadError";
  }
}

const MIN_QUAD_AREA = 16;
const WORK_DIMENSION_CAP = 4096;

function shadowSpread(s: MockupShadow): { x: number; y: number } {
  if (s.opacity <= 0 || s.blur <= 0) return { x: 0, y: 0 };
  const spread = Math.ceil(s.blur * 2);
  return {
    x: Math.max(0, spread - s.offsetX) + Math.max(0, spread + s.offsetX),
    y: Math.max(0, spread - s.offsetY) + Math.max(0, spread + s.offsetY),
  };
}

/** Refuse a final canvas over the host's output ceiling before building it. */
export function assertMockupFits(
  width: number,
  height: number,
  padding: number,
  shadow: MockupShadow,
): void {
  const spread = shadowSpread(shadow);
  assertOutputRasterFits(
    "The mockup",
    width + spread.x + padding * 2,
    height + spread.y + padding * 2,
  );
}

function customQuad(corners: Quad, width: number, height: number): Quad {
  const px = corners.map((p) => ({ x: p.x * width, y: p.y * height })) as unknown as Quad;
  if (!isConvexQuad(px) || quadArea(px) < MIN_QUAD_AREA) {
    throw new MockupQuadError(
      "The four corners must form a convex shape, in order: top-left, top-right, bottom-right, bottom-left",
    );
  }
  return px;
}

interface Canvas {
  width: number;
  height: number;
  quad: Quad;
  under: Buffer | null;
  over: Buffer | null;
}

const frameCache = new Map<string, Buffer>();

/**
 * The shipped beautifier frames paint an opaque fill across the screen, which
 * would hide the warped design, so the screen rectangle is cut out first.
 */
async function frameWithScreenCut(frameId: string): Promise<Buffer> {
  const cached = frameCache.get(frameId);
  if (cached) return cached;
  const { png, meta } = loadDeviceFrame(frameId);
  const hole = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${meta.screenW}" height="${meta.screenH}"><rect width="100%" height="100%" fill="#000"/></svg>`,
  );
  const cut = await sharp(png)
    .composite([{ input: hole, left: meta.screenX, top: meta.screenY, blend: "dest-out" }])
    .png()
    .toBuffer();
  frameCache.set(frameId, cut);
  return cut;
}

async function resolveCanvas(
  source: MockupSource,
  padding: number,
  shadow: MockupShadow,
): Promise<Canvas> {
  if (source.kind === "custom") {
    try {
      // Refuse an oversized template from its header before decoding and re-encoding it.
      const header = await sharp(source.image).metadata();
      const swap = (header.orientation ?? 1) >= 5;
      const headerW = (swap ? header.height : header.width) ?? 0;
      const headerH = (swap ? header.width : header.height) ?? 0;
      assertMockupFits(headerW, headerH, padding, shadow);
      const { data, info } = await sharp(source.image)
        .rotate()
        .ensureAlpha()
        .png()
        .toBuffer({ resolveWithObject: true });
      return {
        width: info.width,
        height: info.height,
        quad: customQuad(source.corners, info.width, info.height),
        under: data,
        over: null,
      };
    } catch (err) {
      if (err instanceof MockupQuadError || err instanceof ToolInputError) throw err;
      throw new MockupTemplateDecodeError(err);
    }
  }

  const template = getMockupTemplate(source.id);
  if (!template) throw new MockupQuadError(`Unknown mockup template: ${source.id}`);
  const layer = (svg?: string) => (svg ? sharp(Buffer.from(svg)).png().toBuffer() : null);
  return {
    width: template.width,
    height: template.height,
    quad: pixelQuad(template),
    under: await layer(template.under),
    over: template.frameAsset
      ? await frameWithScreenCut(template.frameAsset)
      : await layer(template.over),
  };
}

const dist = (a: { x: number; y: number }, b: { x: number; y: number }) =>
  Math.hypot(a.x - b.x, a.y - b.y);

/** Size the design to the quad's average edge lengths so the warp samples near 1:1. */
async function prepareDesign(design: Buffer, quad: Quad, fit: MockupFit) {
  const width = Math.min(
    WORK_DIMENSION_CAP,
    Math.max(1, Math.round((dist(quad[0], quad[1]) + dist(quad[3], quad[2])) / 2)),
  );
  const height = Math.min(
    WORK_DIMENSION_CAP,
    Math.max(1, Math.round((dist(quad[0], quad[3]) + dist(quad[1], quad[2])) / 2)),
  );
  const { data, info } = await sharp(design)
    .rotate()
    .ensureAlpha()
    .resize(width, height, {
      fit: fit === "stretch" ? "fill" : fit,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    })
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

export async function renderMockup(opts: MockupRenderOptions): Promise<MockupRender> {
  const canvas = await resolveCanvas(opts.source, opts.padding, opts.shadow);
  assertMockupFits(canvas.width, canvas.height, opts.padding, opts.shadow);

  const design = await prepareDesign(opts.design, canvas.quad, opts.fit);
  let warped: ReturnType<typeof warpToQuad>;
  try {
    warped = warpToQuad(design, canvas.quad, canvas.width, canvas.height);
  } catch (err) {
    if (err instanceof DegenerateQuadError) throw new MockupQuadError(err.message);
    throw err;
  }

  const layers: OverlayOptions[] = [];
  if (canvas.under) layers.push({ input: canvas.under, left: 0, top: 0 });
  if (warped) {
    layers.push({
      input: Buffer.from(warped.data.buffer, warped.data.byteOffset, warped.data.byteLength),
      raw: { width: warped.width, height: warped.height, channels: 4 },
      left: warped.left,
      top: warped.top,
    });
  }
  if (canvas.over) layers.push({ input: canvas.over, left: 0, top: 0 });

  let buf: Buffer = await sharp({
    create: {
      width: canvas.width,
      height: canvas.height,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    },
  })
    .composite(layers)
    .png()
    .toBuffer();

  let offsetX = 0;
  let offsetY = 0;
  if (opts.shadow.opacity > 0 && opts.shadow.blur > 0) {
    const shadowed = await applyShadow(buf, opts.shadow);
    buf = shadowed.buffer;
    offsetX = shadowed.imgX;
    offsetY = shadowed.imgY;
  }

  const framed = await sharp(buf).metadata();
  const width = (framed.width ?? canvas.width) + opts.padding * 2;
  const height = (framed.height ?? canvas.height) + opts.padding * 2;
  const bg = opts.background;
  const png =
    opts.padding === 0 && bg.type === "transparent"
      ? buf
      : await sharp(
          await generateBackground(
            bg.type === "solid"
              ? { type: "solid", color: bg.color, width, height }
              : bg.type === "transparent"
                ? { type: "transparent", width, height }
                : { type: bg.type, stops: bg.stops, angle: bg.angle, width, height },
          ),
        )
          .composite([{ input: buf, left: opts.padding, top: opts.padding }])
          .png()
          .toBuffer();

  const shift = (p: { x: number; y: number }) => ({
    x: p.x + offsetX + opts.padding,
    y: p.y + offsetY + opts.padding,
  });
  const [tl, tr, br, bl] = canvas.quad.map(shift);
  return { png, width, height, designCorners: [tl, tr, br, bl] };
}
