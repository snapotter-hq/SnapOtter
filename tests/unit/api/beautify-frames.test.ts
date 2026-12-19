import { readFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { DEVICE_FRAMES, settingsSchema } from "../../../apps/api/src/lib/beautify/constants.js";
import {
  cutDeviceFrameScreen,
  loadDeviceFrame,
  renderFrame,
} from "../../../apps/api/src/lib/beautify/frames.js";
import { processBeautify } from "../../../apps/api/src/routes/tools/beautify.js";

const FRAMES_DIR = join(process.cwd(), "apps/api/src/assets/frames");

type FrameMeta = { screenX: number; screenY: number; screenW: number; screenH: number };

async function readPixels(buf: Buffer) {
  const { data, info } = await sharp(buf).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return {
    width: info.width,
    height: info.height,
    at(x: number, y: number): [number, number, number, number] {
      const idx = (y * info.width + x) * 4;
      return [data[idx] ?? 0, data[idx + 1] ?? 0, data[idx + 2] ?? 0, data[idx + 3] ?? 0];
    },
  };
}

describe("renderFrame", () => {
  const makeImage = (w: number, h: number) =>
    sharp({
      create: {
        width: w,
        height: h,
        channels: 4,
        background: { r: 200, g: 200, b: 200, alpha: 1 },
      },
    })
      .png()
      .toBuffer();

  it("returns original image for frame 'none'", async () => {
    const img = await makeImage(400, 300);
    const result = await renderFrame(img, "none");
    const meta = await sharp(result).metadata();
    expect(meta.width).toBe(400);
    expect(meta.height).toBe(300);
  });

  it("renders macOS light frame with title bar above image", async () => {
    const img = await makeImage(400, 300);
    const result = await renderFrame(img, "macos-light", "My App");
    const meta = await sharp(result).metadata();
    expect(meta.width).toBe(400);
    expect(meta.height).toBeGreaterThan(300);
  });

  it("renders macOS dark frame", async () => {
    const img = await makeImage(400, 300);
    const result = await renderFrame(img, "macos-dark");
    const meta = await sharp(result).metadata();
    expect(meta.width).toBe(400);
    expect(meta.height).toBeGreaterThan(300);
  });

  it("renders Windows light frame", async () => {
    const img = await makeImage(400, 300);
    const result = await renderFrame(img, "windows-light");
    const meta = await sharp(result).metadata();
    expect(meta.width).toBe(400);
    expect(meta.height).toBeGreaterThan(300);
  });

  it("renders Windows dark frame", async () => {
    const img = await makeImage(400, 300);
    const result = await renderFrame(img, "windows-dark");
    const meta = await sharp(result).metadata();
    expect(meta.width).toBe(400);
    expect(meta.height).toBeGreaterThan(300);
  });

  it("renders browser light frame with URL bar", async () => {
    const img = await makeImage(400, 300);
    const result = await renderFrame(img, "browser-light", "example.com");
    const meta = await sharp(result).metadata();
    expect(meta.width).toBe(400);
    expect(meta.height).toBeGreaterThan(300);
  });

  it("renders browser dark frame", async () => {
    const img = await makeImage(400, 300);
    const result = await renderFrame(img, "browser-dark", "app.test.com");
    const meta = await sharp(result).metadata();
    expect(meta.width).toBe(400);
    expect(meta.height).toBeGreaterThan(300);
  });

  it("renders iPhone frame with image composited into screen area", async () => {
    const img = await makeImage(400, 800);
    const result = await renderFrame(img, "iphone");
    const meta = await sharp(result).metadata();
    expect(meta.width).toBeGreaterThan(400);
    expect(meta.height).toBeGreaterThan(800);
  });

  it("renders MacBook frame", async () => {
    const img = await makeImage(800, 500);
    const result = await renderFrame(img, "macbook");
    const meta = await sharp(result).metadata();
    expect(meta.width).toBeGreaterThan(800);
  });

  it("renders iPad frame", async () => {
    const img = await makeImage(400, 600);
    const result = await renderFrame(img, "ipad");
    const meta = await sharp(result).metadata();
    expect(meta.width).toBeGreaterThan(400);
  });

  it("renders iPhone dark frame", async () => {
    const img = await makeImage(400, 800);
    const result = await renderFrame(img, "iphone-dark");
    const meta = await sharp(result).metadata();
    expect(meta.width).toBeGreaterThan(400);
  });

  it("handles wide images", async () => {
    const img = await makeImage(1920, 1080);
    const result = await renderFrame(img, "macos-light", "Wide App");
    const meta = await sharp(result).metadata();
    expect(meta.width).toBe(1920);
    expect(meta.height).toBeGreaterThan(1080);
  });

  it("handles narrow images", async () => {
    const img = await makeImage(100, 200);
    const result = await renderFrame(img, "browser-light", "narrow.app");
    const meta = await sharp(result).metadata();
    expect(meta.width).toBe(100);
    expect(meta.height).toBeGreaterThan(200);
  });

  it.each([...DEVICE_FRAMES])(
    "shows the screenshot inside the screen area and keeps bezel opaque for %s (#6380)",
    async (frameId) => {
      const screenshot = await sharp({
        create: {
          width: 300,
          height: 300,
          channels: 4,
          background: { r: 255, g: 0, b: 0, alpha: 1 },
        },
      })
        .png()
        .toBuffer();

      const meta = JSON.parse(
        readFileSync(join(FRAMES_DIR, `${frameId}.meta.json`), "utf-8"),
      ) as FrameMeta;
      const result = await renderFrame(screenshot, frameId);
      const px = await readPixels(result);

      const centerX = meta.screenX + Math.floor(meta.screenW / 2);
      const centerY = meta.screenY + Math.floor(meta.screenH / 2);

      // Center, exact corners, and inner corners of the screen rectangle must display the screenshot
      expect(px.at(centerX, centerY)).toEqual([255, 0, 0, 255]);
      expect(px.at(meta.screenX, meta.screenY)).toEqual([255, 0, 0, 255]);
      expect(px.at(meta.screenX + meta.screenW - 1, meta.screenY + meta.screenH - 1)).toEqual([
        255, 0, 0, 255,
      ]);
      expect(px.at(meta.screenX + 6, meta.screenY + 6)).toEqual([255, 0, 0, 255]);
      expect(px.at(meta.screenX + meta.screenW - 7, meta.screenY + 6)).toEqual([255, 0, 0, 255]);
      expect(px.at(meta.screenX + 6, meta.screenY + meta.screenH - 7)).toEqual([255, 0, 0, 255]);
      expect(px.at(meta.screenX + meta.screenW - 7, meta.screenY + meta.screenH - 7)).toEqual([
        255, 0, 0, 255,
      ]);

      // Bezel pixels immediately outside the screen rectangle must remain opaque and not red
      const bezelSamples = [
        px.at(centerX, meta.screenY - 3),
        px.at(meta.screenX - 3, centerY),
        px.at(meta.screenX + meta.screenW + 2, centerY),
        px.at(centerX, meta.screenY + meta.screenH + 2),
      ];
      for (const [r, g, b, a] of bezelSamples) {
        expect(a).toBe(255);
        expect([r, g, b]).not.toEqual([255, 0, 0]);
      }

      // Outer rounded corner outside the device body stays transparent
      expect(px.at(0, 0)[3]).toBe(0);
    },
  );

  it("renders a 3-channel JPEG screenshot visibly inside a device frame", async () => {
    const jpeg = await sharp({
      create: {
        width: 240,
        height: 480,
        channels: 3,
        background: { r: 0, g: 180, b: 255 },
      },
    })
      .jpeg({ quality: 100 })
      .toBuffer();

    const meta = JSON.parse(
      readFileSync(join(FRAMES_DIR, "iphone.meta.json"), "utf-8"),
    ) as FrameMeta;
    const result = await renderFrame(jpeg, "iphone");
    const px = await readPixels(result);
    const [r, g, b, a] = px.at(
      meta.screenX + Math.floor(meta.screenW / 2),
      meta.screenY + Math.floor(meta.screenH / 2),
    );
    expect(r).toBeLessThan(15);
    expect(g).toBeGreaterThan(165);
    expect(b).toBeGreaterThan(240);
    expect(a).toBe(255);
  });

  it("returns original buffer for an unknown frame id", async () => {
    const img = await makeImage(120, 80);
    const result = await renderFrame(img, "unknown-frame");
    expect(result).toBe(img);
  });

  it("shows the screenshot through full processBeautify pipeline with a device frame (#6380)", async () => {
    const screenshot = await sharp({
      create: {
        width: 200,
        height: 400,
        channels: 4,
        background: { r: 255, g: 0, b: 0, alpha: 1 },
      },
    })
      .png()
      .toBuffer();

    const padding = 40;
    const settings = settingsSchema.parse({
      frame: "iphone",
      backgroundType: "solid",
      backgroundColor: "#0000ff",
      padding,
      shadowPreset: "none",
    });

    const output = await processBeautify(screenshot, settings, "shot.png");
    const px = await readPixels(output);
    const meta = JSON.parse(
      readFileSync(join(FRAMES_DIR, "iphone.meta.json"), "utf-8"),
    ) as FrameMeta;

    // Outer padding shows solid blue background
    expect(px.at(5, 5)).toEqual([0, 0, 255, 255]);
    // Screen center shows solid red screenshot
    const cx = padding + meta.screenX + Math.floor(meta.screenW / 2);
    const cy = padding + meta.screenY + Math.floor(meta.screenH / 2);
    expect(px.at(cx, cy)).toEqual([255, 0, 0, 255]);
    // Bezel above screen stays opaque frame bezel (neither red screenshot nor blue background)
    const bezel = px.at(cx, padding + meta.screenY - 3);
    expect(bezel[3]).toBe(255);
    expect(bezel.slice(0, 3)).not.toEqual([255, 0, 0]);
    expect(bezel.slice(0, 3)).not.toEqual([0, 0, 255]);
  });
});

describe("loadDeviceFrame", () => {
  it.each([...DEVICE_FRAMES])(
    "cuts every screen pixel to transparent and leaves all non-screen pixels identical for %s",
    async (frameId) => {
      const origBuf = readFileSync(join(FRAMES_DIR, `${frameId}.png`));
      const orig = await sharp(origBuf).ensureAlpha().raw().toBuffer({ resolveWithObject: true });

      const loaded = await loadDeviceFrame(frameId);
      const cut = await sharp(loaded.png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });

      expect(loaded.width).toBe(orig.info.width);
      expect(loaded.height).toBe(orig.info.height);

      const { screenX, screenY, screenW, screenH } = loaded.meta;
      let insideNonTransparent = 0;
      let outsideAlphaDiff = 0;
      let outsideOpaqueColorDiff = 0;
      let outsideEdgeColorDiff = 0;

      for (let y = 0; y < cut.info.height; y++) {
        for (let x = 0; x < cut.info.width; x++) {
          const i = (y * cut.info.width + x) * 4;
          const inScreen =
            x >= screenX && x < screenX + screenW && y >= screenY && y < screenY + screenH;
          if (inScreen) {
            if (cut.data[i + 3] !== 0) insideNonTransparent++;
          } else {
            const origA = orig.data[i + 3] ?? 0;
            const cutA = cut.data[i + 3] ?? 0;
            if (cutA !== origA) {
              outsideAlphaDiff++;
            }
            const maxRgbDiff = Math.max(
              Math.abs((cut.data[i] ?? 0) - (orig.data[i] ?? 0)),
              Math.abs((cut.data[i + 1] ?? 0) - (orig.data[i + 1] ?? 0)),
              Math.abs((cut.data[i + 2] ?? 0) - (orig.data[i + 2] ?? 0)),
            );
            if (origA === 255 && maxRgbDiff > 0) {
              outsideOpaqueColorDiff++;
            } else if (origA > 0 && maxRgbDiff > 1) {
              outsideEdgeColorDiff++;
            }
          }
        }
      }

      expect(insideNonTransparent).toBe(0);
      expect(outsideAlphaDiff).toBe(0);
      expect(outsideOpaqueColorDiff).toBe(0);
      expect(outsideEdgeColorDiff).toBe(0);
    },
  );

  it("caches the loaded frame across repeated and concurrent calls", async () => {
    const [first, second] = await Promise.all([loadDeviceFrame("ipad"), loadDeviceFrame("ipad")]);
    const third = await loadDeviceFrame("ipad");
    expect(first).toBe(second);
    expect(third).toBe(first);
  });

  it("rejects invalid and missing frame ids without poisoning cache", async () => {
    await expect(loadDeviceFrame("../etc/passwd")).rejects.toThrow(/Invalid device frame id/i);
    await expect(loadDeviceFrame("")).rejects.toThrow(/Invalid device frame id/i);
    await expect(loadDeviceFrame("nonexistent-frame")).rejects.toThrow();
    await expect(loadDeviceFrame("nonexistent-frame")).rejects.toThrow();
  });
});

