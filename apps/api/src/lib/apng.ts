import sharp, { type PngOptions } from "sharp";

/**
 * Read, decode and write APNG (#1181).
 *
 * Sharp/libvips is blind to APNG: `metadata().pages` is undefined for one, so a
 * multi-frame APNG is indistinguishable from a still PNG and every tool that
 * went through sharp flattened it to frame 1. Sharp also has no APNG writer, so
 * the frames have to be decoded and rebuilt here rather than through the stacked
 * strip the GIF and WebP path uses.
 *
 * The chunk walk is the same one `apngFrameCount` needs, so detection stays
 * cheap: nothing below decodes pixels until `decodeApngFrames` is asked to.
 */

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** APNG_BLEND_OP_SOURCE / APNG_BLEND_OP_OVER. */
const BLEND_SOURCE = 0;
const BLEND_OVER = 1;
/** APNG_DISPOSE_OP_NONE / APNG_DISPOSE_OP_BACKGROUND / APNG_DISPOSE_OP_PREVIOUS. */
const DISPOSE_NONE = 0;
const DISPOSE_BACKGROUND = 1;
const DISPOSE_PREVIOUS = 2;

/** The spec reads a zero delay denominator as 100. */
const DEFAULT_DELAY_DENOMINATOR = 100;

export interface ApngChunk {
  type: string;
  /** Offset of the 4-byte length field. */
  start: number;
  /** Length field value; the data is `[dataStart, dataStart + length)`. */
  length: number;
  dataStart: number;
}

function* pngChunks(buffer: Buffer): Generator<ApngChunk> {
  let off = PNG_SIGNATURE.length;
  while (off + 8 <= buffer.length) {
    const length = buffer.readUInt32BE(off);
    // A length that runs past the buffer means a truncated file; stop rather
    // than read garbage, and let the pixel decode report the truncation.
    if (off + 12 + length > buffer.length) return;
    const type = buffer.toString("ascii", off + 4, off + 8);
    yield { type, start: off, length, dataStart: off + 8 };
    off += 12 + length;
    if (type === "IEND") return;
  }
}

function isPng(buffer: Buffer): boolean {
  return buffer.length >= PNG_SIGNATURE.length && buffer.subarray(0, 8).equals(PNG_SIGNATURE);
}

/**
 * Count frames in a PNG buffer by reading the APNG `acTL` (animation control)
 * chunk.
 *
 * Returns:
 *  - `null` if the buffer is not a PNG at all,
 *  - `1` for a still PNG (no `acTL` before the first `IDAT`),
 *  - the `num_frames` value from `acTL` for an APNG.
 */
export function apngFrameCount(input: Buffer | Uint8Array): number | null {
  const b = Buffer.isBuffer(input) ? input : Buffer.from(input);
  if (!isPng(b)) return null;
  for (const chunk of pngChunks(b)) {
    if (chunk.type === "acTL") return b.readUInt32BE(chunk.dataStart);
    if (chunk.type === "IDAT") return 1; // pixel data before any acTL => still PNG
  }
  return 1;
}

export interface ApngFrameRect {
  width: number;
  height: number;
  x: number;
  y: number;
}

export interface ApngFrame extends ApngFrameRect {
  /** Milliseconds, converted from the `fcTL` delay fraction. */
  delayMs: number;
  dispose: number;
  blend: number;
  /** The frame's zlib pixel stream, concatenated across its IDAT/fdAT chunks. */
  data: Buffer;
}

export interface ApngInfo {
  width: number;
  height: number;
  bitDepth: number;
  colourType: number;
  interlace: number;
  frames: ApngFrame[];
  /** Animated plays; 0 means forever, matching the `loop` the tools read. */
  loop: number;
  /**
   * Chunks that must precede IDAT in a single-frame PNG rebuilt from one frame:
   * palette, transparency and colour-space chunks the IHDR refers to.
   */
  preDataChunks: Buffer[];
}

/**
 * Parse an APNG's frame table, or return null when the buffer is not an
 * animation.
 *
 * Pixel data stays encoded (each frame keeps its own zlib stream); this walks
 * the chunk list only, which is what detection and timing need.
 */
