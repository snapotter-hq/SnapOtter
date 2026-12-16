import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import {
  resolveContentAwareTarget,
  resolveContentAwareTimeoutMs,
  SafeError,
  ToolInputError,
} from "@snapotter/shared";
import sharp from "sharp";
import { readScratchOutput, writeScratchInput } from "./scratch-io.js";

const execFileAsync = promisify(execFile);

export interface SeamCarveOptions {
  width?: number;
  height?: number;
  protectFaces?: boolean;
  blurRadius?: number;
  sobelThreshold?: number;
  square?: boolean;
  /** Largest input/output width x height in pixels; 0 lifts the cap (#4365). */
  maxPixels?: number;
  /** Seconds added to the caire timeout per source megapixel; 0 disables it (#4365). */
  timeoutPerMegapixelS?: number;
  /** Kills the caire process when the job is canceled. */
  signal?: AbortSignal;
}

export interface SeamCarveResult {
  buffer: Buffer;
  width: number;
  height: number;
}

/** Smallest side caire can produce without panicking while the other side grows. */
const CAIRE_MIN_SIDE_WHEN_ENLARGING = 2;
// With -face, caire also panics on a 1 x 1 target even when only shrinking (#6300).
const CAIRE_MIN_SIDE_FOR_FACE_1X1 = 2;
/** The line caire prints when -face cannot honour the requested size. */
const CAIRE_FACE_DEFORMATION_REASON = "without face deformation";

const CAIRE_UNAVAILABLE_MESSAGE =
  "caire binary not found. Install via: go install github.com/esimov/caire/cmd/caire@v1.5.0";

/**
 * Discover the caire binary. Checks PATH (Docker installs to /usr/local/bin)
 * and the CAIRE_PATH env var for local development.
 */
let cachedCairePath: string | null = null;
let cachedCaireEnvKey: string | null = null;

async function findCaire(): Promise<string> {
  const envKey = `${process.env.CAIRE_PATH ?? ""}\0${process.env.PATH ?? ""}`;
  if (cachedCairePath && cachedCaireEnvKey === envKey) return cachedCairePath;
  cachedCairePath = null;
  cachedCaireEnvKey = null;

  const candidates = process.env.CAIRE_PATH ? [process.env.CAIRE_PATH, "caire"] : ["caire"];

  let firstErr: unknown;
  for (const cmd of candidates) {
    try {
      await execFileAsync(cmd, ["-help"], { timeout: 5_000 });
      cachedCairePath = cmd;
      cachedCaireEnvKey = envKey;
      return cmd;
    } catch (err) {
      firstErr ??= err;
    }
  }
  throw new SafeError(CAIRE_UNAVAILABLE_MESSAGE, {
    kind: "operational",
    code: "ENGINE_UNAVAILABLE",
    statusCode: 503,
    cause: firstErr,
  });
}

/**
 * Content-aware resize using caire (Go seam carving engine).
 * Supports both shrinking and enlarging via seam removal/insertion.
 * Processes at native resolution -- JPEG intermediate is used because
 * Go's JPEG decoder is significantly faster than PNG for large images.
 */
