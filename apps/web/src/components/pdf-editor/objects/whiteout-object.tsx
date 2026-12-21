import type { EditObject } from "@snapotter/shared";
import type { ObjectRendererProps } from "./registry";

type Whiteout = Extract<EditObject, { type: "whiteout" }>;

/** A filled box covering what is under it, as the server paints it. */
export function WhiteoutObject({ object }: ObjectRendererProps) {
  const { rect, color } = object as Whiteout;
  return (
    <div
      aria-hidden="true"
      data-testid="pe-whiteout"
      className="pointer-events-none absolute"
      style={{
        left: rect.x0,
        top: rect.y0,
        width: rect.x1 - rect.x0,
        height: rect.y1 - rect.y0,
        background: color,
      }}
    />
  );
}