export function readApng(buffer: Buffer): ApngInfo | null {
  if (!isPng(buffer)) return null;

  let width = 0;
  let height = 0;
  let bitDepth = 8;
  let colourType = 6;
  let interlace = 0;
  let loop = 0;
  let sawActl = false;
  let animationStarted = false;
  let current: ApngFrame | null = null;
  const frames: ApngFrame[] = [];
  const preDataChunks: Buffer[] = [];
  const pendingData: Buffer[][] = [];

  for (const chunk of pngChunks(buffer)) {
    const data = buffer.subarray(chunk.dataStart, chunk.dataStart + chunk.length);
    switch (chunk.type) {
      case "IHDR": {
        if (data.length < 13) return null;
        width = data.readUInt32BE(0);
        height = data.readUInt32BE(4);
        bitDepth = data[8];
        colourType = data[9];
        interlace = data[12];
        break;
      }
      case "acTL": {
        if (data.length < 8) return null;
        sawActl = true;
        loop = data.readUInt32BE(4);
        break;
      }
      case "fcTL": {
        if (data.length < 26) return null;
        const delayNum = data.readUInt16BE(20);
        const delayDen = data.readUInt16BE(22) || DEFAULT_DELAY_DENOMINATOR;
        animationStarted = true;
        current = {
          width: data.readUInt32BE(4),
          height: data.readUInt32BE(8),
          x: data.readUInt32BE(12),
          y: data.readUInt32BE(16),
          delayMs: Math.round((delayNum * 1000) / delayDen),
          dispose: data[24],
          blend: data[25],
          data: Buffer.alloc(0),
        };
        frames.push(current);
        pendingData.push([]);
        break;
      }
      case "IDAT": {
        // Before the first fcTL the IDAT is the fallback image, not a frame.
        if (animationStarted && current) pendingData.at(-1)?.push(data);
        break;
      }
      case "fdAT": {
        // The first four bytes are the chunk's sequence number.
        if (current && data.length >= 4) pendingData.at(-1)?.push(data.subarray(4));
        break;
      }
      default: {
        // Everything before the pixels is copied into each rebuilt frame so a
        // palette or transparency chunk still describes the same colours.
        if (!animationStarted && chunk.type !== "IEND") {
          preDataChunks.push(buffer.subarray(chunk.start, chunk.dataStart + chunk.length + 4));
        }
        break;
      }
    }
  }

  if (!sawActl || frames.length <= 1) return null;
  frames.forEach((frame, index) => {
    frame.data = Buffer.concat(pendingData[index] ?? []);
  });
  // A frame with no pixel stream means the chunk list was truncated; treating
  // it as a still keeps the old behaviour instead of writing blank frames.
  if (frames.some((frame) => frame.data.length === 0)) return null;
  return { width, height, bitDepth, colourType, interlace, frames, loop, preDataChunks };
}

/** One frame as a standalone PNG, still in its own colour type and depth. */
function framePng(info: ApngInfo, frame: ApngFrame): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(frame.width, 0);
  ihdr.writeUInt32BE(frame.height, 4);
  ihdr[8] = info.bitDepth;
  ihdr[9] = info.colourType;
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = info.interlace;
  return Buffer.concat([
    PNG_SIGNATURE,
    encodeChunk("IHDR", ihdr),
    ...info.preDataChunks,
    encodeChunk("IDAT", frame.data),
    encodeChunk("IEND", Buffer.alloc(0)),
  ]);
}

function clearRect(canvas: Buffer, canvasWidth: number, rect: ApngFrameRect): void {
  for (let row = rect.y; row < rect.y + rect.height; row++) {
    const start = (row * canvasWidth + rect.x) * 4;
    canvas.fill(0, start, start + rect.width * 4);
  }
}

function copyRect(canvas: Buffer, canvasWidth: number, rect: ApngFrameRect): Buffer {
  const copy = Buffer.alloc(rect.width * rect.height * 4);
  for (let row = 0; row < rect.height; row++) {
    const src = ((rect.y + row) * canvasWidth + rect.x) * 4;
    canvas.copy(copy, row * rect.width * 4, src, src + rect.width * 4);
  }
  return copy;
}

function restoreRect(
  canvas: Buffer,
  canvasWidth: number,
  rect: ApngFrameRect,
  saved: Buffer,
): void {
  for (let row = 0; row < rect.height; row++) {
    const dst = ((rect.y + row) * canvasWidth + rect.x) * 4;
    saved.copy(canvas, dst, row * rect.width * 4, (row + 1) * rect.width * 4);
  }
}

