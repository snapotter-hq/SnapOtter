import { isToolInputError, ToolInputError } from "@snapotter/shared";
import sharp, { type Metadata, type Sharp } from "sharp";
import { apngFrameCount, decodeApngFrames, encodeApng, readApng } from "./apng.js";
import { asDecoderOutOfMemory, DecoderOutOfMemoryError } from "./format-decoders.js";
import { assertGifWorkload, MAX_GIF_FRAMES } from "./gif-limits.js";
import { logger } from "./logger.js";
import { type EncoderOptions, type OutputFormat, outputFormatFor } from "./output-format.js";

/**
 * Animation-aware plumbing for the Sharp-backed image tools (issue #1083).
 *
 * `sharp(buffer)` decodes frame 1 and drops the rest, so every tool that built
 * its pipeline that way turned an animated GIF into a still and reported the
 * smaller byte count as a successful edit.
 *
 * Passing `{ animated: true }` keeps the frames, but it lays them out as one
 * tall strip, and Sharp's operations divide into three groups that have to be
 * handled differently:
 *
 *   - Page-aware (`resize`, `extract`, `extend`): these read and write the
 *     per-frame height on their own, so the strip needs no special care.
 *   - Whole-strip (`composite`): one overlay lands on frame 1 only, and
 *     `flip` mirrors the strip, which reverses the frame order.
 *   - Unsupported (`rotate`): Sharp refuses multi-page input outright, and any
 *     operation that rebuilds from a raw buffer loses the page count because
 *     Sharp ignores `pages`/`pageHeight` on raw input. Those go frame by frame
 *     through `mapFrames`.
 *
 * APNG (#1181) never uses the strip at all. Sharp decodes one frame and does
 * not stack them even with `animated: true`, and it has no APNG writer, so
 * `mapFrames` splits and rebuilds those through `apng.ts`.
 */

/**
 * Frame geometry and timing for a decoded animation.
 *
 * Distinct from `AnimationInfo` in `animation-detect.ts`, which answers a
 * narrower question (how many frames, APNG included) for the ingress checks.
 * This one carries what a rebuild needs.
 */
export interface FrameInfo {
  /** True only for genuinely multi-frame input; stills keep the old path. */
  animated: boolean;
  pages: number;
  /** Height of a single frame, not of the stacked strip. */
  pageHeight: number;
  width: number;
  /** Per-frame delays in milliseconds, preserved across a rebuild. */
  delay?: number[];
  loop?: number;
  /**
   * The container the frames came from, and the only one they can go back into.
   * APNG is set apart because Sharp cannot stack its frames, so it rebuilds
   * one PNG at a time; the rest use the stacked strip.
   */
  container?: FrameContainer;
}

/** Containers that can hold more than one frame or page on the way out. */
export type FrameContainer = "gif" | "webp" | "tiff" | "apng";

const STILL: FrameInfo = { animated: false, pages: 1, pageHeight: 0, width: 0 };

/**
 * Whether these frames have to be rebuilt one at a time.
 *
 * Sharp decodes an APNG as its first frame only: `metadata().pages` is
 * undefined, so `{ animated: true }` cannot stack it and a page-aware
 * operation would silently keep frame 1. Everything else still goes through
 * the stacked strip (#1181).
 */
export function needsPerFrame(info: FrameInfo): boolean {
  return info.animated && info.container === "apng";
}

/**
 * Read frame information without paying for an animated decode.
 *
 * A plain Sharp handle already reports `pages` for GIF and animated WebP, and
 * its `height` there is the per-frame height, so this costs one header read.
 * APNG is the exception: Sharp sees frame 1 and nothing else, so the frame
 * table is read from the `acTL`/`fcTL` chunks instead (#1181).
 * Multi-frame input is pushed through the same `assertGifWorkload` cap the GIF
 * tools use, rather than introducing a second limit.
 */
export async function readAnimation(buffer: Buffer): Promise<FrameInfo> {
  let meta: Metadata;
  try {
    meta = await sharp(buffer).metadata();
  } catch (err) {
    const oom = asDecoderOutOfMemory(err);
    if (oom instanceof DecoderOutOfMemoryError) throw oom;
    // Treating an unreadable header as a still is what the caller wants for
    // genuinely broken input, since it reopens the buffer and fails with its
    // own message a line later. A transient failure lands here too though, and
    // that silently reinstates the frame dropping this module exists to stop,
    // so it gets a log line rather than nothing.
    logger.warn(
      { err },
      "could not read image header for animation detection; treating as a still",
    );
    return STILL;
  }

  if (meta.format === "png") {
    const apng = readApng(buffer);
    if (!apng) return STILL;
    const workload = assertGifWorkload(
      { width: apng.width, height: apng.height, pages: apng.frames.length },
      "APNG input",
    );
    return {
      animated: true,
      pages: apng.frames.length,
      pageHeight: workload.height,
      width: workload.width,
      delay: apng.frames.map((frame) => frame.delayMs),
      loop: apng.loop,
      container: "apng",
    };
  }

  if (meta.format !== "gif" && meta.format !== "webp") return STILL;
  const pages = meta.pages ?? 1;
  if (pages <= 1) return STILL;

  const workload = assertGifWorkload(
    { width: meta.width, height: meta.height, pages },
    meta.format === "webp" ? "Animated WebP input" : "GIF input",
  );

  return {
    animated: true,
    pages,
    pageHeight: workload.height,
    width: workload.width,
    delay: meta.delay,
    loop: meta.loop,
    container: meta.format,
  };
}

