import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { qoiEncode } from "@snapotter/image-engine";
import { wrapWithMemoryLimit } from "@snapotter/shared/server";
import sharp from "sharp";
import {
  asDecoderOutOfMemory,
  asDecoderUnavailable,
  asEncoderOutOfMemory,
  DecoderOutOfMemoryError,
  DecoderUnavailableError,
} from "./format-decoders.js";

const execFileAsync = promisify(execFile);

let cachedMagickCmd: string | null = null;

async function findMagickCmd(): Promise<string> {
  if (cachedMagickCmd) return cachedMagickCmd;
  const probeFailures: unknown[] = [];
  for (const cmd of ["magick", "convert"]) {
    try {
      await execFileAsync(cmd, ["--version"], { timeout: 5_000 });
      cachedMagickCmd = cmd;
      return cmd;
    } catch (err) {
      const outOfMemory = asDecoderOutOfMemory(err);
      if (outOfMemory !== err) throw outOfMemory;
      probeFailures.push(err);
    }
  }
  throw new DecoderUnavailableError("No ImageMagick found.", probeFailures[0]);
}

function magickArgs(cmd: string, args: string[]): string[] {
  return cmd === "magick" ? ["convert", ...args] : args;
}

export async function encodeBmp(inputBuffer: Buffer): Promise<Buffer> {
  const cmd = await findMagickCmd();
  const id = randomUUID();
  const inputPath = join(tmpdir(), `bmp-enc-in-${id}.png`);
  const outputPath = join(tmpdir(), `bmp-enc-out-${id}.bmp`);
  try {
    const pngBuffer = await sharp(inputBuffer).png().toBuffer();
    await writeFile(inputPath, pngBuffer);
    await execFileAsync(cmd, magickArgs(cmd, [inputPath, `bmp3:${outputPath}`]), {
      timeout: 60_000,
    });
    return await readFile(outputPath);
  } finally {
    await rm(inputPath, { force: true }).catch(() => {});
    await rm(outputPath, { force: true }).catch(() => {});
  }
}

export async function encodeIco(inputBuffer: Buffer): Promise<Buffer> {
  const cmd = await findMagickCmd();
  const id = randomUUID();
  const inputPath = join(tmpdir(), `ico-enc-in-${id}.png`);
  const outputPath = join(tmpdir(), `ico-enc-out-${id}.ico`);
  try {
    const pngBuffer = await sharp(inputBuffer)
      .resize(256, 256, { fit: "inside", withoutEnlargement: true })
      .png()
      .toBuffer();
    await writeFile(inputPath, pngBuffer);
    await execFileAsync(cmd, magickArgs(cmd, [inputPath, `ico:${outputPath}`]), {
      timeout: 60_000,
    });
    return await readFile(outputPath);
  } finally {
    await rm(inputPath, { force: true }).catch(() => {});
    await rm(outputPath, { force: true }).catch(() => {});
  }
}

export async function encodeJp2(inputBuffer: Buffer, quality?: number): Promise<Buffer> {
  const id = randomUUID();
  const inputPath = join(tmpdir(), `jp2-enc-in-${id}.png`);
  const outputPath = join(tmpdir(), `jp2-enc-out-${id}.jp2`);
  try {
    const pngBuffer = await sharp(inputBuffer).png().toBuffer();
    await writeFile(inputPath, pngBuffer);
    try {
      const rate = quality ? String(Math.max(1, Math.round(quality / 10))) : "5";
      await execFileAsync(
        ...wrapWithMemoryLimit("opj_compress", ["-i", inputPath, "-o", outputPath, "-r", rate]),
        { timeout: 60_000 },
      );
      return await readFile(outputPath);
    } catch {
      /* fall back to ImageMagick */
    }
    const cmd = await findMagickCmd();
    const q = quality ? ["-quality", String(quality)] : [];
    await execFileAsync(cmd, magickArgs(cmd, [inputPath, ...q, `jp2:${outputPath}`]), {
      timeout: 60_000,
    });
    return await readFile(outputPath);
  } finally {
    await rm(inputPath, { force: true }).catch(() => {});
    await rm(outputPath, { force: true }).catch(() => {});
  }
}

export async function encodeQoi(inputBuffer: Buffer): Promise<Buffer> {
  const { data, info } = await sharp(inputBuffer).ensureAlpha().raw().toBuffer({
    resolveWithObject: true,
  });
  const encoded = qoiEncode(new Uint8Array(data), info.width, info.height, 4);
  return Buffer.from(encoded);
}

export async function encodePpm(inputBuffer: Buffer): Promise<Buffer> {
  const cmd = await findMagickCmd();
  const id = randomUUID();
  const inputPath = join(tmpdir(), `ppm-enc-in-${id}.png`);
  const outputPath = join(tmpdir(), `ppm-enc-out-${id}.ppm`);
  try {
    const pngBuffer = await sharp(inputBuffer).png().toBuffer();
    await writeFile(inputPath, pngBuffer);
    await execFileAsync(cmd, magickArgs(cmd, [inputPath, `ppm:${outputPath}`]), {
      timeout: 60_000,
    });
    return await readFile(outputPath);
  } finally {
    await rm(inputPath, { force: true }).catch(() => {});
    await rm(outputPath, { force: true }).catch(() => {});
  }
}