/** Composite one decoded RGBA frame onto the canvas with its blend op. */
function blitFrame(canvas: Buffer, canvasWidth: number, pixels: Buffer, frame: ApngFrame): void {
  for (let row = 0; row < frame.height; row++) {
    for (let col = 0; col < frame.width; col++) {
      const src = (row * frame.width + col) * 4;
      const dst = ((frame.y + row) * canvasWidth + frame.x + col) * 4;
      if (frame.blend === BLEND_SOURCE) {
        pixels.copy(canvas, dst, src, src + 4);
        continue;
      }
      if (frame.blend !== BLEND_OVER) continue;
      const srcAlpha = pixels[src + 3] / 255;
      if (srcAlpha === 0) continue;
      if (srcAlpha === 1) {
        pixels.copy(canvas, dst, src, src + 4);
        continue;
      }
      const dstAlpha = canvas[dst + 3] / 255;
      const outAlpha = srcAlpha + dstAlpha * (1 - srcAlpha);
      for (let channel = 0; channel < 3; channel++) {
        canvas[dst + channel] = Math.round(
          (pixels[src + channel] * srcAlpha + canvas[dst + channel] * dstAlpha * (1 - srcAlpha)) /
            outAlpha,
        );
      }
      canvas[dst + 3] = Math.round(outAlpha * 255);
    }
  }
}

/**
 * Expand an APNG into one full-canvas PNG per frame.
 *
 * APNG frames after the first are usually sub-rectangles layered onto the
 * previous canvas, so they have to be composited in order, honouring each
 * frame's blend and dispose op. Throws `IMAGE_UNDECODABLE` (via sharp) when a
 * frame's stream is corrupt; the caller's usual undecodable handling applies.
 */
export async function decodeApngFrames(
  buffer: Buffer,
  info: ApngInfo | null = readApng(buffer),
): Promise<Buffer[]> {
  if (!info) return [];
  const canvas = Buffer.alloc(info.width * info.height * 4);
  const frames: Buffer[] = [];
  let disposeRect: ApngFrameRect | null = null;
  let disposeMode = DISPOSE_NONE;
  let savedRect: Buffer | null = null;

  for (const frame of info.frames) {
    if (disposeRect) {
      if (disposeMode === DISPOSE_BACKGROUND) clearRect(canvas, info.width, disposeRect);
      if (disposeMode === DISPOSE_PREVIOUS && savedRect) {
        restoreRect(canvas, info.width, disposeRect, savedRect);
      }
      disposeRect = null;
      savedRect = null;
    }

    if (frame.x + frame.width > info.width || frame.y + frame.height > info.height) {
      throw new Error(
        `APNG frame ${frames.length} sits outside its ${info.width}x${info.height} canvas`,
      );
    }

    if (frame.dispose === DISPOSE_PREVIOUS) savedRect = copyRect(canvas, info.width, frame);

    const { data, info: raw } = await sharp(framePng(info, frame))
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    blitFrame(canvas, info.width, data.subarray(0, raw.width * raw.height * 4), frame);

    frames.push(
      await sharp(canvas, {
        raw: { width: info.width, height: info.height, channels: 4 },
      })
        .png()
        .toBuffer(),
    );

    disposeMode = frame.dispose;
    if (frame.dispose === DISPOSE_NONE) {
      disposeRect = null;
    } else {
      disposeRect = { x: frame.x, y: frame.y, width: frame.width, height: frame.height };
      if (frame.dispose !== DISPOSE_PREVIOUS) savedRect = null;
    }
  }
  return frames;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function encodeChunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])));
  return Buffer.concat([head, data, crc]);
}

interface EncodedFrame {
  ihdr: Buffer;
  idat: Buffer;
}

function splitEncodedPng(png: Buffer): EncodedFrame {
  let ihdr: Buffer | null = null;
  const idat: Buffer[] = [];
  for (const chunk of pngChunks(png)) {
    const data = png.subarray(chunk.dataStart, chunk.dataStart + chunk.length);
    if (chunk.type === "IHDR") ihdr = Buffer.from(data);
    if (chunk.type === "IDAT") idat.push(data);
  }
  if (!ihdr || idat.length === 0) throw new Error("APNG encode: frame is not a readable PNG");
  return { ihdr, idat: Buffer.concat(idat) };
}

/** `fcTL` frame-control chunk. */
function frameControl(
  sequence: number,
  width: number,
  height: number,
  delayMs: number,
  dispose: number,
  blend: number,
): Buffer {
  const data = Buffer.alloc(26);
  data.writeUInt32BE(sequence, 0);
  data.writeUInt32BE(width, 4);
  data.writeUInt32BE(height, 8);
  data.writeUInt32BE(0, 12);
  data.writeUInt32BE(0, 16);
  // Millisecond delays travel as n/1000, clamped to the 16-bit field.
  data.writeUInt16BE(Math.min(delayMs, 0xffff), 20);
  data.writeUInt16BE(1000, 22);
  data[24] = dispose;
  data[25] = blend;
  return encodeChunk("fcTL", data);
}

/**
 * Lossless PNG encoder knobs safe for APNG frames (#5932).
 *
 * Deliberately excludes palette and quality options: Sharp reads `quality` on
 * PNG as palette quantisation, which alters IHDR colour type and produces a
 * distinct palette per frame that APNG cannot share.
 */
