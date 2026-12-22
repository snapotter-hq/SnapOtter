import type { EditObject, Point } from "@snapotter/shared";
import type { ReactNode } from "react";
import { cloudPath } from "@/lib/pdf-editor/draw";
import type { ObjectRendererProps } from "./registry";

type Shape = Extract<EditObject, { type: "shape" }>;

/** The two strokes of an open arrowhead at `tip`, for a line coming from `from`. */
export function arrowHeadPath(from: Point, tip: Point, width: number): string {
  const angle = Math.atan2(tip.y - from.y, tip.x - from.x);
  const length = Math.max(9, width * 5);
  const spread = Math.PI / 7;
  const wing = (turn: number) =>
    `${tip.x - length * Math.cos(angle + turn)} ${tip.y - length * Math.sin(angle + turn)}`;
  return `M${wing(spread)}L${tip.x} ${tip.y}L${wing(-spread)}`;
}

const pointList = (points: readonly Point[]) => points.map((p) => `${p.x},${p.y}`).join(" ");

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
      body = (
        <line
          {...common}
          x1={shape.points[0].x}
          y1={shape.points[0].y}
          x2={shape.points[1].x}
          y2={shape.points[1].y}
        />
      );
      break;
    case "arrow":
      body = (
        <>
          <line
            {...common}
            x1={shape.points[0].x}
            y1={shape.points[0].y}
            x2={shape.points[1].x}
            y2={shape.points[1].y}
          />
          <path
            {...common}
            strokeDasharray={undefined}
            d={arrowHeadPath(shape.points[0], shape.points[1], width)}
          />
        </>
      );
      break;
    case "polyline":
      body = <polyline {...common} points={pointList(shape.points)} />;
      break;
    case "polygon":
      body = <polygon {...common} fill={fill} points={pointList(shape.points)} />;
      break;
    case "cloud":
      body = <path {...common} fill={fill} d={cloudPath(shape.points)} />;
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
