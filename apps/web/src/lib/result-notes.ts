import type { ResultNotes } from "@/stores/file-store";

/**
 * The per-file notes a result carries beyond the file itself (#1292): compress's
 * resizedTo and dropped APNG frames (#5930), the target-size verdict from
 * compress and compress-pdf, Image Enhancement's skipped Deep Enhance (#1303),
 * and the tool's own non-fatal warnings (#5699). Takes a single run's result or one entry of a batch's
 * fileNotes map; anything else in the object is ignored, and malformed fields
 * are dropped rather than trusted.
 */
export function pickResultNotes(source: unknown): ResultNotes | null {
  if (!source || typeof source !== "object") return null;
  const raw = source as Record<string, unknown>;
  const notes: ResultNotes = {};
  const resized = raw.resizedTo as { width?: unknown; height?: unknown } | undefined;
  if (resized && typeof resized.width === "number" && typeof resized.height === "number") {
    notes.resizedTo = { width: resized.width, height: resized.height };
  }
  const frames = raw.frames as { kept?: unknown; original?: unknown } | undefined;
  if (frames && typeof frames.kept === "number" && typeof frames.original === "number") {
    notes.frames = { kept: frames.kept, original: frames.original };
  }
  if (typeof raw.targetKb === "number") notes.targetKb = raw.targetKb;
  if (typeof raw.targetMet === "boolean") notes.targetMet = raw.targetMet;
  if (typeof raw.minSizeKb === "number") notes.minSizeKb = raw.minSizeKb;
  if (raw.minSizeAlreadyAbove === true) notes.minSizeAlreadyAbove = true;
  if (raw.minSizePadded === true) notes.minSizePadded = true;
  const upscaled = raw.minSizeUpscaledTo as { width?: unknown; height?: unknown } | undefined;
  if (upscaled && typeof upscaled.width === "number" && typeof upscaled.height === "number") {
    notes.minSizeUpscaledTo = { width: upscaled.width, height: upscaled.height };
  }
  const skipped = raw.deepEnhanceSkipped;
  if (skipped === "failed" || skipped === "unavailable" || skipped === "animated") {
    notes.deepEnhanceSkipped = skipped;
  }
  const rows = raw.chartRows as { charted?: unknown; skipped?: unknown } | undefined;
  if (rows && typeof rows.charted === "number" && typeof rows.skipped === "number") {
    notes.chartRows = { charted: rows.charted, skipped: rows.skipped };
  }
  const pages = raw.unreadablePages as { count?: unknown; total?: unknown } | undefined;
  if (pages && typeof pages.count === "number" && typeof pages.total === "number") {
    notes.unreadablePages = { count: pages.count, total: pages.total };
  }
  const partly = raw.partlyUnreadablePages as { count?: unknown; total?: unknown } | undefined;
  if (partly && typeof partly.count === "number" && typeof partly.total === "number") {
    notes.partlyUnreadablePages = { count: partly.count, total: partly.total };
  }
  const scanned = raw.scannedPages as { count?: unknown; total?: unknown } | undefined;
  if (scanned && typeof scanned.count === "number" && typeof scanned.total === "number") {
    notes.scannedPages = { count: scanned.count, total: scanned.total };
  }
  const warnings = Array.isArray(raw.warnings)
    ? raw.warnings.filter((w): w is string => typeof w === "string" && w.trim() !== "")
    : [];
  if (warnings.length > 0) notes.warnings = warnings;
  return Object.keys(notes).length > 0 ? notes : null;
}

/**
 * The notes of a single-file pipeline result, whose steps each carry their own
 * under `steps[k].notes` (#4542). Merged in order the way the server merges a
 * pipeline batch child's (pickChildFileNotes, #1374): a later step overrides an
 * earlier one's field, and a later target verdict replaces the earlier one
 * whole, so a met target doesn't inherit an earlier `targetMet: false`.
 */
export function pickPipelineResultNotes(result: unknown): ResultNotes | null {
  const steps = (result as { steps?: unknown } | null)?.steps;
  if (!Array.isArray(steps)) return null;
  let merged: ResultNotes = {};
  for (const step of steps) {
    const notes = pickResultNotes((step as { notes?: unknown } | null)?.notes);
    if (!notes) continue;
    if (notes.targetKb !== undefined) {
      const { targetKb: _kb, targetMet: _met, ...rest } = merged;
      merged = rest;
    }
    Object.assign(merged, notes);
  }
  return Object.keys(merged).length > 0 ? merged : null;
}

/** A batch's notes map, or an empty one when the value isn't a plain object. */
export function asNotesMap(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/**
 * Decode the batch route's X-File-Notes header. A missing header (a server
 * from before #1292) is no notes. Anything that doesn't decode to an object is
 * logged and treated as no notes, so the results still settle.
 */
export function parseFileNotesHeader(header: string | null): Record<string, unknown> {
  if (header == null) return {};
  try {
    const parsed: unknown = JSON.parse(decodeURIComponent(header));
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    console.warn("Ignoring X-File-Notes that isn't an object", parsed);
  } catch (err) {
    console.warn("Ignoring unparseable X-File-Notes", err);
  }
  return {};
}

/**
 * A result worth flagging: scaled down to fit, short of frames to fit (#5930),
 * or short of its size target.
 */
export function hasResultWarning(notes: ResultNotes | null | undefined): boolean {
  return notes?.resizedTo != null || notes?.frames != null || notes?.targetMet === false;
}

/** The a11y line that names a flagged result's warning. */
export function resultWarningKey(
  notes: ResultNotes | null | undefined,
): "resultMissedTarget" | "resultResizedToFit" | "resultFramesDropped" {
  if (notes?.targetMet === false) return "resultMissedTarget";
  return notes?.resizedTo == null && notes?.frames != null
    ? "resultFramesDropped"
    : "resultResizedToFit";
}