/**
 * Frame information, but only when `outputFormat` can carry an animation.
 *
 * This gate is not optional. Encoding a multi-frame strip to JPEG, PNG or AVIF
 * does not drop the extra frames, it writes them as one image `pages` times
 * taller than the original, so a 100x100 GIF converted to JPEG comes out as a
 * 100x300 contact sheet. Reporting the input as a still keeps those conversions
 * on the single-frame path, which is the correct result for them anyway.
 * PNG is the narrow exception: an APNG going back out as PNG keeps its frames
 * through this module's own encoder (#1181).
 * (convert is the one exception for AVIF: it sends an animation to ffmpeg
 * through animated-avif.ts instead.)
 */
export async function readAnimationFor(buffer: Buffer, outputFormat: string): Promise<FrameInfo> {
  const container = animatedContainerFor(outputFormat);
  if (!container) return STILL;
  if (container === "tiff") return await readTiffPagesFor(buffer, outputFormat);
  // PNG output keeps frames only when the input was already an APNG. The chunk
  // is checked before reading the animation so a GIF headed for PNG is not
  // refused over a frame cap its output is about to discard.
  if (container === "apng" && (apngFrameCount(buffer) ?? 1) <= 1) return STILL;
  return await readAnimation(buffer);
}

/**
 * Page stack for a multi-page TIFF that is going back out as TIFF (#4419).
 *
 * A TIFF converted to a still format keeps page 1, like an animated GIF does.
 * TIFF out is different: dropping every page after the first there is silent
 * data loss, so readAnimationFor and runPerFrame answer through here whenever
 * the output is TIFF (#4850). Pages carry no delay or loop, so the stack goes
 * through the same strip handling an animation does.
 *
 * libvips only stacks pages that share one size, so a TIFF with mixed page
 * sizes is refused with the page count rather than cut down to page 1.
 */
export async function readTiffPagesFor(buffer: Buffer, outputFormat: string): Promise<FrameInfo> {
  if (outputFormat !== "tiff") return STILL;
  let meta: Metadata;
  try {
    meta = await sharp(buffer).metadata();
  } catch (err) {
    const oom = asDecoderOutOfMemory(err);
    if (oom instanceof DecoderOutOfMemoryError) throw oom;
    // The caller decodes the same buffer next and reports its own error.
    return STILL;
  }
  const pages = meta.pages ?? 1;
  if (meta.format !== "tiff" || pages <= 1) return STILL;

  if (pages > MAX_GIF_FRAMES) {
    throw new ToolInputError(
      `This TIFF has ${pages} pages, and at most ${MAX_GIF_FRAMES} can be edited at once. Split it into smaller files and try again.`,
      { code: "TOO_MANY_FRAMES" },
    );
  }

  let stack: Metadata;
  try {
    stack = await sharp(buffer, { pages: -1 }).metadata();
  } catch (err) {
    const oom = asDecoderOutOfMemory(err);
    if (oom instanceof DecoderOutOfMemoryError) throw oom;
    if (err instanceof Error && /differs from page/.test(err.message)) {
      throw tiffPageSizesError(pages);
    }
    return STILL;
  }

  const workload = assertGifWorkload(
    { width: stack.width, height: stack.pageHeight ?? meta.height, pages },
    "Multi-page TIFF input",
  );
  return { animated: true, pages, pageHeight: workload.height, width: workload.width };
}

/** A TIFF whose pages can't be kept together because they differ in size. */
export function tiffPageSizesError(pages: number): ToolInputError {
  return new ToolInputError(
    `This TIFF has ${pages} pages of different sizes. Only a TIFF whose pages all share one size can be edited with every page kept.`,
    { code: "IMAGE_UNDECODABLE" },
  );
}

/**
 * Whether the input holds more than one frame, regardless of where it is going.
 *
 * For the few tools that pick their output container from the input's alpha
 * needs rather than its format: they have to know there are frames to protect
 * before they can choose a container that holds them.
 */
