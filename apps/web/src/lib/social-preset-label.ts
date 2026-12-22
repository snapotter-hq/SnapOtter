import type { SocialMediaPreset, TranslationKeys } from "@snapotter/shared";

type PresetKey = keyof TranslationKeys["toolSettings"]["socialPresets"];

const PRESET_NAME_KEYS: Record<string, PresetKey> = {
  "Post (Square)": "postSquare",
  "Story / Reel": "storyReel",
  "Profile Picture": "profilePicture",
  "Landscape Post": "landscapePost",
  "Portrait Post": "portraitPost",
  "Post Image": "postImage",
  Header: "header",
  "Cover Photo": "coverPhoto",
  "Event Cover": "eventCover",
  Thumbnail: "thumbnail",
  "Channel Banner": "channelBanner",
  Banner: "banner",
  "Video Cover": "videoCover",
  Pin: "pin",
};

export function socialPresetLabel(
  t: TranslationKeys,
  preset: Pick<SocialMediaPreset, "name">,
): string {
  const key = PRESET_NAME_KEYS[preset.name];
  return key ? t.toolSettings.socialPresets[key] : preset.name;
}
