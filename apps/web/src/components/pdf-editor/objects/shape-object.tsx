import type { EditObject, Point } from "@snapotter/shared";
import type { ReactNode } from "react";
import { cloudArcLength, cloudPath, lineEndPath, shapeLineEnds } from "@/lib/pdf-editor/draw";
import type { ObjectRendererProps } from "./registry";

type Shape = Extract<EditObject, { type: "shape" }>;

const pointList = (points: readonly Point[]) => points.map((p) => `${p.x},${p.y}`).join(" ");

type LineShape = Extract<Shape, { shape: "line" | "arrow" | "polyline" }>;

/** The decorations at both ends of a line, arrow or polyline, solid even on a dashed line. */
function LineEnds({
  shape,
  width,
  common,
}: {
  shape: LineShape;
  width: number;
  common: Record<string, unknown>;
}) {
  const [start, end] = shapeLineEnds(shape);
  const p = shape.points;
  const n = p.length;
  const ends = [lineEndPath(start, p[1], p[0], width), lineEndPath(end, p[n - 2], p[n - 1], width)];
  return (
    <>
      {ends.map((path, i) =>
        path ? (
          <path
            // biome-ignore lint/suspicious/noArrayIndexKey: always two ends, start then end
            key={i}
            {...common}
            strokeDasharray={undefined}
            fill={path.closed ? (shape.fill ?? "none") : "none"}
            d={path.d}
          />
        ) : null,
      )}
    </>
  );
}

/** Rectangles, ellipses, lines, arrows, polylines, polygons and revision clouds. */
export function ShapeObject({ object, geometry }: ObjectRendererProps) {
  const shape = object as Shape;
  const hairline = 1 / geometry.scale;
  const width = shape.width > 0 ? shape.width : hairline;
  const common = {
    stroke: shape.color,
    strokeWidth: width,
    strokeDasharray: shape.dash && shape.dash.length > 0 ? shape.dash.join(" ") : undefined,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    fill: "none",
  };
  const fill = shape.fill ?? "none";
  let body: ReactNode;
  switch (shape.shape) {
    case "rect":
      body = (
        <rect
          {...common}
          fill={fill}
          x={shape.rect.x0}
          y={shape.rect.y0}
          width={shape.rect.x1 - shape.rect.x0}
          height={shape.rect.y1 - shape.rect.y0}
        />
      );
      break;
    case "ellipse":
      body = (
        <ellipse
          {...common}
          fill={fill}
          cx={(shape.rect.x0 + shape.rect.x1) / 2}
          cy={(shape.rect.y0 + shape.rect.y1) / 2}
          rx={(shape.rect.x1 - shape.rect.x0) / 2}
          ry={(shape.rect.y1 - shape.rect.y0) / 2}
        />
      );
      break;
    case "line":
    case "arrow":
    case "polyline":
      body = (
        <>
          <polyline {...common} points={pointList(shape.points)} />
          <LineEnds shape={shape} width={width} common={common} />
        </>
      );
      break;
    case "polygon":
      body = <polygon {...common} fill={fill} points={pointList(shape.points)} />;
      break;
    case "cloud":
      body = (
        <path
          {...common}
          fill={fill}
          d={cloudPath(shape.points, cloudArcLength(shape.cloudIntensity))}
        />
      );
      break;
  }
  return (
    <svg
      aria-hidden="true"
      data-testid="pe-shape"
      data-shape={shape.shape}
      className="pointer-events-none absolute overflow-visible"
      style={{ left: 0, top: 0 }}
      width={1}
      height={1}
    >
      <g data-pe-comment-anchor={shape.id} opacity={shape.opacity}>
        {body}
      </g>
    </svg>
  );
}
