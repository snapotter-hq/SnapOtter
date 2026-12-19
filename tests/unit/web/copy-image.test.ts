// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildClipboardImageBlob,
  canCopyImagesToClipboard,
  clipboardImageMode,
  fitWithinEdge,
  MAX_CLIPBOARD_IMAGE_EDGE,
  MAX_CLIPBOARD_SOURCE_BYTES,
  toClipboardPngBlob,
} from "../../../apps/web/src/lib/copy-image";

describe("canCopyImagesToClipboard", () => {
  const supported = { secureContext: true, clipboardWrite: true, clipboardItem: true };

  it("is true when the page is secure and both clipboard pieces exist", () => {
    expect(canCopyImagesToClipboard(supported)).toBe(true);
  });

  it.each([
    ["a plain-http install", { ...supported, secureContext: false }],
    [
      "no clipboard.write (older browsers, insecure context)",
      { ...supported, clipboardWrite: false },
    ],
    ["no ClipboardItem (Firefox before it shipped)", { ...supported, clipboardItem: false }],
  ])("is false for %s", (_label, env) => {
    expect(canCopyImagesToClipboard(env)).toBe(false);
  });
});

describe("clipboardImageMode", () => {
  it.each(["png", "PNG"])("copies %s directly", (fileType) => {
    expect(clipboardImageMode(fileType)).toBe("direct");
  });

  it.each(["jpg", "JPG", "jpeg", "webp", "gif", "bmp", "avif"])(
    "redraws %s through a canvas",
    (fileType) => {
      expect(clipboardImageMode(fileType)).toBe("convert");
    },
  );

  it("understands MIME types as well as bare extensions", () => {
    expect(clipboardImageMode("image/png")).toBe("direct");
    expect(clipboardImageMode("image/jpeg")).toBe("convert");
    expect(clipboardImageMode("image/webp; charset=binary")).toBe("convert");
  });

  it.each(["pdf", "mp4", "mp3", "wav", "txt", "csv", "zip", "svg", "heic", "tiff", "FILE"])(
    "offers no button for %s",
    (fileType) => {
      expect(clipboardImageMode(fileType)).toBeNull();
    },
  );
});

describe("fitWithinEdge", () => {
  it("leaves a result at or under the cap untouched", () => {
    expect(fitWithinEdge(800, 600)).toEqual({ width: 800, height: 600 });
    expect(fitWithinEdge(MAX_CLIPBOARD_IMAGE_EDGE, 100)).toEqual({
      width: MAX_CLIPBOARD_IMAGE_EDGE,
      height: 100,
    });
  });

  it("scales the longest edge down to the cap and keeps the aspect ratio", () => {
    expect(fitWithinEdge(8000, 4000)).toEqual({ width: 4096, height: 2048 });
    expect(fitWithinEdge(4000, 8000)).toEqual({ width: 2048, height: 4096 });
    expect(fitWithinEdge(10000, 10000)).toEqual({ width: 4096, height: 4096 });
  });

  it("never rounds a side down to zero", () => {
    expect(fitWithinEdge(100000, 1)).toEqual({ width: 4096, height: 1 });
  });
});

describe("toClipboardPngBlob", () => {
  it("refuses a source above the byte cap before decoding it", async () => {
    const oversized = { size: MAX_CLIPBOARD_SOURCE_BYTES + 1 } as Blob;
    await expect(toClipboardPngBlob(oversized)).rejects.toThrow(/too large/i);
  });
});

describe("buildClipboardImageBlob", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("passes a PNG result through without redrawing it", async () => {
    const png = new Blob(["png-bytes"], { type: "image/png" });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: true, status: 200, blob: () => Promise.resolve(png) }),
    );

    await expect(buildClipboardImageBlob("/result.png", "direct")).resolves.toBe(png);
  });

  it("rejects when the result has expired and the fetch fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue({ ok: false, status: 404, blob: () => Promise.resolve(new Blob()) }),
    );

    await expect(buildClipboardImageBlob("/gone.png", "direct")).rejects.toThrow(/404/);
  });
});
