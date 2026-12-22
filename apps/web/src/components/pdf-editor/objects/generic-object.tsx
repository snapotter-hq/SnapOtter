import { objectShape } from "@/lib/pdf-editor/hit-test";
import type { ObjectRendererProps } from "./registry";
import { shapePath, shapeStrokeWidth } from "./shape-path";

/**
 * Stand-in for a type without its own renderer: the object's outline, so it
 * can be found, selected and moved before its real look exists.
 */
export function GenericObject({ object, geometry }: ObjectRendererProps) {
  const shape = objectShape(object);
  if (!shape) return null;
  const { d, area } = shapePath(shape);
  const hairline = 1 / geometry.scale;
  const line = shapeStrokeWidth(shape);
  return (
    <svg
      aria-hidden="true"
      className="pointer-events-none absolute overflow-visible"
      style={{ left: 0, top: 0 }}
      width={1}
      height={1}
    >
      <path
        d={d}
        fill={area ? "rgb(100 116 139 / 0.08)" : "none"}
        stroke="rgb(100 116 139)"
        strokeWidth={line > 0 ? line : hairline}
        strokeDasharray={line > 0 ? undefined : `${4 * hairline} ${2 * hairline}`}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
