/**
 * video-to-avif returns an animated AVIF, which sharp cannot decode, so the
 * oracle reported a valid artifact as "unsupported image format" (#5415). The
 * container check keys on the ISO BMFF `avis` brand, so these cases pin the
 * brand reading and keep a still AVIF on the image path.
 */

import { describe, expect, it } from "vitest";
import { detectSignature, isAnimatedAvif } from "../../qa/lib/oracles.js";

/** Minimal ISO BMFF `ftyp` box with the given major brand and compatible brands. */
function ftyp(major: string, compatible: string[] = []): Buffer {
  const size = 16 + compatible.length * 4;
  const buffer = Buffer.alloc(size);
  buffer.writeUInt32BE(size, 0);
  buffer.write("ftyp", 4, "latin1");
  buffer.write(major, 8, "latin1");
  buffer.writeUInt32BE(0, 12);
  for (const [index, brand] of compatible.entries()) {
    buffer.write(brand, 16 + index * 4, "latin1");
  }
  return buffer;
}

describe("isAnimatedAvif", () => {
  it("recognises the avis major brand", () => {
    expect(isAnimatedAvif(ftyp("avis", ["avis", "avif", "msf1"]))).toBe(true);
  });

  it("recognises avis among the compatible brands of an avif major brand", () => {
    expect(isAnimatedAvif(ftyp("avif", ["mif1", "msf1", "avis"]))).toBe(true);
  });

  it("leaves a still AVIF on the image path", () => {
    const still = ftyp("avif", ["mif1", "miaf"]);
    expect(isAnimatedAvif(still)).toBe(false);
    expect(detectSignature(still)).toBe("ISOBMFF");
  });

  it("does not mistake another container or a short buffer for AVIF", () => {
    expect(isAnimatedAvif(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe(
      false,
    );
    expect(isAnimatedAvif(Buffer.alloc(8))).toBe(false);
  });
});
