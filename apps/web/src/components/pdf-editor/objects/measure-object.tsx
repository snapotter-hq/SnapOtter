import { type EditObject, formatMeasureLabel, type Point } from "@snapotter/shared";
import type { ObjectRendererProps } from "./registry";

type Measure = Extract<EditObject, { type: "measure" }>;

const LABEL_SIZE = 11;

function closedFigure(measure: Measure): boolean {
  return measure.kind === "area" || (measure.kind === "perimeter" && measure.points.length >= 3);
}

/** Where the label sits: the middle of the longest side, or the centre of an area. */
export function labelAnchor(measure: Measure): Point {
  const points = measure.points;
  if (measure.kind === "area" && points.length >= 3) {
    const sum = points.reduce((acc, p) => ({ x: acc.x + p.x, y: acc.y + p.y }), { x: 0, y: 0 });
    return { x: sum.x / points.length, y: sum.y / points.length };
  }
  let best = { from: points[0], to: points[1] ?? points[0], length: -1 };
  const last = closedFigure(measure) ? points.length : points.length - 1;
  for (let i = 0; i < last; i++) {
    const from = points[i];
    const to = points[(i + 1) % points.length];
    const length = Math.hypot(to.x - from.x, to.y - from.y);
    if (length > best.length) best = { from, to, length };
  }
  return { x: (best.from.x + best.to.x) / 2, y: (best.from.y + best.to.y) / 2 };
}

/** A measurement: its line or outline, end ticks, and the value as a label that stays upright. */
export function MeasureObject({ object, geometry }: ObjectRendererProps) {
  const measure = object as Measure;
  const closed = closedFigure(measure);
  const label = formatMeasureLabel(measure.kind, measure.points, measure.scale);
  const at = labelAnchor(measure);
  const hairline = 1 / geometry.scale;
  const list = measure.points.map((p) => `${p.x},${p.y}`).join(" ");
  const tick = Math.max(3, measure.width * 2);
  const first = measure.points[0];
  const second = measure.points[1];
  const ends =
    !closed && first && second
      ? [
          { key: "start", p: first },
          { key: "end", p: measure.points[measure.points.length - 1] },
        ]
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
            strokeLinecap="round"
          />
        )}
        {ends.map(({ key, p }) => (
          <circle
            key={key}
            cx={p.x}
            cy={p.y}
            r={tick}
            fill="none"
            stroke={measure.color}
            strokeWidth={Math.max(hairline, measure.width * 0.6)}
          />
        ))}
      </g>
      <g
        transform={geometry.rotation ? `rotate(${-geometry.rotation} ${at.x} ${at.y})` : undefined}
      >
        <text
          data-testid="pe-measure-label"
          x={at.x}
          y={at.y - tick - 2}
          textAnchor="middle"
          fontSize={LABEL_SIZE}
          fontFamily="system-ui, sans-serif"
          fontWeight={600}
          fill={measure.color}
          stroke="white"
          strokeWidth={3}
          paintOrder="stroke"
          strokeLinejoin="round"
        >
          {label}
        </text>
      </g>
    </svg>
  );
}
