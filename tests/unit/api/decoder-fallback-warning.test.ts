/**
 * #4071: the shared route-image prep helper is one of the CLI-decode fallback
 * sites where a missing decoder silently hands the format to Sharp. Operators
 * need the same `noteDecoderFallback` warning the other rollouts (stitch,
 * collage, image-to-pdf, ...) emit, without changing the fallback itself.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  autoOrient: vi.fn(),
  decodeHeic: vi.fn(),
  decodeToSharpCompat: vi.fn(),
  logger: { debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() },
  metadata: vi.fn(),
  raw: vi.fn(),
  renderSvgToPng: vi.fn(),
  resize: vi.fn(),
  sanitizeSvg: vi.fn(),
  toBuffer: vi.fn(),
}));

vi.mock("sharp", () => ({
  default: vi.fn(() => ({
    metadata: mocks.metadata,
    raw: mocks.raw,
    resize: mocks.resize,
    toBuffer: mocks.toBuffer,
  })),
}));

vi.mock("../../../apps/api/src/lib/auto-orient.js", () => ({
  autoOrient: mocks.autoOrient,
}));

vi.mock("../../../apps/api/src/lib/format-decoders.js", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../apps/api/src/lib/format-decoders.js")>();
  return {
    ...actual,
    decodeToSharpCompat: mocks.decodeToSharpCompat,
    needsCliDecode: (format: string) => format === "raw",
  };
});

vi.mock("../../../apps/api/src/lib/heic-converter.js", () => ({
  decodeHeic: mocks.decodeHeic,
}));

vi.mock("../../../apps/api/src/lib/logger.js", () => ({
  logger: mocks.logger,
}));

vi.mock("../../../apps/api/src/lib/svg-render.js", () => ({
  renderSvgToPng: mocks.renderSvgToPng,
}));

vi.mock("../../../apps/api/src/lib/svg-sanitize.js", () => ({
  decompressSvgz: (buf: Buffer) => buf,
  isSvgzClientError: () => false,
  sanitizeSvg: mocks.sanitizeSvg,
  svgClientErrorFields: () => ({}),
}));

import {
  __test_clearFallbackReported,
  DecoderUnavailableError,
} from "../../../apps/api/src/lib/format-decoders.js";
import { prepareRouteImage } from "../../../apps/api/src/lib/image-input-prep.js";

const RAW = Buffer.from("tiff-headed raw upload");

beforeEach(() => {
  vi.clearAllMocks();
  __test_clearFallbackReported();
  mocks.autoOrient.mockResolvedValue(RAW);
  mocks.decodeHeic.mockResolvedValue(RAW);
  mocks.metadata.mockResolvedValue({ format: "dng", width: 10, height: 10 });
  mocks.resize.mockReturnValue({ raw: mocks.raw });
  mocks.raw.mockReturnValue({ toBuffer: mocks.toBuffer });
  mocks.toBuffer.mockResolvedValue(Buffer.from("pixel"));
});

describe("prepareRouteImage CLI decoder fallback", () => {
  it("warns when a missing CLI decoder falls back to Sharp (#4071)", async () => {
    const err = new DecoderUnavailableError("No ImageMagick found.");
    mocks.decodeToSharpCompat.mockRejectedValue(err);
    const log = { warn: vi.fn() };

    const result = await prepareRouteImage(RAW, "photo.dng", "raw", { log });

    expect(result.buffer).toBe(RAW);
    expect(mocks.metadata).toHaveBeenCalled();
    expect(log.warn).toHaveBeenCalledWith(
      { err, format: "raw" },
      "CLI decoder unavailable, taking Sharp fallback",
    );
  });

  it("keeps a client decode failure quiet when Sharp reads the file", async () => {
    mocks.decodeToSharpCompat.mockRejectedValue(new Error("Improper image header"));
    const log = { warn: vi.fn() };

    await prepareRouteImage(RAW, "photo.dng", "raw", { log });

    expect(log.warn).not.toHaveBeenCalled();
  });
});