describe("cutDeviceFrameScreen", () => {
  it("adds alpha channel and cuts screen out of a 3-channel RGB frame PNG", async () => {
    const rgbFrame = await sharp({
      create: { width: 100, height: 100, channels: 3, background: { r: 40, g: 50, b: 60 } },
    })
      .png()
      .toBuffer();

    const { png, width, height } = await cutDeviceFrameScreen(rgbFrame, {
      screenX: 20,
      screenY: 20,
      screenW: 60,
      screenH: 60,
    });
    expect(width).toBe(100);
    expect(height).toBe(100);

    const px = await readPixels(png);
    expect(px.at(50, 50)[3]).toBe(0);
    expect(px.at(20, 20)[3]).toBe(0);
    expect(px.at(79, 79)[3]).toBe(0);
    expect(px.at(19, 50)).toEqual([40, 50, 60, 255]);
    expect(px.at(80, 50)).toEqual([40, 50, 60, 255]);
  });

  it("is idempotent when the screen hole is already transparent", async () => {
    const frame = await sharp({
      create: { width: 80, height: 80, channels: 4, background: { r: 90, g: 90, b: 90, alpha: 1 } },
    })
      .png()
      .toBuffer();

    const meta = { screenX: 10, screenY: 10, screenW: 60, screenH: 60 };
    const once = await cutDeviceFrameScreen(frame, meta);
    const twice = await cutDeviceFrameScreen(once.png, meta);

    const pxOnce = await sharp(once.png).raw().toBuffer();
    const pxTwice = await sharp(twice.png).raw().toBuffer();
    expect(pxTwice.equals(pxOnce)).toBe(true);
  });

  it("honors positive screenRadius and preserves opaque bezel corners", async () => {
    const frame = await sharp({
      create: {
        width: 100,
        height: 100,
        channels: 4,
        background: { r: 70, g: 80, b: 90, alpha: 1 },
      },
    })
      .png()
      .toBuffer();

    const { png } = await cutDeviceFrameScreen(frame, {
      screenX: 20,
      screenY: 20,
      screenW: 60,
      screenH: 60,
      screenRadius: 15,
    });
    const px = await readPixels(png);

    // Center and well-inset pixels are transparent
    expect(px.at(50, 50)[3]).toBe(0);
    expect(px.at(35, 35)[3]).toBe(0);
    // Corner pixel of the bounding rect lies outside the rounded corner so bezel stays opaque
    expect(px.at(20, 20)).toEqual([70, 80, 90, 255]);
    expect(px.at(79, 79)).toEqual([70, 80, 90, 255]);
    // Outer bezel remains untouched
    expect(px.at(5, 5)).toEqual([70, 80, 90, 255]);
  });

  it("treats screenRadius <= 0 or NaN as sharp rectangle and clamps oversized radius", async () => {
    const frame = await sharp({
      create: { width: 80, height: 80, channels: 4, background: { r: 30, g: 30, b: 30, alpha: 1 } },
    })
      .png()
      .toBuffer();

    for (const screenRadius of [0, -10, Number.NaN, undefined]) {
      const { png } = await cutDeviceFrameScreen(frame, {
        screenX: 10,
        screenY: 10,
        screenW: 60,
        screenH: 60,
        screenRadius,
      });
      const px = await readPixels(png);
      expect(px.at(10, 10)[3]).toBe(0);
      expect(px.at(40, 40)[3]).toBe(0);
    }

    const oversized = await cutDeviceFrameScreen(frame, {
      screenX: 10,
      screenY: 10,
      screenW: 60,
      screenH: 60,
      screenRadius: 9999,
    });
    const pxOver = await readPixels(oversized.png);
    expect(pxOver.at(40, 40)[3]).toBe(0);
    expect(pxOver.at(10, 10)).toEqual([30, 30, 30, 255]);
  });

  it("handles zero-size, out-of-bounds, and overhanging screen rects safely", async () => {
    const frame = await sharp({
      create: { width: 60, height: 60, channels: 4, background: { r: 20, g: 40, b: 60, alpha: 1 } },
    })
      .png()
      .toBuffer();

    const zero = await cutDeviceFrameScreen(frame, {
      screenX: 10,
      screenY: 10,
      screenW: 0,
      screenH: 20,
    });
    expect((await readPixels(zero.png)).at(30, 30)).toEqual([20, 40, 60, 255]);

    const oob = await cutDeviceFrameScreen(frame, {
      screenX: 100,
      screenY: 100,
      screenW: 40,
      screenH: 40,
    });
    expect((await readPixels(oob.png)).at(30, 30)).toEqual([20, 40, 60, 255]);

    const overhang = await cutDeviceFrameScreen(frame, {
      screenX: -10,
      screenY: -10,
      screenW: 40,
      screenH: 40,
      screenRadius: 8,
    });
    const pxOverhang = await readPixels(overhang.png);
    expect(pxOverhang.at(5, 5)[3]).toBe(0);
    expect(pxOverhang.at(50, 50)).toEqual([20, 40, 60, 255]);
  });
});