export async function isAnimated(buffer: Buffer): Promise<boolean> {
  return (await readAnimation(buffer)).animated;
}

/**
 * Whether the input is a multi-page TIFF that is going back out as TIFF.
 *
 * For the same tools as isAnimated: TIFF carries an alpha channel, so a page
 * stack can keep its container when a setting needs alpha, where switching to
 * PNG would keep page 1 alone (#4877).
 */
export async function isMultiPageTiff(buffer: Buffer, outputFormat: string): Promise<boolean> {
  return (await readTiffPagesFor(buffer, outputFormat)).animated;
}

/**
 * Refuse a multi-frame input headed for a container that would keep its frames.
 *
 * For the AI tools, which run a model once per call (#5104). Running it once
 * per page would multiply GPU or CPU time by the page count, and an animated
 * GIF can have hundreds of frames, so they refuse the input rather than return
 * frame 1 with a 200. The rule matches readAnimationFor: a GIF or WebP going
 * out as GIF or WebP, an APNG going out as PNG, or a TIFF going out as TIFF.
 * Anything bound for a still format keeps frame 1, as convert does.
 */
export async function assertSingleFrameFor(buffer: Buffer, outputFormat: string): Promise<void> {
  const container = animatedContainerFor(outputFormat);
  if (!container) return;
  let meta: Metadata;
  try {
    meta = await sharp(buffer).metadata();
  } catch (err) {
    const oom = asDecoderOutOfMemory(err);
    if (oom instanceof DecoderOutOfMemoryError) throw oom;
    // The tool decodes the same buffer next and reports its own error.
    return;
  }
  // Sharp reports 1 for an APNG, so the frame table has to answer for PNG.
  const apngFrames = meta.format === "png" ? apngFrameCount(buffer) : null;
  const pages = apngFrames ?? meta.pages ?? 1;
  if (pages <= 1) return;
  const isTiff = meta.format === "tiff";
  const isApng = apngFrames !== null && apngFrames > 1;
  const keepsFrames =
    container === "tiff"
      ? isTiff
      : container === "apng"
        ? isApng
        : meta.format === "gif" || meta.format === "webp";
  if (!keepsFrames) return;
  throw new ToolInputError(
    `This file has ${pages} ${isTiff ? "pages" : "frames"}, and this tool edits one image at a time. Split it into separate images and try again.`,
    { code: "MULTI_FRAME_UNSUPPORTED" },
  );
}

/** Open a pipeline that keeps every frame; stills get the plain handle. */
export function openAnimated(buffer: Buffer, info: FrameInfo): Sharp {
  // Sharp cannot stack APNG frames at all, so opening one here would hand back
  // frame 1 with the other frames silently gone. Every caller has to route
  // `needsPerFrame` through runPerFrame instead (#1181).
  if (needsPerFrame(info)) {
    throw new ToolInputError(
      "This animated PNG has to be edited one frame at a time, and this tool cannot do that yet. Convert it to an animated GIF or WebP first.",
      { code: "MULTI_FRAME_UNSUPPORTED" },
    );
  }
  return info.animated ? sharp(buffer, { animated: true }) : sharp(buffer);
}

/** Containers that can hold more than one frame or page on the way out. */
type AnimatedContainer = FrameContainer;

function animatedContainerFor(format: string): AnimatedContainer | undefined {
  if (format === "gif") return "gif";
  if (format === "webp") return "webp";
  if (format === "tiff") return "tiff";
  if (format === "png") return "apng";
  return undefined;
}

/**
 * Refuse an animation whose transformed frames would outgrow the GIF workload
 * cap. readAnimation capped the input, but a tool that grows each frame
 * (padding, borders) multiplies past it, and mapFrames keeps every frame for
 * the join. Frames share one canvas and one set of settings, so the first
 * result shows the output size before the rest is done (#1183).
 */
function assertOutputWorkload(width: number, height: number, pages: number): void {
  try {
    assertGifWorkload({ width, height, pages }, "Animated output");
  } catch (err) {
    if (!isToolInputError(err)) throw err;
    throw new ToolInputError(
      `This edit would make the animation too large (${pages} frames at ${width}x${height}). Use a smaller setting, fewer frames, or a still format such as PNG.`,
      { code: "RESULT_TOO_LARGE" },
    );
  }
}

/**
 * Run a still-image transform over each frame and rebuild the animation.
 *
 * For tools whose pipeline cannot survive the strip at all: `rotate` throws on
 * multi-page input, and anything that reconstructs from `.raw()` comes back as
 * a single tall frame because Sharp ignores page hints on raw input.
 *
 * Frames travel as PNG in both directions so nothing is lost on the way in or
 * out; every caller resolves its output format from the original buffer before
 * splitting, so no tool needs the frame to arrive in a particular container.
 * The join is the encode the user downloads, so it takes the route's encoder
 * options; without them WebP fell back to Sharp's quality 80 (#5103).
 */
