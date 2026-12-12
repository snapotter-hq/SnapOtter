import { readFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { extractWaveformEnvelope } from "../../../packages/image-engine/src/operations/waveform-envelope.js";
import { fixtureDir } from "../../fixtures/index.js";

interface Bar {
  center: number;
  amplitude: number;
  /** Half-height amplitude is measured against. Defaults to half the canvas. */
  half?: number;
  /** Column to draw in. Defaults to the bar's position in the list. */
  x?: number;
}

/**
 * Draw black vertical bars around a center line on a white canvas. Amplitude is
 * a fraction of the half height available to that center.
 */
async function waveformImage(width: number, height: number, bars: Bar[]): Promise<Buffer> {
  const rects = bars
    .map((bar, index) => {
      const half = bar.half ?? height / 2;
      const h = Math.max(2, Math.round(bar.amplitude * half));
      return `<rect x="${bar.x ?? index}" y="${Math.round(bar.center - h)}" width="1" height="${h * 2}" fill="#000"/>`;
    })
    .join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#fff"/>${rects}</svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

describe("extractWaveformEnvelope", () => {
  it("samples amplitude per column and normalizes to the loudest column", async () => {
    const width = 120;
    const bars: Bar[] = Array.from({ length: width }, (_, index) => ({
      center: 50,
      amplitude: 0.1 + (index / (width - 1)) * 0.85,
    }));
    const image = await waveformImage(width, 100, bars);
    const envelope = await extractWaveformEnvelope(image);

    expect(envelope).not.toBeNull();
    if (!envelope) throw new Error("expected an envelope");
    expect(envelope.channels).toHaveLength(1);
    expect(envelope.columns).toBe(width);
    expect(envelope.channels[0]).toHaveLength(width);
    expect(Math.max(...envelope.channels[0])).toBeCloseTo(1, 2);
    expect(envelope.channels[0][10]).toBeLessThan(envelope.channels[0][110]);
    expect(envelope.channels[0][0]).toBeGreaterThan(0);
  });

  it("returns null for a blank image", async () => {
    const blank = await sharp({
      create: { width: 80, height: 40, channels: 3, background: "#ffffff" },
    })
      .png()
      .toBuffer();
    expect(await extractWaveformEnvelope(blank)).toBeNull();
  });

  it("rejects truncated image data instead of sampling a partial picture", async () => {
    const truncated = readFileSync(join(fixtureDir.image.hostile, "truncated.jpg"));
    await expect(extractWaveformEnvelope(truncated)).rejects.toThrow(/premature end/i);
  });

  it("reads a dark bar on a light background", async () => {
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20" fill="#fff"/><rect x="0" y="8" width="20" height="4" fill="#000"/></svg>';
    const image = await sharp(Buffer.from(svg)).png().toBuffer();
    const envelope = await extractWaveformEnvelope(image);
    expect(envelope?.channels[0].every((value) => value > 0)).toBe(true);
  });

  it("splits two stacked waveforms into separate channels", async () => {
    const width = 80;
    const top: Bar[] = Array.from({ length: width }, (_, index) => ({
      x: index,
      center: 25,
      half: 20,
      amplitude: index < 5 || index > width - 6 ? 0.05 : 0.9,
    }));
    const bottom: Bar[] = Array.from({ length: width }, (_, index) => ({
      x: index,
      center: 75,
      half: 20,
      amplitude: index < 5 || index > width - 6 ? 0.05 : 0.35,
    }));
    const image = await waveformImage(width, 100, [...top, ...bottom]);
    const envelope = await extractWaveformEnvelope(image, { channelCount: 2 });

    expect(envelope).not.toBeNull();
    if (!envelope) throw new Error("expected an envelope");
    expect(envelope.channels).toHaveLength(2);
    const [left, right] = envelope.channels;
    expect(Math.max(...left)).toBeCloseTo(1, 1);
    expect(Math.max(...right)).toBeGreaterThan(0.2);
    expect(Math.max(...right)).toBeLessThan(Math.max(...left));
  });

  it("decodes a wide image to at most the column cap", async () => {
    const width = 1500;
    const bars: Bar[] = Array.from({ length: width }, (_, index) => ({
      center: 50,
      amplitude: index < 10 ? 0 : 0.5,
    }));
    const image = await waveformImage(width, 100, bars);
    const envelope = await extractWaveformEnvelope(image, { maxColumns: 400 });
    expect(envelope?.decodedWidth).toBeLessThanOrEqual(400);
    expect(envelope?.columns).toBeLessThanOrEqual(400);
  });
});
