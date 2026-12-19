import sharp from "sharp";

export interface WaveformBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface WaveformEnvelope {
  /** One amplitude array per channel, each value in [0, 1], left to right. */
  channels: number[][];
  /** Bounding box of the detected ink, in decoded pixels. */
  bounds: WaveformBounds;
  decodedWidth: number;
  decodedHeight: number;
  columns: number;
}

export interface ExtractWaveformOptions {
  /** 1 reads one waveform; 2 splits the detected region into stacked halves. */
  channelCount?: 1 | 2;
  /** Per-pixel color distance from the background below this is ignored (0-1). */
  threshold?: number;
  /** Cap on decoded width; wide images are downsampled proportionally first. */
  maxColumns?: number;
}

const DEFAULT_MAX_COLUMNS = 2048;
const DEFAULT_THRESHOLD = 0.12;

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

/**
 * Estimate the background color from small patches in the four corners. A
 * waveform is drawn on a plain background and its quiet edges normally leave
 * the corners clear, so they are a cheaper and steadier sample than the whole
 * border (a loud waveform can run into the top or bottom edge).
 */
function backgroundFromCorners(data: Buffer, width: number, height: number): number[] {
  const radius = Math.max(1, Math.min(4, Math.floor(Math.min(width, height) / 8)));
  const samples: number[][] = [[], [], [], []];
  const push = (x: number, y: number) => {
    const offset = (y * width + x) * 4;
    for (let c = 0; c < 4; c++) samples[c].push(data[offset + c]);
  };
  for (const [cx, cy] of [
    [0, 0],
    [width - 1, 0],
    [0, height - 1],
    [width - 1, height - 1],
  ] as const) {
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        const x = Math.min(width - 1, Math.max(0, cx + dx));
        const y = Math.min(height - 1, Math.max(0, cy + dy));
        push(x, y);
      }
    }
  }
  return samples.map(median);
}

function bandDistances(
  ink: Uint8Array,
  width: number,
  minX: number,
  maxX: number,
  bandTop: number,
  bandBottom: number,
): { distances: number[]; span: number } {
  const rowCounts = new Array<number>(bandBottom - bandTop + 1).fill(0);
  for (let y = bandTop; y <= bandBottom; y++) {
    const rowOffset = y * width;
    let count = 0;
    for (let x = minX; x <= maxX; x++) count += ink[rowOffset + x];
    rowCounts[y - bandTop] = count;
  }

  let best = -1;
  let firstBest = 0;
  let lastBest = 0;
  for (let i = 0; i < rowCounts.length; i++) {
    if (rowCounts[i] > best) {
      best = rowCounts[i];
      firstBest = i;
      lastBest = i;
    } else if (rowCounts[i] === best) {
      lastBest = i;
    }
  }
  // Filled waveform bars tie across their whole height, so take the middle of
  // the densest run rather than its top edge, which is what a center line or a
  // filled bar drawn around one shares.
  const baseline = bandTop + Math.floor((firstBest + lastBest) / 2);
  const span = Math.max(baseline - bandTop, bandBottom - baseline, 1);

  const distances = new Array<number>(maxX - minX + 1).fill(0);
  for (let x = minX; x <= maxX; x++) {
    let top = -1;
    let bottom = -1;
    for (let y = bandTop; y <= bandBottom; y++) {
      if (ink[y * width + x]) {
        if (top === -1) top = y;
        bottom = y;
      }
    }
    if (top === -1) continue;
    distances[x - minX] = Math.max(baseline - top, bottom - baseline);
  }
  return { distances, span };
}

/**
 * Detect a waveform in an image and sample its amplitude per time column.
 *
 * The waveform's vertical center is found as the row with the most ink, which
 * is the drawn baseline in a normal waveform picture. Each column's amplitude
 * is its furthest ink distance from that baseline, scaled by the band's half
 * height. The result is normalized so the loudest column is 1.0, then a single
 * shared factor keeps the stereo pair's relative levels intact.
 *
 * Returns null when the image holds no ink at all (a blank picture), which the
 * route turns into a 400 rather than emitting a silent file.
 */