export async function encodeEps(inputBuffer: Buffer): Promise<Buffer> {
  const cmd = await findMagickCmd();
  const id = randomUUID();
  const inputPath = join(tmpdir(), `eps-enc-in-${id}.png`);
  const outputPath = join(tmpdir(), `eps-enc-out-${id}.eps`);
  try {
    const pngBuffer = await sharp(inputBuffer).png().toBuffer();
    await writeFile(inputPath, pngBuffer);
    // sharp writes PNG resolution as an integer pixels-per-metre pHYs chunk, so
    // 72 dpi comes back as 2834 px/m (71.98 dpi). ImageMagick then scales the
    // EPS page by 72/71.98, and a 4000px image becomes a 4001pt page (#4448).
    // Hand it the source density directly, defaulting to 72 so a raster with no
    // density maps 1px to 1pt, and the page matches the pixel dimensions.
    const { density } = await sharp(inputBuffer).metadata();
    const epsDensity = density && Number.isFinite(density) ? density : 72;
    await execFileAsync(
      cmd,
      magickArgs(cmd, [
        "-density",
        String(epsDensity),
        "-units",
        "PixelsPerInch",
        inputPath,
        `eps:${outputPath}`,
      ]),
      { timeout: 60_000 },
    );
    return await readFile(outputPath);
  } finally {
    await rm(inputPath, { force: true }).catch(() => {});
    await rm(outputPath, { force: true }).catch(() => {});
  }
}

export async function encodeTga(inputBuffer: Buffer): Promise<Buffer> {
  const cmd = await findMagickCmd();
  const id = randomUUID();
  const inputPath = join(tmpdir(), `tga-enc-in-${id}.png`);
  const outputPath = join(tmpdir(), `tga-enc-out-${id}.tga`);
  try {
    const pngBuffer = await sharp(inputBuffer).png().toBuffer();
    await writeFile(inputPath, pngBuffer);
    await execFileAsync(cmd, magickArgs(cmd, [inputPath, `tga:${outputPath}`]), {
      timeout: 60_000,
    });
    return await readFile(outputPath);
  } finally {
    await rm(inputPath, { force: true }).catch(() => {});
    await rm(outputPath, { force: true }).catch(() => {});
  }
}

export async function encodeMultiIco(pngPaths: string[], outputPath: string): Promise<void> {
  const cmd = await findMagickCmd();
  const args =
    cmd === "magick" ? [...pngPaths, `ico:${outputPath}`] : [...pngPaths, `ico:${outputPath}`];
  await execFileAsync(cmd, cmd === "magick" ? ["convert", ...args] : args, {
    timeout: 60_000,
  });
}

/**
 * Check whether ImageMagick is available on this system.
 * Returns true if magick or convert can be found; false otherwise.
 */
export async function hasMagick(): Promise<boolean> {
  try {
    await findMagickCmd();
    return true;
  } catch {
    return false;
  }
}

// cjxl maps -q to a Butteraugli distance, and libjxl 0.7 (the build shipped in
// the image and on the CI runners) rejects the distances below q=5 with
// "Setting frame distance failed", so a request for quality 1 through 4 crashed
// the whole conversion. Newer cjxl on a dev laptop accepts them, which is why
// this only ever failed in CI and the container. Clamp to the lowest quality
// the encoder will actually honour; a caller asking for less just gets the
// smallest file cjxl can produce rather than a 500.
export const MIN_CJXL_QUALITY = 5;

export function cjxlQuality(quality?: number): number {
  return Math.max(MIN_CJXL_QUALITY, Math.round(quality ?? 75));
}

export async function encodeJxl(inputBuffer: Buffer, quality?: number): Promise<Buffer> {
  const id = randomUUID();
  const inputPath = join(tmpdir(), `jxl-enc-in-${id}.png`);
  const outputPath = join(tmpdir(), `jxl-enc-out-${id}.jxl`);
  try {
    const pngBuffer = await sharp(inputBuffer).png().toBuffer();
    await writeFile(inputPath, pngBuffer);
    try {
      const q = String(cjxlQuality(quality));
      await execFileAsync(...wrapWithMemoryLimit("cjxl", [inputPath, outputPath, "-q", q]), {
        timeout: 120_000,
      }).catch((err: unknown) => {
        throw asDecoderUnavailable(asEncoderOutOfMemory(err));
      });
      return await readFile(outputPath).catch((err: unknown) => {
        throw asDecoderOutOfMemory(err);
      });
    } catch (err: unknown) {
      // Only a cjxl that can't start falls back. One that ran out of memory
      // would most likely leave ImageMagick short of memory too (#5263).
      if (
        err instanceof DecoderUnavailableError === false ||
        err instanceof DecoderOutOfMemoryError
      ) {
        throw err;
      }
      /* cjxl not available, fall back to ImageMagick */
    }
    const cmd = await findMagickCmd();
    const fallbackQ = quality ? ["-quality", String(quality)] : [];
    await execFileAsync(cmd, magickArgs(cmd, [inputPath, ...fallbackQ, `jxl:${outputPath}`]), {
      timeout: 120_000,
    }).catch((err: unknown) => {
      throw asDecoderUnavailable(asDecoderOutOfMemory(err));
    });
    return await readFile(outputPath).catch((err: unknown) => {
      throw asDecoderOutOfMemory(err);
    });
  } finally {
    await rm(inputPath, { force: true }).catch(() => {});
    await rm(outputPath, { force: true }).catch(() => {});
  }
}
