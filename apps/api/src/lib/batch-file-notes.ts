import { FILE_NOTES_ALL_FILES } from "@snapotter/shared";

/**
 * What a batch reports per file, so it can say what a single run says (#1292):
 * compress's `resizedTo` when it scaled an image down to fit, the
 * target-size verdict (`targetKb`, `targetMet`) from compress and compress-pdf,
 * and image-enhancement's `deepEnhanceSkipped` when Deep Enhance didn't run
 * (#1303).
 */
export interface BatchFileNotes {
  resizedTo?: { width: number; height: number };
  /** Compress kept fewer frames of an animated PNG to fit (#5930). */
  frames?: { kept: number; original: number };
  targetKb?: number;
  targetMet?: boolean;
  deepEnhanceSkipped?: DeepEnhanceSkipReason;
  /** Chart Maker left rows out because their value wasn't a number (#2060). */
  chartRows?: { charted: number; skipped: number };
  /** PDF to Text pages whose text layer didn't read as text (#954). */
  unreadablePages?: { count: number; total: number };
  /** PDF to Text pages that read, but also hold text in a font that didn't (#4947). */
  partlyUnreadablePages?: { count: number; total: number };
  /**
   * Non-fatal notices the tool attached to this result (#5699), such as a
   * conversion that refused to fetch remote resources. Bounded on the way into
   * the note: it shares X-File-Notes with every other file (#5704).
   */
  warnings?: string[];
}

/**
 * A single refusal notice can name five URLs (doc_html_pdf.py), so one entry is
 * already long. X-File-Notes travels in a response header, where a batch of
 * such notes has less room than the files themselves: keep each entry short
 * and a single file's list finite.
 */
const MAX_FILE_WARNINGS = 3;
const MAX_WARNING_CHARS = 240;
const TRUNCATED_WARNING_SUFFIX = "...";

function pickWarnings(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const warnings: string[] = [];
  for (const entry of value) {
    if (typeof entry !== "string" || entry.trim() === "") continue;
    warnings.push(
      entry.length > MAX_WARNING_CHARS
        ? `${entry.slice(0, MAX_WARNING_CHARS - TRUNCATED_WARNING_SUFFIX.length)}${TRUNCATED_WARNING_SUFFIX}`
        : entry,
    );
    if (warnings.length === MAX_FILE_WARNINGS) break;
  }
  return warnings;
}

/** Why image-enhancement's requested Deep Enhance pass didn't run (#950). */
export type DeepEnhanceSkipReason = "failed" | "unavailable" | "animated";

const DEEP_ENHANCE_SKIP_REASONS: ReadonlySet<string> = new Set([
  "failed",
  "unavailable",
  "animated",
]);

/**
 * The note for one child's stored result, or undefined when there is nothing
 * to warn about. Only a scaled-down image, an animation that lost frames, a
 * missed target, a skipped Deep Enhance, a chart that left rows out, a PDF
 * with wholly or partly unreadable pages, or a tool's own warning (#5704)
 * gets one: every target-size result carries targetKb, and sending that for
 * every file would grow X-File-Notes with the batch until a proxy's header
 * buffer overflowed. A skipped Deep
 * Enhance often does apply to every file (the bundle isn't installed), which
 * compactFileNotes handles.
 */
export function pickBatchFileNotes(
  result: Record<string, unknown> | null | undefined,
): BatchFileNotes | undefined {
  if (!result) return undefined;
  const notes: BatchFileNotes = {};
  const resized = result.resizedTo as { width?: unknown; height?: unknown } | undefined;
  if (resized && typeof resized.width === "number" && typeof resized.height === "number") {
    notes.resizedTo = { width: resized.width, height: resized.height };
  }
  const frames = result.frames as { kept?: unknown; original?: unknown } | undefined;
  if (frames && typeof frames.kept === "number" && typeof frames.original === "number") {
    notes.frames = { kept: frames.kept, original: frames.original };
  }
  if (result.targetMet === false) notes.targetMet = false;
  const skipped = result.deepEnhanceSkipped;
  if (typeof skipped === "string" && DEEP_ENHANCE_SKIP_REASONS.has(skipped)) {
    notes.deepEnhanceSkipped = skipped as DeepEnhanceSkipReason;
  }
  const rows = result.chartRows as { charted?: unknown; skipped?: unknown } | undefined;
  if (rows && typeof rows.charted === "number" && typeof rows.skipped === "number") {
    notes.chartRows = { charted: rows.charted, skipped: rows.skipped };
  }
  const pages = result.unreadablePages as { count?: unknown; total?: unknown } | undefined;
  if (pages && typeof pages.count === "number" && typeof pages.total === "number") {
    notes.unreadablePages = { count: pages.count, total: pages.total };
  }
  const partly = result.partlyUnreadablePages as { count?: unknown; total?: unknown } | undefined;
  if (partly && typeof partly.count === "number" && typeof partly.total === "number") {
    notes.partlyUnreadablePages = { count: partly.count, total: partly.total };
  }
  const warnings = pickWarnings(result.warnings);
  if (warnings.length > 0) notes.warnings = warnings;
  if (Object.keys(notes).length === 0) return undefined;
  if (typeof result.targetKb === "number") notes.targetKb = result.targetKb;
  return notes;
}