export async function extractWaveformEnvelope(
  buffer: Buffer,
  options: ExtractWaveformOptions = {},
): Promise<WaveformEnvelope | null> {
  const channelCount = options.channelCount ?? 1;
  const threshold = options.threshold ?? DEFAULT_THRESHOLD;
  const maxColumns = options.maxColumns ?? DEFAULT_MAX_COLUMNS;

  const image = sharp(buffer, { animated: false, failOn: "truncated" });
  const metadata = await image.metadata();
  if (!metadata.width || !metadata.height) {
    throw new Error("Could not read the image dimensions");
  }

  const { data, info } = await image
    .resize({ width: Math.min(metadata.width, maxColumns), withoutEnlargement: true })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const width = info.width;
  const height = info.height;
  const background = backgroundFromCorners(data, width, height);

  const ink = new Uint8Array(width * height);
  const columnInk = new Uint8Array(width);
  const rowInk = new Uint8Array(height);
  for (let y = 0; y < height; y++) {
    const rowOffset = y * width;
    for (let x = 0; x < width; x++) {
      const offset = (rowOffset + x) * 4;
      const dr = data[offset] - background[0];
      const dg = data[offset + 1] - background[1];
      const db = data[offset + 2] - background[2];
      const da = data[offset + 3] - background[3];
      // 510 is the largest possible Euclidean distance across RGBA.
      const distance = Math.sqrt(dr * dr + dg * dg + db * db + da * da) / 510;
      if (distance >= threshold) {
        ink[rowOffset + x] = 1;
        columnInk[x] = 1;
        rowInk[y] = 1;
      }
    }
  }

  let minX = -1;
  let maxX = -1;
  for (let x = 0; x < width; x++) {
    if (!columnInk[x]) continue;
    if (minX === -1) minX = x;
    maxX = x;
  }
  if (minX === -1) return null;

  let minY = -1;
  let maxY = -1;
  for (let y = 0; y < height; y++) {
    if (!rowInk[y]) continue;
    if (minY === -1) minY = y;
    maxY = y;
  }
  if (minY === -1) return null;

  const bands: Array<[number, number]> =
    channelCount === 2
      ? (() => {
          // Two stacked waveforms normally leave a blank gutter between them.
          // Split at the widest empty run rather than the geometric midpoint, so
          // a loud top channel cannot bleed into the bottom one.
          let splitTop = -1;
          let splitBottom = -1;
          let bestWidth = 0;
          let gapStart = -1;
          for (let y = minY; y <= maxY + 1; y++) {
            const empty = y <= maxY && !rowInk[y];
            if (empty) {
              if (gapStart === -1) gapStart = y;
              continue;
            }
            if (gapStart !== -1) {
              const width = y - gapStart;
              if (width > bestWidth) {
                bestWidth = width;
                splitTop = gapStart;
                splitBottom = y - 1;
              }
              gapStart = -1;
            }
          }
          if (splitTop === -1) {
            const middle = Math.floor((minY + maxY) / 2);
            return [
              [minY, middle],
              [middle + 1, maxY],
            ];
          }
          return [
            [minY, splitTop - 1],
            [splitBottom + 1, maxY],
          ];
        })()
      : [[minY, maxY]];

  const geometries = bands
    .filter(([top, bottom]) => bottom >= top)
    .map(([top, bottom]) => bandDistances(ink, width, minX, maxX, top, bottom));
  // A stereo pair must share one denominator, or each channel would normalize
  // to its own peak and a quiet right channel would come back at full level.
  const sharedSpan =
    channelCount === 2 && geometries.length > 0
      ? Math.max(...geometries.map((geometry) => geometry.span))
      : undefined;
  const channels = geometries.map((geometry) => {
    const span = sharedSpan ?? geometry.span;
    return geometry.distances.map((distance) => Math.min(1, distance / span));
  });

  const peak = Math.max(...channels.flat(), 0);
  if (peak > 0.01) {
    for (const channel of channels) {
      for (let i = 0; i < channel.length; i++) channel[i] /= peak;
    }
  }

  return {
    channels,
    bounds: { minX, minY, maxX, maxY },
    decodedWidth: width,
    decodedHeight: height,
    columns: maxX - minX + 1,
  };
}
