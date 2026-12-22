import type { EditObject } from "@snapotter/shared";
import { catmullRomPath } from "@/lib/pdf-editor/draw";
import type { ObjectRendererProps } from "./registry";

type Ink = Extract<EditObject, { type: "ink" }>;

/** Freehand strokes, smoothed through their points as one path so overlaps do not darken. */
export function InkObject({ object }: ObjectRendererProps) {
  const ink = object as Ink;
  if (ink.strokes.length === 0) return null;
  return (
    <svg
      aria-hidden="true"
      data-testid="pe-ink"
      className="pointer-events-none absolute overflow-visible"
      style={{ left: 0, top: 0 }}
      width={1}
      height={1}
    >
      <path
        data-pe-comment-anchor={ink.id}
        d={ink.strokes.map(catmullRomPath).join("")}
        fill="none"
        stroke={ink.color}
        strokeWidth={ink.width}
        strokeOpacity={ink.opacity}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