export interface ApngEncodeOptions {
  compressionLevel?: number;
  adaptiveFiltering?: boolean;
}

/**
 * Assemble full-canvas PNG frames into an APNG.
 *
 * Each frame is written as `APNG_BLEND_OP_SOURCE` over the whole canvas with no
 * dispose, so a player shows exactly the frame the tool produced; there is no
 * partial-rectangle optimisation to get wrong. Each frame is normalised to
 * 8-bit RGBA PNG once (honouring `options`) so every frame shares one IHDR, and
 * the resulting zlib streams are packed directly into IDAT/fdAT chunks. Delays
 * come from the source animation in milliseconds.
 */
export async function encodeApng(
  frames: Buffer[],
  delays?: number[],
  loop = 0,
  options?: ApngEncodeOptions,
): Promise<Buffer> {
  if (frames.length === 0) throw new Error("APNG encode: no frames");
  const pngOptions: PngOptions = {};
  if (options?.compressionLevel !== undefined) {
    pngOptions.compressionLevel = options.compressionLevel;
  }
  if (options?.adaptiveFiltering !== undefined) {
    pngOptions.adaptiveFiltering = options.adaptiveFiltering;
  }
  const encodeOptions = Object.keys(pngOptions).length > 0 ? pngOptions : undefined;
  const encoded = await Promise.all(
    frames.map((frame) => sharp(frame).ensureAlpha().png(encodeOptions).toBuffer()),
  );
  const parts = encoded.map(splitEncodedPng);
  const first = parts[0];
  if (!first) throw new Error("APNG encode: no frames");

  for (const part of parts) {
    if (!part.ihdr.equals(first.ihdr)) {
      throw new Error("APNG encode: frames must share one size, colour type and bit depth");
    }
  }

  const width = first.ihdr.readUInt32BE(0);
  const height = first.ihdr.readUInt32BE(4);
  const actl = Buffer.alloc(8);
  actl.writeUInt32BE(frames.length, 0);
  actl.writeUInt32BE(loop, 4);

  const out: Buffer[] = [
    PNG_SIGNATURE,
    encodeChunk("IHDR", first.ihdr),
    encodeChunk("acTL", actl),
    frameControl(0, width, height, delays?.[0] ?? 100, DISPOSE_NONE, BLEND_SOURCE),
    encodeChunk("IDAT", first.idat),
  ];

  let sequence = 1;
  for (let index = 1; index < parts.length; index++) {
    const part = parts[index];
    if (!part) continue;
    out.push(
      frameControl(sequence++, width, height, delays?.[index] ?? 100, DISPOSE_NONE, BLEND_SOURCE),
    );
    const fdAT = Buffer.alloc(4 + part.idat.length);
    fdAT.writeUInt32BE(sequence++, 0);
    part.idat.copy(fdAT, 4);
    out.push(encodeChunk("fdAT", fdAT));
  }
  out.push(encodeChunk("IEND", Buffer.alloc(0)));
  return Buffer.concat(out);
}

/**
 * Pick `keep` evenly spaced frames out of a decoded animation and fold the
 * dropped frames' delays into the frame that stands in for them.
 *
 * This is the size lever `compress` uses in target-size mode (#5894). PNG has
 * no lossy setting that survives the APNG writer, so trading frame rate keeps
 * every remaining pixel lossless while the animation's total duration stays the
 * same: a 4 x 100 ms animation sampled down to 2 frames comes back as 2 x 200 ms.
 */
export function sampleApngFrames(
  frames: Buffer[],
  delays: number[],
  keep: number,
): { frames: Buffer[]; delays: number[] } {
  if (keep < 1) throw new RangeError("APNG sampling needs at least one frame");
  if (keep >= frames.length) return { frames, delays };

  // Each kept frame stands in for one contiguous, equal share of the source
  // frames, so both the frame choice and the delays stay even. Picking the
  // first frame of an equal share also keeps the last frame covering the
  // remainder, which the evenly-spaced-index version did not.
  const sampledFrames: Buffer[] = [];
  const sampledDelays: number[] = [];
  for (let i = 0; i < keep; i++) {
    const start = Math.floor((i * frames.length) / keep);
    const end = i === keep - 1 ? frames.length : Math.floor(((i + 1) * frames.length) / keep);
    const frame = frames[start];
    if (!frame) throw new RangeError("APNG sampling index out of range");
    let delay = 0;
    for (let index = start; index < end; index++) delay += delays[index] ?? 100;
    sampledFrames.push(frame);
    sampledDelays.push(delay);
  }
  return { frames: sampledFrames, delays: sampledDelays };
}
