import type { Rect } from "@snapotter/shared";
import {
  overlayFontSize,
  overlayTextColor,
  type RedactionObject,
} from "@/lib/pdf-editor/redaction";
import { useRedactionUi } from "../redaction-store";
import type { ObjectRendererProps } from "./registry";

/** Red outline over a light red tint: marked, not yet applied. */
export const MARK_STROKE = "rgb(220 38 38)";
export const MARK_TINT = "rgb(220 38 38 / 0.18)";

/** One redaction box: a mark (outline and tint), or with `filled`, the box the save paints. */
export function RedactionBox({
  rect,
  fill,
  overlayText,
  filled,
  hair,
  testId,
}: {
  rect: Rect;
  fill: string;
  overlayText: string;
  filled: boolean;
  hair: number;
  testId: string;
}) {
  const width = rect.x1 - rect.x0;
  const height = rect.y1 - rect.y0;
  return (
    <div
      aria-hidden="true"
      data-testid={testId}
      data-preview={filled ? "true" : "false"}
      className="pointer-events-none absolute flex items-start justify-start overflow-hidden"
      style={{
        left: rect.x0,
        top: rect.y0,
        width,
        height,
        background: filled ? fill : MARK_TINT,
        outline: filled ? undefined : `${1.5 * hair}px solid ${MARK_STROKE}`,
        outlineOffset: filled ? undefined : -0.75 * hair,
      }}
    >
      {filled && overlayText && (
        <span
          className="whitespace-nowrap font-sans leading-none"
          style={{ fontSize: overlayFontSize(rect), color: overlayTextColor(fill) }}
        >
          {overlayText}
        </span>
      )}
    </div>
  );
}

/** A redaction mark: each of its boxes outlined, or filled while redactions are previewed. */
export function RedactionObjectView({ object, geometry }: ObjectRendererProps) {
  const { rects, fill, overlayText } = object as RedactionObject;
  const preview = useRedactionUi((s) => s.preview);
  const hair = 1 / geometry.scale;
  return (
    <>
      {rects.map((rect, index) => (
        <RedactionBox
          // biome-ignore lint/suspicious/noArrayIndexKey: a mark's boxes have no id and keep their order
          key={index}
          rect={rect}
          fill={fill}
          overlayText={overlayText}
          filled={preview}
          hair={hair}
          testId="pe-redaction-box"
        />
      ))}
    </>
  );
}
