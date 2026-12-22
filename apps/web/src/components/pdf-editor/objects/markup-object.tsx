import { createContext, forwardRef, useContext } from "react";
import { createPortal } from "react-dom";
import { quadOutline } from "@/lib/pdf-editor/hit-test";
import {
  type MarkupObject as Markup,
  markupLinePath,
  markupLineWidth,
} from "@/lib/pdf-editor/markup";
import { usePageGeometry } from "../page-geometry-context";
import type { ObjectRendererProps } from "./registry";

/*
 * Text markup as the server draws it: a highlight fills its quads and
 * multiplies with the page, so the text under it stays dark; underline,
 * strikeout and squiggly stroke a line along each quad, following the text's
 * direction.
 *
 * mix-blend-mode only blends inside the nearest stacking context, and the
 * object layer is one (it needs its z-index to sit over the text layer). So
 * highlight fills are portalled into MarkupBlendLayer, a page layer just
 * under the object layer that blends as a whole with the canvas below.
 */

const BlendFrameContext = createContext<HTMLElement | null>(null);

export const BlendFrameProvider = BlendFrameContext.Provider;

/** The page layer highlight fills draw into, in U-space like the object layer. */
export const MarkupBlendLayer = forwardRef<HTMLDivElement>(function MarkupBlendLayer(_props, ref) {
  const geometry = usePageGeometry();
  return (
    <div
      aria-hidden="true"
      data-testid="pe-markup-blend"
      className="pointer-events-none absolute inset-0 z-[2]"
      style={{ width: geometry.width, height: geometry.height, mixBlendMode: "multiply" }}
    >
      <div
        ref={ref}
        className="absolute h-0 w-0"
        // Page geometry is physical: left, not start, even in right-to-left layouts.
        style={{
          left: 0,
          top: 0,
          transform: `matrix(${geometry.uToViewport.join(",")})`,
          transformOrigin: "0 0",
        }}
      />
    </div>
  );
});

const svgStyle = { left: 0, top: 0 } as const;

export function MarkupObjectView({ object, geometry }: ObjectRendererProps) {
  const markup = object as Markup;
  const blendFrame = useContext(BlendFrameContext);
  const outline = markup.quads
    .map(
      (q) =>
        `M${quadOutline(q)
          .map((p) => `${p.x} ${p.y}`)
          .join("L")}Z`,
    )
    .join("");
  const anchor = (
    <svg
      aria-hidden="true"
      data-testid="pe-markup"
      data-subtype={markup.subtype}
      data-pe-comment-anchor={markup.id}
      className="pointer-events-none absolute overflow-visible"
      style={svgStyle}
      width={1}
      height={1}
    >
      {markup.subtype === "highlight" ? (
        // Outline only here: the fill is in the blend layer.
        <path d={outline} fill="none" stroke="none" />
      ) : (
        markup.quads.map((q, i) => (
          <path
            // biome-ignore lint/suspicious/noArrayIndexKey: quads have no id and keep their order
            key={i}
            d={markupLinePath(q, markup.subtype)}
            fill="none"
            stroke={markup.color}
            strokeOpacity={markup.opacity}
            strokeWidth={Math.max(markupLineWidth(q), 1 / geometry.scale)}
            strokeLinejoin="round"
          />
        ))
      )}
    </svg>
  );
  if (markup.subtype !== "highlight") return anchor;
  const fill = (
    <svg
      aria-hidden="true"
      data-testid="pe-markup-fill"
      data-object-id={markup.id}
      className="pointer-events-none absolute overflow-visible"
      style={svgStyle}
      width={1}
      height={1}
    >
      <path d={outline} fill={markup.color} fillOpacity={markup.opacity} />
    </svg>
  );
  return (
    <>
      {anchor}
      {blendFrame ? createPortal(fill, blendFrame) : fill}
    </>
  );
}
