/**
 * Turns per-column amplitude envelopes into a PCM WAV.
 *
 * A waveform image holds amplitude over time and nothing else: the original
 * phase and frequency content are gone. So the output is a fresh carrier, a
 * tone or noise, shaped by that envelope. It is not a reconstruction of the
 * recording, and the tool copy says so.
 */

export type WaveformCarrier = "tone" | "noise";

export interface WaveformAudioOptions {
  /** Amplitude envelope per channel, each value in [0, 1]. */
  channels: number[][];
  durationS: number;
  carrier: WaveformCarrier;
  /** Tone carrier frequency in Hz; ignored for noise. */
  frequencyHz: number;
  /** Gain in dB applied after the envelope. */
  gainDb: number;
  /** Output sample rate. Kept fixed by the tool, configurable for tests. */
  sampleRate?: number;
}

const DEFAULT_SAMPLE_RATE = 44_100;
const FADE_S = 0.005;

/** Deterministic white noise, so two runs of the same image sound the same. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** Linear interpolation across the envelope, so one column step is not a click. */
function sampleEnvelope(columns: number[], position: number): number {
  if (columns.length === 0) return 0;
  if (columns.length === 1) return columns[0];
  const last = columns.length - 1;
  const clamped = Math.min(Math.max(position, 0), last);
  const index = Math.floor(clamped);
  const fraction = clamped - index;
  if (index >= last) return columns[last];
  return columns[index] + (columns[index + 1] - columns[index]) * fraction;
}

function encodeWav(channels: Int16Array[], sampleRate: number): Buffer {
  const channelCount = channels.length;
  const frames = channels[0]?.length ?? 0;
  const dataBytes = frames * channelCount * 2;
  const buffer = Buffer.alloc(44 + dataBytes);

  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(36 + dataBytes, 4);
  buffer.write("WAVE", 8);
  buffer.write("fmt ", 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20); // PCM
  buffer.writeUInt16LE(channelCount, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * channelCount * 2, 28);
  buffer.writeUInt16LE(channelCount * 2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36);
  buffer.writeUInt32LE(dataBytes, 40);

  let offset = 44;
  for (let frame = 0; frame < frames; frame++) {
    for (let channel = 0; channel < channelCount; channel++) {
      buffer.writeInt16LE(channels[channel][frame], offset);
      offset += 2;
    }
  }
  return buffer;
}

/**
 * Synthesize a mono or stereo 16-bit PCM WAV whose loudness follows the
 * envelope. Endpoints get a 5 ms fade so the file does not open or close on a
 * step discontinuity.
 */
export function synthesizeWaveformWav(options: WaveformAudioOptions): Buffer {
  const sampleRate = options.sampleRate ?? DEFAULT_SAMPLE_RATE;
  const frames = Math.max(1, Math.round(options.durationS * sampleRate));
  const gain = 10 ** (options.gainDb / 20);
  const fadeFrames = Math.min(Math.round(FADE_S * sampleRate), Math.floor(frames / 2));
  const channels = options.channels.length > 0 ? options.channels : [[]];

  const pcm = channels.map((envelope, channelIndex) => {
    const samples = new Int16Array(frames);
    const noise = mulberry32(0x5eed + channelIndex * 977);
    for (let frame = 0; frame < frames; frame++) {
      const t = frame / sampleRate;
      const position = (frame / frames) * Math.max(envelope.length - 1, 0);
      let amplitude = sampleEnvelope(envelope, position);
      if (fadeFrames > 0) {
        if (frame < fadeFrames) amplitude *= frame / fadeFrames;
        const tail = frames - 1 - frame;
        if (tail < fadeFrames) amplitude *= tail / fadeFrames;
      }
      const carrier =
        options.carrier === "tone"
          ? Math.sin(2 * Math.PI * options.frequencyHz * t)
          : noise() * 2 - 1;
      const value = amplitude * gain * carrier;
      const clamped = Math.max(-1, Math.min(1, value));
      samples[frame] = Math.round(clamped * 32_767);
    }
    return samples;
  });

  return encodeWav(pcm, sampleRate);
}