export async function seamCarve(
  inputBuffer: Buffer,
  outputDir: string,
  options: SeamCarveOptions = {},
): Promise<SeamCarveResult> {
  const id = randomUUID();
  const inputPath = join(outputDir, `caire-in-${id}.jpg`);
  const outputPath = join(outputDir, `caire-out-${id}.png`);

  try {
    const meta = await sharp(inputBuffer).metadata();
    const width = meta.width ?? 0;
    const height = meta.height ?? 0;
    const { width: targetW, height: targetH } = resolveContentAwareTarget(width, height, options, {
      maxPixels: options.maxPixels,
    });

    const wRatio = targetW / width;
    const hRatio = targetH / height;

    let currentW = width;
    let currentH = height;
    let preResizedBuffer = inputBuffer;

    // Seam carving can only reduce each axis by ~75% per pass. If the target
    // is further away, do a standard resize first to bring it within range.
    // "fill" scales each axis on its own: "inside" would keep the source
    // aspect and shrink the axis the caller left alone (#4362). Each axis is
    // capped at the source size so an enlarged axis still grows through
    // caire's seam insertion rather than a plain stretch.
    const MIN_RATIO = 0.25;
    if (wRatio < MIN_RATIO || hRatio < MIN_RATIO) {
      const safeW = Math.min(width, Math.max(targetW, Math.ceil(width * MIN_RATIO)));
      const safeH = Math.min(height, Math.max(targetH, Math.ceil(height * MIN_RATIO)));
      const preResized = sharp(inputBuffer).resize(safeW, safeH, { fit: "fill" });
      preResizedBuffer = await preResized.toBuffer();
      const preMeta = await sharp(preResizedBuffer).metadata();
      currentW = preMeta.width ?? safeW;
      currentH = preMeta.height ?? safeH;
    }

    const processBuffer = await sharp(preResizedBuffer).jpeg({ quality: 95 }).toBuffer();
    const cairePath = await findCaire();

    await writeScratchInput("seam-carve", inputPath, processBuffer);

    const args = ["-in", inputPath, "-out", outputPath, "-preview=false"];
    let needsFlatten = false;

    if (options.square) {
      const shortest = Math.min(currentW, currentH);
      let caireTarget = Math.min(shortest, targetW);
      if (options.protectFaces && caireTarget < CAIRE_MIN_SIDE_FOR_FACE_1X1) {
        needsFlatten = true;
        caireTarget = CAIRE_MIN_SIDE_FOR_FACE_1X1;
      }
      args.push("-square", "-width", String(caireTarget), "-height", String(caireTarget));
    } else {
      // caire panics (exit 2, no output) when one side is asked for at 1 px
      // while the other side grows. 2 px is its floor in that case, so ask for
      // 2 and flatten the strip to 1 afterwards (#6293).
      const enlarges = targetW > width || targetH > height;
      const faceOneByOne = Boolean(options.protectFaces) && targetW < 2 && targetH < 2;
      const caireSide = (side: number | undefined) => {
        if (side === undefined) return undefined;
        if ((enlarges || faceOneByOne) && side < CAIRE_MIN_SIDE_WHEN_ENLARGING) {
          needsFlatten = true;
          return CAIRE_MIN_SIDE_WHEN_ENLARGING;
        }
        return side;
      };
      const caireW = caireSide(options.width);
      const caireH = caireSide(options.height);
      if (caireW) args.push("-width", String(caireW));
      if (caireH) args.push("-height", String(caireH));
    }

    if (options.protectFaces) args.push("-face");
    if (options.blurRadius !== undefined) args.push("-blur", String(options.blurRadius));
    if (options.sobelThreshold !== undefined) args.push("-sobel", String(options.sobelThreshold));

    // caire removes a seam at a time and recomputes its energy map each pass,
    // so the carve gets dearer with every seam and every source pixel. The
    // budget is documented per *source* megapixel, so use the source here:
    // measuring the pre-resized carve underfunded a width-only request by the
    // ratio of the two sizes (#6137).
    const sourcePixels = width * height;
    const sourceMp = sourcePixels / 1_000_000;
    const timeoutMs = resolveContentAwareTimeoutMs(sourcePixels, options.timeoutPerMegapixelS);
    try {
      await execFileAsync(cairePath, args, {
        ...(timeoutMs > 0 ? { timeout: timeoutMs } : {}),
        signal: options.signal,
      });
    } catch (err) {
      // A cancel kills the child too, so it must be checked before the
      // timeout branch or it would read as "timed out on this image".
      if ((err as Error).name === "AbortError") throw err;
      // execFile sets killed=true when it terminates the child on timeout.
      // Replace the raw caire terminal output (ANSI/spinner control chars) with
      // an actionable message; keep the original as `cause` for server logs.
      if ((err as { killed?: boolean }).killed) {
        const budgetS = Math.round(timeoutMs / 1000);
        throw new SafeError(
          `Content-aware resize timed out after ${budgetS}s on this ${sourceMp.toFixed(1)} MP image. Raise CONTENT_AWARE_TIMEOUT_S_PER_MP for a longer budget, or use a smaller image.`,
          { kind: "operational", code: "PROCESSING_TIMEOUT", statusCode: 422, cause: err },
        );
      }
      if ((err as NodeJS.ErrnoException).syscall?.startsWith("spawn")) {
        cachedCairePath = null;
        cachedCaireEnvKey = null;
        throw new SafeError(CAIRE_UNAVAILABLE_MESSAGE, {
          kind: "operational",
          code: "ENGINE_UNAVAILABLE",
          statusCode: 503,
          cause: err,
        });
      }
      // Whether a face sits in the way depends on the picture, so caire's
      // refusal is the caller's input to change, not a server fault (#6294).
      if (
        options.protectFaces &&
        String((err as { stderr?: unknown }).stderr ?? "").includes(CAIRE_FACE_DEFORMATION_REASON)
      ) {
        throw new ToolInputError(
          `Protect faces can't resize this image to ${targetW} x ${targetH} without distorting a face. Turn off Protect faces or choose a larger size.`,
          { code: "INVALID_SETTINGS", cause: err },
        );
      }
      throw err;
    }

    let buffer = await readScratchOutput("seam-carve", outputPath);
    if (needsFlatten) {
      buffer = await sharp(buffer).resize(targetW, targetH, { fit: "fill" }).png().toBuffer();
    }
    const outMeta = await sharp(buffer).metadata();

    return {
      buffer,
      width: outMeta.width ?? 0,
      height: outMeta.height ?? 0,
    };
  } finally {
    await rm(inputPath, { force: true }).catch(() => {});
    await rm(outputPath, { force: true }).catch(() => {});
  }
}
