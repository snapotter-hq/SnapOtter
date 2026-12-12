import { describe, expect, it } from "vitest";
import { synthesizeWaveformWav } from "../../../packages/media-engine/src/waveform-audio.js";

function header(buffer: Buffer) {
  return {
    riff: buffer.toString("ascii", 0, 4),
    wave: buffer.toString("ascii", 8, 12),
    format: buffer.readUInt16LE(20),
    channels: buffer.readUInt16LE(22),
    sampleRate: buffer.readUInt32LE(24),
    bits: buffer.readUInt16LE(34),
    dataBytes: buffer.readUInt32LE(40),
  };
}

function samples(buffer: Buffer): number[] {
  const out: number[] = [];
  for (let offset = 44; offset < buffer.length; offset += 2) {
    out.push(buffer.readInt16LE(offset));
  }
  return out;
}

function rms(values: number[]): number {
  if (values.length === 0) return 0;
  const sum = values.reduce((total, value) => total + value * value, 0);
  return Math.sqrt(sum / values.length);
}

describe("synthesizeWaveformWav", () => {
  it("writes a mono 16-bit PCM WAV of the requested duration", () => {
    const durationS = 0.25;
    const buffer = synthesizeWaveformWav({
      channels: [[1, 1, 1, 1]],
      durationS,
      carrier: "tone",
      frequencyHz: 440,
      gainDb: 0,
      sampleRate: 8000,
    });

    const h = header(buffer);
    expect(h.riff).toBe("RIFF");
    expect(h.wave).toBe("WAVE");
    expect(h.format).toBe(1);
    expect(h.channels).toBe(1);
    expect(h.sampleRate).toBe(8000);
    expect(h.bits).toBe(16);
    expect(h.dataBytes).toBe(Math.round(durationS * 8000) * 2);
    expect(buffer.length).toBe(44 + h.dataBytes);
  });

  it("interleaves two channels and keeps the same duration", () => {
    const buffer = synthesizeWaveformWav({
      channels: [
        [1, 1, 1, 1],
        [0.5, 0.5, 0.5, 0.5],
      ],
      durationS: 0.1,
      carrier: "noise",
      frequencyHz: 220,
      gainDb: 0,
      sampleRate: 8000,
    });
    const h = header(buffer);
    expect(h.channels).toBe(2);
    expect(h.dataBytes).toBe(Math.round(0.1 * 8000) * 2 * 2);
    expect(samples(buffer).length).toBe(Math.round(0.1 * 8000) * 2);
  });

  it("follows the envelope: a silent envelope produces silence", () => {
    const buffer = synthesizeWaveformWav({
      channels: [[0, 0, 0, 0]],
      durationS: 0.1,
      carrier: "tone",
      frequencyHz: 440,
      gainDb: 0,
      sampleRate: 8000,
    });
    expect(Math.max(...samples(buffer).map(Math.abs))).toBe(0);
  });

  it("scales with gain and carrier content", () => {
    const loud = synthesizeWaveformWav({
      channels: [[1, 1, 1, 1]],
      durationS: 0.2,
      carrier: "noise",
      frequencyHz: 440,
      gainDb: 0,
      sampleRate: 8000,
    });
    const quiet = synthesizeWaveformWav({
      channels: [[0.25, 0.25, 0.25, 0.25]],
      durationS: 0.2,
      carrier: "noise",
      frequencyHz: 440,
      gainDb: 0,
      sampleRate: 8000,
    });
    expect(rms(samples(loud))).toBeGreaterThan(rms(samples(quiet)) * 2);
  });

  it("is deterministic for the noise carrier", () => {
    const options = {
      channels: [[0.6, 0.8, 0.4, 0.9]],
      durationS: 0.1,
      carrier: "noise" as const,
      frequencyHz: 440,
      gainDb: -6,
      sampleRate: 8000,
    };
    expect(synthesizeWaveformWav(options).equals(synthesizeWaveformWav(options))).toBe(true);
  });
});
