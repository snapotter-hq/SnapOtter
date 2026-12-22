import type { EditObject } from "@snapotter/shared";
import { NOTE_ICON_SIZE } from "@/lib/pdf-editor/hit-test";
import type { NoteIcon } from "@/lib/pdf-editor/markup";
import type { ObjectRendererProps } from "./registry";

type Note = Extract<EditObject, { type: "note" }>;

const S = NOTE_ICON_SIZE;

/** The glyph inside each icon, drawn on a 16 pt box. */
const GLYPHS: Record<NoteIcon, string> = {
  Comment: "M4 5.5h8M4 8h6",
  Note: "M4.5 4.5h7M4.5 7h7M4.5 9.5h5",
  Help: "M6 6a2 2 0 1 1 2.6 1.9c-.4.2-.6.5-.6 1V10M8 12v.2",
  Insert: "M4.5 11 8 5l3.5 6",
  Key: "M6.5 9.5a2 2 0 1 1 1.4-1.4L12 12M10.5 10.5l1-1",
  NewParagraph: "M8 4v8M10.5 4v8M10.5 4H7.5a2 2 0 0 0 0 4h1M4 12l2-2",
  Paragraph: "M8 4v8M10.5 4v8M10.5 4H7.5a2 2 0 0 0 0 4h1",
};

/** The outline every icon shares: a speech bubble, as PDF readers draw a sticky note. */
const BUBBLE =
  "M2 1.5h12a1 1 0 0 1 1 1v8.5a1 1 0 0 1-1 1H7.5L4 15v-3H2a1 1 0 0 1-1-1V2.5a1 1 0 0 1 1-1Z";

/**
 * A sticky note icon at its point. PDF readers keep note icons upright
 * (NoZoom, NoRotate), so the icon turns back against the page rotation.
 */
export function NoteObject({ object, geometry }: ObjectRendererProps) {
  const note = object as Note;
  const icon = (note.icon ?? "Comment") as NoteIcon;
  const turn = -geometry.rotation;
  return (
    <svg
      aria-hidden="true"
      data-testid="pe-note"
      data-icon={icon}
      data-pe-comment-anchor={note.id}
      className="pointer-events-none absolute overflow-visible"
      style={{ left: note.point.x, top: note.point.y }}
      width={S}
      height={S}
      viewBox={`0 0 ${S} ${S}`}
    >
      <g transform={turn ? `rotate(${turn} ${S / 2} ${S / 2})` : undefined}>
        <path d={BUBBLE} fill={note.color} stroke="rgb(0 0 0 / 0.55)" strokeWidth={0.75} />
        <path
          d={GLYPHS[icon] ?? GLYPHS.Comment}
          fill="none"
          stroke="rgb(0 0 0 / 0.7)"
          strokeWidth={1}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </g>
    </svg>
  );
}