/**
 * The note for one batch child's stored result. A pipeline child's result is
 * `{ stepsCompleted, steps }` with each step's note under `steps[k].notes`
 * (#1374), so the steps' notes are merged in order and a later step overrides
 * an earlier one's field. `targetKb` and `targetMet` move together: a later
 * step with its own target replaces the earlier verdict instead of inheriting
 * its `targetMet: false`. A met target carries no note, so a miss followed by
 * a met step with nothing else to say still reports the miss. Any other
 * child's result, including a tool whose `steps` are plain strings, is picked
 * directly.
 */
export function pickChildFileNotes(
  result: Record<string, unknown> | null | undefined,
): BatchFileNotes | undefined {
  const steps = result?.steps;
  if (!Array.isArray(steps) || !steps.some((step) => step && typeof step === "object")) {
    return pickBatchFileNotes(result);
  }
  const merged: BatchFileNotes = {};
  for (const step of steps) {
    const notes = (step as { notes?: BatchFileNotes } | null)?.notes;
    if (!notes || typeof notes !== "object") continue;
    if (notes.targetKb !== undefined) {
      delete merged.targetKb;
      delete merged.targetMet;
    }
    Object.assign(merged, notes);
  }
  return Object.keys(merged).length > 0 ? merged : undefined;
}

/**
 * The X-File-Notes map as sent in the header: a single FILE_NOTES_ALL_FILES
 * entry when every file with a result carries the same note, otherwise the
 * per-file map with its warnings bounded. A batch of 500 files the bundle
 * can't deep-enhance would otherwise send 500 identical notes (about 35 KB
 * once URL-encoded) and trip a proxy's header limit. The durable row keeps the
 * full map.
 *
 * Compaction only helps when the notes match, and a refusal notice names its
 * own URLs, so per-file warnings differ. Every entry is already truncated and
 * a file keeps at most MAX_FILE_WARNINGS of them (#5704); if even that overflows
 * the header, the warnings are left out rather than break the response.
 */
export function compactFileNotes(
  fileNotes: Record<string, BatchFileNotes>,
  fileResults: Record<string, string>,
): Record<string, BatchFileNotes> {
  const keys = Object.keys(fileResults);
  if (keys.length >= 2) {
    const first = fileNotes[keys[0]];
    if (first) {
      const shape = JSON.stringify(first);
      if (keys.every((key) => JSON.stringify(fileNotes[key]) === shape)) {
        return { [FILE_NOTES_ALL_FILES]: first };
      }
    }
  }
  return dropWarningsWhenOverBudget(fileNotes);
}

/**
 * Budget for the JSON that becomes X-File-Notes, leaving room for the URL
 * encoding the route applies. Other note fields are small and fixed, so
 * warnings are the only part that grows with the batch.
 */
const MAX_FILE_NOTES_HEADER_CHARS = 6_000;

function dropWarningsWhenOverBudget(
  fileNotes: Record<string, BatchFileNotes>,
): Record<string, BatchFileNotes> {
  if (JSON.stringify(fileNotes).length <= MAX_FILE_NOTES_HEADER_CHARS) return fileNotes;
  let stripped: Record<string, BatchFileNotes> | null = null;
  for (const [key, note] of Object.entries(fileNotes)) {
    if (!note.warnings) continue;
    stripped ??= { ...fileNotes };
    const rest = { ...note };
    delete rest.warnings;
    if (Object.keys(rest).length > 0) stripped[key] = rest;
    else delete stripped[key];
  }
  return stripped ?? fileNotes;
}
