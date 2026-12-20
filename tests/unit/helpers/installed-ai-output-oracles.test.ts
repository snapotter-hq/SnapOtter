import { readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ffmpegAvailable, runFfmpeg } from "@snapotter/media-engine";
import AdmZip from "adm-zip";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { createGradientBackground } from "../../../apps/api/src/lib/bg-effects.js";
import {
  expectAltTextCaption,
  expectBackgroundBlurEnergyReduced,
  expectConfiguredBackground,
  expectForegroundPreserved,
  expectKnownTranscript,
  expectObservablePixelChange,
  expectProductPhotoFinished,
  expectSrtArtifact,
  expectStemSeparationArchive,
  expectTextWatermarkRemoved,
  expectVideoUpscaled,
  expectVttArtifact,
} from "../../helpers/installed-ai-output-oracles.js";

describe("installed AI output oracles", () => {
  it("recognizes the committed speech fixture transcript without exact wording", () => {
    expect(() =>
      expectKnownTranscript("The quick brown fox transcribes audio files reliably."),
    ).not.toThrow();
    expect(() => expectKnownTranscript("unrelated noise with no fixture vocabulary")).toThrow();
  });

  it("requires real SRT and VTT timing structures", () => {
    expect(() =>
      expectSrtArtifact("1\n00:00:00,000 --> 00:00:01,250\nThe quick brown fox.\n"),
    ).not.toThrow();
    expect(() =>
      expectVttArtifact("WEBVTT\n\n00:00:00.000 --> 00:00:01.250\nThe quick brown fox.\n"),
    ).not.toThrow();
    expect(() => expectSrtArtifact("not subtitles")).toThrow();
    expect(() => expectVttArtifact("not subtitles")).toThrow();
  });

  it("requires observable decoded changes in the background region", async () => {
    const input = await sharp({
      create: { width: 100, height: 100, channels: 3, background: "#000000" },
    })
      .png()
      .toBuffer();
    const changed = await sharp(input)
      .composite([
        {
          input: await sharp({
            create: { width: 100, height: 12, channels: 3, background: "#ffffff" },
          })
            .png()
            .toBuffer(),
          left: 0,
          top: 0,
        },
      ])
      .webp({ lossless: true })
      .toBuffer();

    const centerOnly = await sharp(input)
      .composite([
        {
          input: await sharp({
            create: { width: 30, height: 30, channels: 3, background: "#ffffff" },
          })
            .png()
            .toBuffer(),
          left: 35,
          top: 35,
        },
      ])
      .png()
      .toBuffer();

    await expect(expectObservablePixelChange(input, changed)).resolves.toBeUndefined();
    await expect(expectObservablePixelChange(input, centerOnly)).rejects.toThrow();
    await expect(expectObservablePixelChange(input, input)).rejects.toThrow();
  });

  it("requires real high-frequency energy loss in the background region", async () => {
    const checker = Buffer.alloc(200 * 200 * 3);
    for (let y = 0; y < 200; y += 1) {
      for (let x = 0; x < 200; x += 1) {
        const value = (x + y) % 2 === 0 ? 0 : 255;
        const offset = (y * 200 + x) * 3;
        checker[offset] = value;
        checker[offset + 1] = value;
        checker[offset + 2] = value;
      }
    }
    const input = await sharp(checker, { raw: { width: 200, height: 200, channels: 3 } })
      .png()
      .toBuffer();
    const blurred = await sharp(input).blur(12).webp({ lossless: true }).toBuffer();

    await expect(expectBackgroundBlurEnergyReduced(input, blurred)).resolves.toBeUndefined();
    await expect(expectBackgroundBlurEnergyReduced(input, input)).rejects.toThrow();
  });

  it("is calibrated against the committed portrait fixture used in production QA", async () => {
    const portrait = readFileSync("tests/fixtures/image/valid/portrait-color.jpg");
    const blurred = await sharp(portrait).blur(37.75).webp({ lossless: true }).toBuffer();
    const reencoded = await sharp(portrait).webp({ lossless: true }).toBuffer();

    await expect(expectBackgroundBlurEnergyReduced(portrait, blurred)).resolves.toBeUndefined();
    await expect(expectBackgroundBlurEnergyReduced(portrait, reencoded)).rejects.toThrow(
      "background high-frequency energy ratio",
    );
  });

  it("requires the known central foreground region to remain recognizable", async () => {
    const input = await sharp({
      create: { width: 100, height: 100, channels: 3, background: "#808080" },
    })
      .composite([
        {
          input: await sharp({
            create: { width: 20, height: 40, channels: 3, background: "#2080e0" },
          })
            .png()
            .toBuffer(),
          left: 40,
          top: 33,
        },
      ])
      .png()
      .toBuffer();
    const backgroundChanged = await sharp(input)
      .composite([
        {
          input: await sharp({
            create: { width: 100, height: 20, channels: 3, background: "#ff0000" },
          })
            .png()
            .toBuffer(),
          left: 0,
          top: 0,
        },
      ])
      .webp({ lossless: true })
      .toBuffer();
    const foregroundDestroyed = await sharp(input)
      .composite([
        {
          input: await sharp({
            create: { width: 20, height: 40, channels: 3, background: "#ff0000" },
          })
            .png()
            .toBuffer(),
          left: 40,
          top: 33,
        },
      ])
      .png()
      .toBuffer();

    await expect(expectForegroundPreserved(input, backgroundChanged)).resolves.toBeUndefined();
    await expect(expectForegroundPreserved(input, foregroundDestroyed)).rejects.toThrow();
  });

  it("requires configured solid and gradient background colors", async () => {
    const red = await sharp({
      create: { width: 20, height: 20, channels: 3, background: "#ff0000" },
    })
      .png()
      .toBuffer();
    const gradient = await createGradientBackground(200, 200, "#ff0000", "#0000ff", 45);

    await expect(expectConfiguredBackground(red, "solid-red")).resolves.toBeUndefined();
    await expect(
      expectConfiguredBackground(gradient, "red-blue-gradient"),
    ).resolves.toBeUndefined();
    await expect(expectConfiguredBackground(red, "red-blue-gradient")).rejects.toThrow();
  });

  it("requires the watermark text band to lose its edges while the rest of the photo survives", async () => {
    const watermark = readFileSync("tests/fixtures/image/valid/watermark.jpg");
    const region = { x: 0.04, y: 0.11, width: 0.93, height: 0.11 };
    const meta = await sharp(watermark).metadata();
    const width = meta.width ?? 0;
    const height = meta.height ?? 0;
    const left = Math.round(region.x * width);
    const top = Math.round(region.y * height);
    const bandWidth = Math.round((region.x + region.width) * width) - left;
    const bandHeight = Math.round((region.y + region.height) * height) - top;
    const smoothedBand = await sharp(watermark)
      .extract({ left, top, width: bandWidth, height: bandHeight })
      .blur(20)
      .png()
      .toBuffer();
    const erased = await sharp(watermark)
      .composite([{ input: smoothedBand, left, top }])
      .png()
      .toBuffer();

    await expect(expectTextWatermarkRemoved(watermark, erased, region)).resolves.toBeUndefined();
    await expect(expectTextWatermarkRemoved(watermark, watermark, region)).rejects.toThrow(
      "watermark band high-frequency energy ratio",
    );
    const flat = await sharp({
      create: { width: 100, height: 100, channels: 3, background: "#808080" },
    })
      .png()
      .toBuffer();
    await expect(
      expectTextWatermarkRemoved(flat, flat, { x: 0, y: 0, width: 1, height: 1 }),
    ).rejects.toThrow("no measurable text edges");
    const wholeImageBlur = await sharp(watermark).blur(20).png().toBuffer();
    await expect(expectTextWatermarkRemoved(watermark, wholeImageBlur, region)).rejects.toThrow(
      "below the watermark band changed",
    );
  });

  it("requires product photo finish to crop below the input and show backdrop plus subject", async () => {
    const input = await sharp({
      create: { width: 100, height: 100, channels: 3, background: "#808080" },
    })
      .png()
      .toBuffer();
    const subject = await sharp({
      create: { width: 30, height: 30, channels: 3, background: "#2040c0" },
    })
      .png()
      .toBuffer();
    const finished = await sharp({
      create: { width: 60, height: 60, channels: 3, background: "#ff0000" },
    })
      .composite([{ input: subject, left: 15, top: 15 }])
      .png()
      .toBuffer();

    await expect(expectProductPhotoFinished(input, finished)).resolves.toBeUndefined();
    await expect(expectProductPhotoFinished(input, input)).rejects.toThrow("was not cropped");
    const noBackdrop = await sharp({
      create: { width: 60, height: 60, channels: 3, background: "#2040c0" },
    })
      .png()
      .toBuffer();
    await expect(expectProductPhotoFinished(input, noBackdrop)).rejects.toThrow(
      "red backdrop covers only",
    );
    const allRed = await sharp({
      create: { width: 60, height: 60, channels: 3, background: "#ff0000" },
    })
      .png()
      .toBuffer();
    await expect(expectProductPhotoFinished(input, allRed)).rejects.toThrow(
      "leaving too little subject",
    );
  });

  it("requires one short caption sentence that names the fixture's subject", () => {
    const terms = ["man", "person", "suit", "tie", "glasses"];
    expect(() =>
      expectAltTextCaption("A man wearing glasses and a suit and tie.\n", terms),
    ).not.toThrow();
    expect(() => expectAltTextCaption("A bowl of fruit on a wooden table.", terms)).toThrow(
      "recognized 0/5",
    );
    expect(() => expectAltTextCaption("A man in a suit", terms)).toThrow("sentence punctuation");
    expect(() => expectAltTextCaption("A man in a suit.\n\nSecond line.", terms)).toThrow(
      "single line",
    );
  });

  describe.skipIf(!ffmpegAvailable())("media output oracles", () => {
    it("requires video upscaling to scale dimensions and keep fps, duration, audio", async () => {
      const dir = await mkdtemp(join(tmpdir(), "video-oracle-test-"));
      try {
        const input = readFileSync("tests/fixtures/video/formats/tiny.mp4");
        const inputPath = join(dir, "input.mp4");
        const outputPath = join(dir, "output.mp4");
        await writeFile(inputPath, input);
        await runFfmpeg([
          "-y",
          "-i",
          inputPath,
          "-vf",
          "scale=128:128",
          "-c:v",
          "libx264",
          "-preset",
          "ultrafast",
          "-c:a",
          "copy",
          outputPath,
        ]);
        const upscaled = readFileSync(outputPath);

        await expect(expectVideoUpscaled(input, upscaled, 2)).resolves.toBeUndefined();
        await expect(expectVideoUpscaled(input, input, 2)).rejects.toThrow("expected 128x128");
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    }, 30_000);

    it("requires every named stem and matching audio in the separation archive", async () => {
      const wav = readFileSync("tests/fixtures/audio/formats/tiny.wav");
      const archive = new AdmZip();
      archive.addFile("tiny_vocals.wav", wav);
      archive.addFile("tiny_accompaniment.wav", wav);

      await expect(
        expectStemSeparationArchive(wav, archive.toBuffer(), {
          base: "tiny",
          format: "wav",
          mode: "two-stem",
        }),
      ).resolves.toBeUndefined();

      const missing = new AdmZip();
      missing.addFile("tiny_vocals.wav", wav);
      await expect(
        expectStemSeparationArchive(wav, missing.toBuffer(), {
          base: "tiny",
          format: "wav",
          mode: "two-stem",
        }),
      ).rejects.toThrow("archive entries");

      const emptyStem = new AdmZip();
      emptyStem.addFile("tiny_vocals.wav", Buffer.from("x"));
      emptyStem.addFile("tiny_accompaniment.wav", wav);
      await expect(
        expectStemSeparationArchive(wav, emptyStem.toBuffer(), {
          base: "tiny",
          format: "wav",
          mode: "two-stem",
        }),
      ).rejects.toThrow("is only 1 bytes");
    });
  });
});
