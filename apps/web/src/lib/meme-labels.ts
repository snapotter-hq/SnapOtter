import type { TranslationKeys } from "@snapotter/shared";
import { CATEGORIES, type TextLayout } from "@/stores/meme-store";

type MemeKey = keyof TranslationKeys["toolSettings"]["meme-generator"];

const CATEGORY_KEYS: Record<string, MemeKey> = {
  all: "categoryAll",
  reaction: "categoryReaction",
  comparison: "categoryComparison",
  opinion: "categoryOpinion",
  animals: "categoryAnimals",
  classic: "categoryClassic",
};

const LAYOUT_KEYS: Record<TextLayout, { label: MemeKey; hint: MemeKey }> = {
  "top-bottom": { label: "layoutTopBottom", hint: "layoutTopBottomHint" },
  "top-only": { label: "layoutTopOnly", hint: "layoutTopOnlyHint" },
  "bottom-only": { label: "layoutBottomOnly", hint: "layoutBottomOnlyHint" },
  center: { label: "layoutCenter", hint: "layoutCenterHint" },
  "side-by-side": { label: "layoutSideBySide", hint: "layoutSideBySideHint" },
};

const BOX_TEXT_KEYS: Record<string, MemeKey> = {
  "Top text": "boxTop",
  "Bottom text": "boxBottom",
  "Center text": "boxCenter",
  "Left text": "boxLeft",
  "Right text": "boxRight",
};

export function memeCategoryLabel(t: TranslationKeys, id: string): string {
  const key = CATEGORY_KEYS[id];
  return key
    ? t.toolSettings["meme-generator"][key]
    : (CATEGORIES.find((category) => category.id === id)?.label ?? id);
}

export function memeLayoutLabel(t: TranslationKeys, layout: TextLayout): string {
  return t.toolSettings["meme-generator"][LAYOUT_KEYS[layout].label];
}

export function memeLayoutHint(t: TranslationKeys, layout: TextLayout): string {
  return t.toolSettings["meme-generator"][LAYOUT_KEYS[layout].hint];
}

/** Placeholder for an empty text box. Only the generic ones translate; a template's own joke stays. */
export function memeBoxText(t: TranslationKeys, box: { id: string; defaultText?: string }): string {
  const key = box.defaultText && BOX_TEXT_KEYS[box.defaultText];
  return key ? t.toolSettings["meme-generator"][key] : box.defaultText || box.id;
}
