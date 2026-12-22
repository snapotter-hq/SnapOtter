import type { EditObject } from "@snapotter/shared";
import type { ReactNode } from "react";
import { assetObjectUrl } from "@/lib/pdf-editor/assets";
import { StampBadge } from "../stamp-badge";
import { GenericObject } from "./generic-object";
import type { ObjectRendererProps } from "./registry";

type Stamp = Extract<EditObject, { type: "stamp" }>;

/** A bordered line of text in the stamp's colour, sized to fit its box. */
function TextStamp({
  text,
  color,
  width,
  height,
}: {
  text: string;
  color: string;
  width: number;
  height: number;
}) {
  const chars = Math.max(Array.from(text).length, 1);
  const size = Math.max(4, Math.min(height * 0.5, (width - 16) / (chars * 0.62)));
  return (
    <svg
      aria-hidden="true"
      viewBox={`0 0 ${width} ${height}`}
      width={width}
      height={height}
      className="block"
    >
      <rect
        x={1.5}
        y={1.5}
        width={Math.max(width - 3, 0)}
        height={Math.max(height - 3, 0)}
        rx={3}
        fill="none"
        stroke={color}
        strokeWidth={3}
      />
      <text
        x={width / 2}
        y={height / 2}
        textAnchor="middle"
        dominantBaseline="central"
        fontFamily="system-ui, sans-serif"
        fontWeight={700}
        fontSize={size}
        fill={color}
      >
        {text}
      </text>
    </svg>
  );
}

/** A stamp: a standard badge, a text stamp or a picture, turned by quarter turns. */
export function StampObject({ object, geometry }: ObjectRendererProps) {
  const stamp = object as Stamp;
  const { rect } = stamp;
  const width = rect.x1 - rect.x0;
  const height = rect.y1 - rect.y0;
  const spec = stamp.stamp;
  let body: ReactNode;
  if (spec.kind === "preset") {
    body = <StampBadge name={spec.name} />;
  } else if (spec.kind === "text") {
    body = <TextStamp text={spec.text} color={spec.color} width={width} height={height} />;
  } else {
    const url = assetObjectUrl(spec.assetId);
    if (!url) return <GenericObject object={object} geometry={geometry} selected={false} />;
    body = (
      <img
        alt=""
        src={url}
        draggable={false}
        className="pointer-events-none h-full w-full select-none object-contain"
      />
    );
  }
  return (
    <div
      data-testid="pe-stamp"
      data-stamp-kind={spec.kind}
      data-pe-comment-anchor={stamp.id}
      className="pointer-events-none absolute"
      style={{
        left: rect.x0,
        top: rect.y0,
        width,
        height,
        transform: stamp.rotation ? `rotate(${stamp.rotation}deg)` : undefined,
        transformOrigin: "50% 50%",
      }}
    >
      {body}
    </div>
  );
}
