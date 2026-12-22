import { type EditObject, formatMeasureLabel } from "@snapotter/shared";
import { lineEndPath } from "@/lib/pdf-editor/draw";
import { MEASURE_LABEL_SIZE, measureLabelLayout } from "@/lib/pdf-editor/measure";
import type { ObjectRendererProps } from "./registry";

type Measure = Extract<EditObject, { type: "measure" }>;

/**
 * A measurement as the saved file draws it: its line or outline, butt ticks at
 * both ends of a two point line, and the value in 10 pt Helvetica where the
 * server puts it (see measureLabelLayout). The label turns with the page, like
 * the label baked into the appearance.
 */
export function MeasureObject({ object, geometry }: ObjectRendererProps) {
  const measure = object as Measure;
  const closed =
    measure.kind === "area" || (measure.kind === "perimeter" && measure.points.length >= 3);
  const label = formatMeasureLabel(measure.kind, measure.points, measure.scale);
  const layout = measureLabelLayout(measure.kind, measure.points, measure.width);
  const hairline = 1 / geometry.scale;
  const list = layout.ordered.map((p) => `${p.x},${p.y}`).join(" ");
  const [from, to] = layout.ordered;
  const ticks = layout.ticks
    ? [lineEndPath("Butt", to, from, measure.width), lineEndPath("Butt", from, to, measure.width)]
    : [];
  return (
    <svg
      aria-hidden="true"
      data-testid="pe-measure"
      data-kind={measure.kind}
      className="pointer-events-none absolute overflow-visible"
      style={{ left: 0, top: 0 }}
      width={1}
      height={1}
    >
      <g data-pe-comment-anchor={measure.id}>
        {closed ? (
          <polygon
            points={list}
            fill="none"
            stroke={measure.color}
            strokeWidth={measure.width}
            strokeLinejoin="round"
          />
        ) : (
          <polyline
            points={list}
            fill="none"
            stroke={measure.color}
            strokeWidth={measure.width}
            strokeLinejoin="round"
            strokeLinecap="butt"
          />
        )}
        {ticks.map((tick) =>
          tick ? (
            <path
              key={tick.d}
              d={tick.d}
              fill="none"
              stroke={measure.color}
              strokeWidth={Math.max(hairline, measure.width)}
            />
          ) : null,
        )}
      </g>
      <text
        data-testid="pe-measure-label"
        x={layout.x}
        y={layout.y}
        transform={layout.angle ? `rotate(${layout.angle} ${layout.x} ${layout.y})` : undefined}
        textAnchor="middle"
        fontSize={MEASURE_LABEL_SIZE}
        fontFamily="Helvetica, Arial, sans-serif"
        fill="#000"
      >
        {label}
      </text>
    </svg>
  );
}
