// @vitest-environment node
import {
  isSocialMediaPresetId,
  SOCIAL_MEDIA_PRESET_BY_ID,
  SOCIAL_MEDIA_PRESETS,
} from "@snapotter/shared";
import { describe, expect, it } from "vitest";

describe("SOCIAL_MEDIA_PRESETS", () => {
  it("keeps a stable, unique id on every preset", () => {
    const ids = SOCIAL_MEDIA_PRESETS.map((preset) => preset.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
  });

  it("gives every preset a positive pixel canvas", () => {
    for (const preset of SOCIAL_MEDIA_PRESETS) {
      expect(preset.width, preset.id).toBeGreaterThan(0);
      expect(preset.height, preset.id).toBeGreaterThan(0);
      expect(Number.isInteger(preset.width), preset.id).toBe(true);
      expect(Number.isInteger(preset.height), preset.id).toBe(true);
    }
  });

  it("maps every preset id to its own row", () => {
    for (const preset of SOCIAL_MEDIA_PRESETS) {
      expect(SOCIAL_MEDIA_PRESET_BY_ID[preset.id]).toBe(preset);
    }
    expect(SOCIAL_MEDIA_PRESET_BY_ID["not-a-preset"]).toBeUndefined();
  });

  it("carries the canvases issue #1071 names", () => {
    expect(SOCIAL_MEDIA_PRESET_BY_ID["instagram-post-square"]).toMatchObject({
      width: 1080,
      height: 1080,
    });
    expect(SOCIAL_MEDIA_PRESET_BY_ID["instagram-portrait-post"]).toMatchObject({
      width: 1080,
      height: 1350,
    });
    expect(SOCIAL_MEDIA_PRESET_BY_ID["instagram-story"]).toMatchObject({
      width: 1080,
      height: 1920,
    });
    expect(SOCIAL_MEDIA_PRESET_BY_ID["youtube-thumbnail"]).toMatchObject({
      width: 1280,
      height: 720,
    });
    expect(SOCIAL_MEDIA_PRESET_BY_ID["linkedin-banner"]).toMatchObject({
      width: 1584,
      height: 396,
    });
    expect(SOCIAL_MEDIA_PRESET_BY_ID["x-header"]).toMatchObject({ width: 1500, height: 500 });
  });

  it("recognises only ids in the table", () => {
    expect(isSocialMediaPresetId("instagram-story")).toBe(true);
    expect(isSocialMediaPresetId("Instagram-Story")).toBe(false);
    expect(isSocialMediaPresetId("not-a-preset")).toBe(false);
    expect(isSocialMediaPresetId("")).toBe(false);
  });
});
