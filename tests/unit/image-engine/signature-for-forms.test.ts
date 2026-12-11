import { isToolInputError, toolInputErrorCode } from "@snapotter/shared";
import sharp from "sharp";
import { beforeAll, describe, expect, it } from "vitest";
import { signatureForForms } from "../../../packages/image-engine/src/operations/signature-for-forms.js";

/** Off-white paper with two dark strokes, so the trim box is known exactly. */
let scan: Buffer;
/** A faint gray stroke that sits above the default threshold. */
let faintScan: Buffer;

beforeAll(async () => {
  const stroke = await sharp({
    create: { width: 120, height: 8, channels: 3, background: { r: 34, g: 34, b: 34 } },
  })
    .png()
    .toBuffer();
  scan = await sharp({
    create: { width: 300, height: 160, channels: 3, background: { r: 242, g: 239, b: 230 } },
  })
    .composite([{ input: stroke, left: 40, top: 50 }])
    .png()
    .toBuffer();

  const faintStroke = await sharp({
    create: { width: 80, height: 8, channels: 3, background: { r: 187, g: 187, b: 187 } },
  })
    .png()
    .toBuffer();
  faintScan = await sharp({
    create: { width: 200, height: 100, channels: 3, background: { r: 255, g: 255, b: 255 } },
  })
    .composite([{ input: faintStroke, left: 30, top: 40 }])
    .png()
    .toBuffer();
});

describe("signatureForForms", () => {
  it("trims to the ink box and fits the exact requested pixel size on white", async () => {
    const result = await signatureForForms(sharp(scan), {
      width: 140,
      height: 60,
      background: "white",
    });
    expect(result.trimmedTo).toEqual({ width: 120, height: 8 });

    const buffer = await result.image.png().toBuffer();
    const meta = await sharp(buffer).metadata();
    expect(meta.width).toBe(140);
    expect(meta.height).toBe(60);
    expect(meta.hasAlpha).toBe(false);

    const stats = await sharp(buffer).stats();
    // Black ink survives the resize and the paper stays white.
    expect(stats.channels[0]?.min).toBe(0);
    expect(stats.channels[0]?.max).toBe(255);
  });

  it("keeps ink black over a transparent background", async () => {
    const result = await signatureForForms(sharp(scan), {
      width: 140,
      height: 60,
      background: "transparent",
    });
    const buffer = await result.image.png().toBuffer();
    const meta = await sharp(buffer).metadata();
    expect(meta.width).toBe(140);
    expect(meta.height).toBe(60);
    expect(meta.hasAlpha).toBe(true);

    const raw = await sharp(buffer).raw().toBuffer({ resolveWithObject: true });
    expect(raw.info.channels).toBe(4);
    // Contain pads the box, so the top-left corner is padding, not ink.
    expect(raw.data[3]).toBe(0);

    let opaquePixel: number[] | null = null;
    for (let i = 0; i < raw.data.length; i += raw.info.channels) {
      if (raw.data[i + 3] === 255) {
        opaquePixel = [...raw.data.slice(i, i + 4)];
        break;
      }
    }
    expect(opaquePixel).not.toBeNull();
    expect(opaquePixel?.slice(0, 3)).toEqual([0, 0, 0]);
  });

  it("keeps faint strokes only when the threshold reaches them", async () => {
    let caught: unknown;
    try {
      await signatureForForms(sharp(faintScan), { width: 80, height: 20, threshold: 180 });
    } catch (err) {
      caught = err;
    }
    expect(isToolInputError(caught)).toBe(true);
    expect(toolInputErrorCode(caught)).toBe("NO_SIGNATURE_INK");

    const kept = await signatureForForms(sharp(faintScan), {
      width: 80,
      height: 20,
      threshold: 220,
    });
    expect(kept.trimmedTo.width).toBe(80);
  });

  it("flattens a transparent input onto paper instead of reading it as ink", async () => {
    const transparent = await sharp({
      create: {
        width: 100,
        height: 40,
        channels: 4,
        background: { r: 0, g: 0, b: 0, alpha: 0 },
      },
    })
      .png()
      .toBuffer();

    let caught: unknown;
    try {
      await signatureForForms(sharp(transparent), { width: 50, height: 20 });
    } catch (err) {
      caught = err;
    }
    expect(toolInputErrorCode(caught)).toBe("NO_SIGNATURE_INK");
  });

  it("rejects non-positive dimensions and an out-of-range threshold", async () => {
    for (const options of [
      { width: 0, height: 20 },
      { width: 40, height: -1 },
      { width: 20000, height: 20000 },
      { width: 40, height: 20, threshold: 0 },
      { width: 40, height: 20, threshold: 400 },
    ]) {
      let caught: unknown;
      try {
        await signatureForForms(sharp(scan), options);
      } catch (err) {
        caught = err;
      }
      expect(isToolInputError(caught), JSON.stringify(options)).toBe(true);
      expect(toolInputErrorCode(caught)).toBe("INVALID_SETTINGS");
    }
  });
});
