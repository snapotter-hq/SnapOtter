import type { Point, Rect, STAMP_PRESETS } from "@snapotter/shared";
import type { PlacedBox } from "./placement";
import { uprightBoxAt, uprightBoxFromDrag } from "./placement";

type StampPreset = (typeof STAMP_PRESETS)[number];

/** What the stamp tool places next. "date" and "initials" are quick stamps that make other objects. */
export type StampChoice =
  | { kind: "preset"; name: StampPreset }
  | { kind: "text"; text: string; color: string }
  | { kind: "image"; assetId: string; width: number; height: number; name: string }
  | { kind: "date" }
  | { kind: "initials" };

export const STAMP_CHOICE_OPTION = "stampChoice";
export const DEFAULT_STAMP_CHOICE: StampChoice = { kind: "preset", name: "Approved" };
export const STAMP_TEXT_COLORS = ["#dc2626", "#16a34a", "#1d4ed8", "#000000", "#ea580c"];
export const DEFAULT_STAMP_TEXT_COLOR = STAMP_TEXT_COLORS[0];

/**
 * The artwork of each preset: the stamp's own English wording, which the saved
 * file carries whatever the interface language, split where PyMuPDF breaks it.
 */
export const STAMP_ARTWORK: Record<StampPreset, readonly string[]> = {
  Approved: ["APPROVED"],
  AsIs: ["AS IS"],
  Confidential: ["CONFIDENTIAL"],
  Departmental: ["DEPARTMENTAL"],
  Draft: ["DRAFT"],
  Experimental: ["EXPERIMENTAL"],
  Expired: ["EXPIRED"],
  Final: ["FINAL"],
  ForComment: ["FOR COMMENT"],
  ForPublicRelease: ["FOR PUBLIC", "RELEASE"],
  NotApproved: ["NOT APPROVED"],
  NotForPublicRelease: ["NOT FOR", "PUBLIC RELEASE"],
  Sold: ["SOLD"],
  TopSecret: ["TOP SECRET"],
};

/** PyMuPDF draws every preset in an aspect of 190 x 50 and fits the box to it. */
export const PRESET_STAMP_SIZE = { width: 190, height: 50 } as const;
export const PRESET_STAMP_COLOR = "#ff0000";
const IMAGE_STAMP_WIDTH = 120;
const TEXT_STAMP_HEIGHT = 44;

export function stampChoice(toolOptions: Readonly<Record<string, unknown>>): StampChoice {
  const saved = toolOptions[STAMP_CHOICE_OPTION] as StampChoice | undefined;
  return saved?.kind ? saved : DEFAULT_STAMP_CHOICE;
}

/** Default size, as the reader sees it, of a stamp a click places. */
export function defaultStampSize(choice: StampChoice): { width: number; height: number } {
  switch (choice.kind) {
    case "preset":
      return PRESET_STAMP_SIZE;
    case "text":
      return {
        width: Math.min(400, Math.max(96, choice.text.trim().length * 17 + 28)),
        height: TEXT_STAMP_HEIGHT,
      };
    case "image":
      return {
        width: IMAGE_STAMP_WIDTH,
        height: (IMAGE_STAMP_WIDTH * choice.height) / Math.max(choice.width, 1),
      };
    default:
      return PRESET_STAMP_SIZE;
  }
}

/**
 * The box (and the rotation that keeps it upright on a turned page) of a
 * stamp: a click centres the default size, a drag outlines it. Presets keep
 * their aspect when dragged, as PyMuPDF fits them anyway.
 */
export function stampBox(
  choice: StampChoice,
  gesture: { start: Point; end: Point; sized: boolean },
  pageRotate: number,
  page: Rect,
): PlacedBox {
  if (!gesture.sized) {
    return uprightBoxAt(gesture.start, defaultStampSize(choice), pageRotate, page, "center");
  }
  return uprightBoxFromDrag(gesture.start, gesture.end, pageRotate);
}

/** Today's date as a short, locale-formatted line. */
export function dateStampText(now: Date, locale: string): string {
  try {
    return new Intl.DateTimeFormat(locale, { dateStyle: "medium" }).format(now);
  } catch {
    return new Intl.DateTimeFormat("en", { dateStyle: "medium" }).format(now);
  }
}

/** A box for one line of text at `size` points, with a little padding. */
export function textLineSize(text: string, size: number): { width: number; height: number } {
  const chars = Array.from(text).length;
  return { width: Math.ceil(chars * size * 0.62 + 12), height: Math.ceil(size * 1.2 + 8) };
}
