/**
 * Request shaping for multi-input tools.
 *
 * `SECONDARY_INPUTS` says which extra part each route needs and whether it is
 * the same kind of file as the primary. `SECONDARY_ONLY` names declared formats
 * that are meaningful on the secondary field and never as the primary: feeding
 * an audio file to a video-replace route as its primary input is a harness
 * mistake, not a product refusal (#5415).
 *
 * Kept out of api-sweep.mts so the tables can be unit-tested against the live
 * tool contract without starting the sweep.
 */

export interface SecondarySpec {
  field: string;
  ext?: string;
  modality?: string;
  sameAsPrimary?: boolean;
  /** Repeat count when the route takes N files under one field name. */
  copies?: number;
}

export const SECONDARY_INPUTS: Record<string, SecondarySpec[]> = {
  "watermark-image": [{ field: "watermark", ext: ".png", modality: "image" }],
  compose: [{ field: "overlay", ext: ".png", modality: "image" }],
  // erase-object needs a mask image as a discrete second file; without it the
  // route refuses with 400. The worker resizes the mask to the image, so any
  // valid PNG works.
  "erase-object": [{ field: "mask", ext: ".png", modality: "image" }],
  compare: [{ field: "file", sameAsPrimary: true }],
  "find-duplicates": [{ field: "file", sameAsPrimary: true }],
  collage: [{ field: "file", sameAsPrimary: true }],
  stitch: [{ field: "file", sameAsPrimary: true }],
  "sprite-sheet": [{ field: "file", sameAsPrimary: true }],
  "images-to-video": [{ field: "file", sameAsPrimary: true, copies: 2 }],
  "merge-videos": [{ field: "file", sameAsPrimary: true }],
  "merge-audio": [{ field: "file", sameAsPrimary: true }],
  "merge-pdf": [{ field: "file", sameAsPrimary: true }],
  "merge-csvs": [{ field: "file", sameAsPrimary: true }],
  // merge-text is the same shape as merge-csvs: two or more files under `file`.
  // Without an entry the canonical and formats lanes sent one file, which the
  // route correctly refuses with "needs at least 2 files" (#5415).
  "merge-text": [{ field: "file", sameAsPrimary: true }],
  "image-to-pdf": [{ field: "file", sameAsPrimary: true }],
  "bulk-rename": [{ field: "file", sameAsPrimary: true }],
  "create-zip": [{ field: "file", sameAsPrimary: true }],
  "replace-audio": [{ field: "file", ext: ".mp3", modality: "audio" }],
  "burn-subtitles": [{ field: "file", ext: ".srt", modality: "document" }],
  "embed-subtitles": [{ field: "file", ext: ".srt", modality: "document" }],
  "sign-pdf": [{ field: "sig0", ext: ".png", modality: "image" }],
};

/** Formats a multi-input tool only accepts on its SECONDARY field. */
export const SECONDARY_ONLY: Record<string, RegExp> = {
  // `.aif` is the alias the fixture index resolves to `.aiff`, so it must be
  // listed too or the formats lane feeds a short audio file to the video
  // primary and records the correct "no video track" as a failure (#5415).
  "replace-audio": /\.(mp3|wav|flac|aac|m4a|ogg|opus|wma|aiff|aif|amr|ac3)$/,
  "burn-subtitles": /\.(srt|vtt|ass)$/,
  "embed-subtitles": /\.(srt|vtt|ass)$/,
};