async function mapFrames(
  buffer: Buffer,
  info: FrameInfo,
  container: AnimatedContainer,
  encoderOptions: EncoderOptions,
  transform: (frame: Buffer, index: number) => Promise<Buffer>,
): Promise<Buffer> {
  // Sharp hands back frame 1 for every page of an APNG, so those frames come
  // from the chunk-level decoder instead (#1181). It keys off the input, not
  // the output container: an APNG can be rebuilt into GIF or WebP as well.
  const sourceFrames = info.container === "apng" ? await decodeApngFrames(buffer) : undefined;
  const rebuilt: Buffer[] = [];
  for (let page = 0; page < info.pages; page++) {
    // PNG both ways. Handing the tool a frame re-encoded as WebP would cost a
    // lossy generation before the tool has done anything (Sharp's default is
    // quality 80), and a GIF frame would cost a palette pass; joining encoded
    // GIF frames also loses the page count outright.
    const frame = sourceFrames
      ? sourceFrames[page]
      : await sharp(buffer, { page, pages: 1 }).png().toBuffer();
    if (!frame) throw new Error(`animation rebuild is missing frame ${page}`);
    const transformed = await transform(frame, page);
    if (container === "apng") {
      // encodeApng normalises and encodes every frame itself with
      // encoderOptions; re-encoding to default PNG here would decode every
      // frame twice and discard options like level-9 compression (#5932).
      if (page === 0) {
        const outMeta = await sharp(transformed).metadata();
        if (outMeta.width !== undefined && outMeta.height !== undefined) {
          assertOutputWorkload(outMeta.width, outMeta.height, info.pages);
        }
      }
      rebuilt.push(transformed);
    } else {
      const { data: out, info: outInfo } = await sharp(transformed)
        .png()
        .toBuffer({ resolveWithObject: true });
      if (page === 0) assertOutputWorkload(outInfo.width, outInfo.height, info.pages);
      rebuilt.push(out);
    }
  }

  if (container === "apng") {
    return await encodeApng(rebuilt, info.delay, info.loop ?? 0, encoderOptions);
  }

  const joined = sharp(rebuilt, { join: { across: 1, animated: true } });
  // LZW to match outputFormatFor's TIFF encoder; Sharp's own default is JPEG,
  // which would cost every page a lossy generation.
  if (container === "tiff") return await joined.tiff({ compression: "lzw" }).toBuffer();
  return container === "gif"
    ? await joined.gif({ ...encoderOptions, delay: info.delay, loop: info.loop }).toBuffer()
    : await joined.webp({ ...encoderOptions, delay: info.delay, loop: info.loop }).toBuffer();
}

/**
 * Apply a still-image tool to every frame, or decline and let the caller run
 * its normal single-pass path.
 *
 * Returns `undefined` when there is nothing to do: a single-frame input, or an
 * output format that cannot hold an animation. Converting an animated GIF to
 * JPEG really does produce a still, so that case is not a failure.
 *
 * `still` is the tool's own logic, receiving one frame at a time.
 * `outputFormat` is the whole resolved format rather than its name so the
 * route's encoder options reach the final join (#5103).
 *
 * `still` also gets the format to encode its frame with, which is always PNG.
 * The join is the encode the user downloads, so a frame the tool had already
 * encoded to its lossy output format paid a second generation that a still
 * never pays (#5125). Tools share one function between both paths by taking
 * that format as a parameter that defaults to their own output format.
 */
export async function runPerFrame(
  inputBuffer: Buffer,
  outputFormat: Pick<OutputFormat, "format" | "encoderOptions">,
  still: (frame: Buffer, frameFormat: OutputFormat) => Promise<Buffer>,
): Promise<Buffer | undefined> {
  // Container first: reading the animation applies the frame cap, and an input
  // headed for a still format should not be rejected over a frame count that is
  // about to be discarded anyway. readAnimationFor gates in the same order.
  const container = animatedContainerFor(outputFormat.format);
  if (!container) return undefined;
  // PNG output keeps frames only for an APNG input, matching readAnimationFor.
  // Checking the chunk first keeps a GIF bound for PNG out of the frame cap.
  if (container === "apng" && (apngFrameCount(inputBuffer) ?? 1) <= 1) return undefined;

  const info =
    container === "tiff"
      ? await readTiffPagesFor(inputBuffer, outputFormat.format)
      : await readAnimation(inputBuffer);
  if (!info.animated) return undefined;

  const frameFormat = outputFormatFor("png");
  return await mapFrames(inputBuffer, info, container, outputFormat.encoderOptions, (frame) =>
    still(frame, frameFormat),
  );
}
