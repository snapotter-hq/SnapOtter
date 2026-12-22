import type { AnnotMeta, EditObject } from "@snapotter/shared";
import type { PageQuads } from "./text-selection";

export type MarkupSubtype = Extract<EditObject, { type: "markup" }>["subtype"];
export type MarkupObject = Extract<EditObject, { type: "markup" }>;

export const MARKUP_SUBTYPES: readonly MarkupSubtype[] = [
  "highlight",
  "underline",
  "strikeout",
  "squiggly",
];

export function isMarkupSubtype(value: string): value is MarkupSubtype {
  return (MARKUP_SUBTYPES as readonly string[]).includes(value);
}

/** Yellow, green, blue, pink, red: the usual reviewer pens. */
export const MARKUP_COLOR_PRESETS = ["#ffd400", "#4ade80", "#3b82f6", "#f472b6", "#ef4444"];

export interface MarkupStyle {
  color: string;
  opacity: number;
}

const DEFAULT_STYLES: Record<MarkupSubtype, MarkupStyle> = {
  highlight: { color: "#ffd400", opacity: 1 },
  underline: { color: "#3b82f6", opacity: 1 },
  strikeout: { color: "#ef4444", opacity: 1 },
  squiggly: { color: "#ef4444", opacity: 1 },
};

/** Tool option key holding the last style used for a subtype. */
export function markupStyleKey(subtype: MarkupSubtype): string {
  return `markupStyle:${subtype}`;
}

export function markupStyle(
  toolOptions: Readonly<Record<string, unknown>>,
  subtype: MarkupSubtype,
): MarkupStyle {
  const saved = toolOptions[markupStyleKey(subtype)] as Partial<MarkupStyle> | undefined;
  return { ...DEFAULT_STYLES[subtype], ...saved };
}

/** One markup object per page of the selection. */
export function markupObjects(
  selection: readonly PageQuads[],
  subtype: MarkupSubtype,
  style: MarkupStyle,
  newId: () => string,
  meta?: AnnotMeta,
): MarkupObject[] {
  return selection.map(({ pageId, quads }) => ({
    id: newId(),
    pageId,
    type: "markup",
    subtype,
    quads,
    color: style.color,
    opacity: style.opacity,
    ...(meta ? { meta } : {}),
  }));
}

/** Note icons the server can draw (PyMuPDF's Text annotation icons). */
export const NOTE_ICONS = [
  "Comment",
  "Note",
  "Help",
  "Insert",
  "Key",
  "NewParagraph",
  "Paragraph",
] as const;
export type NoteIcon = (typeof NOTE_ICONS)[number];

export const NOTE_COLOR_PRESETS = ["#ffd400", "#4ade80", "#3b82f6", "#f472b6", "#ef4444"];
export const NOTE_STYLE_KEY = "noteStyle";

export interface NoteStyle {
  color: string;
  icon: NoteIcon;
}

export function noteStyle(toolOptions: Readonly<Record<string, unknown>>): NoteStyle {
  const saved = toolOptions[NOTE_STYLE_KEY] as Partial<NoteStyle> | undefined;
  return { color: "#ffd400", icon: "Comment", ...saved };
}

type Quad = MarkupObject["quads"][number];
interface Vec {
  x: number;
  y: number;
}

/** A point of a quad by its own coordinates: t along the text, s down from the top edge. */
function at(q: Quad, t: number, s: number): Vec {
  const ux = q[1].x - q[0].x;
  const uy = q[1].y - q[0].y;
  const vx = q[2].x - q[0].x;
  const vy = q[2].y - q[0].y;
  return { x: q[0].x + t * ux + s * vx, y: q[0].y + t * uy + s * vy };
}

export function quadHeight(q: Quad): number {
  return Math.hypot(q[2].x - q[0].x, q[2].y - q[0].y);
}

export function quadLength(q: Quad): number {
  return Math.hypot(q[1].x - q[0].x, q[1].y - q[0].y);
}

/** Line width of an underline, strikeout or squiggle on a line of this height. */
export function markupLineWidth(q: Quad): number {
  return Math.max(0.5, quadHeight(q) / 14);
}

const f = (n: number) => Math.round(n * 1000) / 1000;
const move = (p: Vec) => `M${f(p.x)} ${f(p.y)}`;
const line = (p: Vec) => `L${f(p.x)} ${f(p.y)}`;

/**
 * SVG path data, in U-space, for the line a markup draws on one quad: the
 * underline along the bottom edge, the strikeout through the middle, the
 * squiggle as a zigzag wave above the bottom edge. Highlights fill the quad
 * and have no line (empty string).
 */
export function markupLinePath(q: Quad, subtype: MarkupSubtype): string {
  const h = quadHeight(q);
  const length = quadLength(q);
  if (h <= 0 || length <= 0 || subtype === "highlight") return "";
  const inset = markupLineWidth(q) / 2 / h;
  if (subtype === "underline") return move(at(q, 0, 1 - inset)) + line(at(q, 1, 1 - inset));
  if (subtype === "strikeout") return move(at(q, 0, 0.55)) + line(at(q, 1, 0.55));
  // In fractions of the line height.
  const amplitude = 1 / 12;
  const base = 1 - inset - amplitude;
  const waves = Math.max(1, Math.round(length / (h / 3)));
  let d = move(at(q, 0, base + amplitude));
  for (let i = 1; i <= waves * 2; i++) {
    d += line(at(q, i / (waves * 2), base + (i % 2 === 0 ? amplitude : -amplitude)));
  }
  return d;
}
