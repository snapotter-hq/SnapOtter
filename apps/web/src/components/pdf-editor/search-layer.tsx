import { memo } from "react";
import type { PendingReplacement } from "@/lib/pdf-editor/page-search";
import { quadBounds } from "@/lib/pdf-editor/page-text";
import { useMaskColor } from "./objects/text-edit-object";
import { type PageGeometry, usePageGeometry } from "./page-geometry-context";
import {
  selectActiveHit,
  selectPageHits,
  selectPagePreviews,
  useSearchStore,
} from "./search-store";

const Preview = memo(function Preview({
  preview,
  geometry,
}: {
  preview: PendingReplacement;
  geometry: PageGeometry;
}) {
  const bounds = quadBounds(preview.quad);
  const mask = useMaskColor(geometry, bounds);
  return (
    <div
      ref={mask.ref}
      data-testid="pe-replace-preview"
      data-text={preview.text}
      className="contents"
    >
      <div
        className="absolute"
        style={{
          left: bounds.x0,
          top: bounds.y0,
          width: bounds.x1 - bounds.x0,
          height: bounds.y1 - bounds.y0,
          background: mask.color,
        }}
      />
      <svg
        className="absolute overflow-visible"
        style={{ left: 0, top: 0 }}
        width={1}
        height={1}
        aria-hidden="true"
      >
        <text
          x={preview.origin.x}
          y={preview.origin.y}
          transform={
            preview.angle
              ? `rotate(${preview.angle} ${preview.origin.x} ${preview.origin.y})`
              : undefined
          }
          fontSize={preview.size}
          fontFamily={preview.fontFamily}
          fontWeight={preview.fontWeight}
          fontStyle={preview.fontStyle}
          fill={preview.color}
          style={{ whiteSpace: "pre" }}
        >
          {preview.text}
        </text>
      </svg>
    </div>
  );
});

/**
 * Find and replace on one page, in U-space: a highlight on every match (the
 * current one stronger) and, for pending "replace all" entries, the page text
 * as it will read after the save.
 */
export function SearchLayer() {
  const geometry = usePageGeometry();
  const hits = useSearchStore(selectPageHits(geometry.pageId));
  const previews = useSearchStore(selectPagePreviews(geometry.pageId));
  const activeId = useSearchStore((s) => selectActiveHit(s)?.id);
  if (hits.length === 0 && previews.length === 0) return null;
  const hair = 1 / geometry.scale;
  return (
    <div
      aria-hidden="true"
      data-testid="pe-search-layer"
      className="pointer-events-none absolute inset-0 z-[2]"
      style={{ width: geometry.width, height: geometry.height }}
    >
      <div
        className="absolute h-0 w-0"
        style={{
          left: 0,
          top: 0,
          transform: `matrix(${geometry.uToViewport.join(",")})`,
          transformOrigin: "0 0",
        }}
      >
        {previews.map((preview) => (
          <Preview key={preview.id} preview={preview} geometry={geometry} />
        ))}
        {hits.length > 0 && (
          <svg
            className="absolute overflow-visible"
            style={{ left: 0, top: 0 }}
            width={1}
            height={1}
            aria-hidden="true"
          >
            {hits.map((hit) => {
              const active = hit.id === activeId;
              return (
                <polygon
                  key={hit.id}
                  data-testid="pe-search-hit"
                  data-active={active ? "true" : "false"}
                  points={hit.quad.map((p) => `${p.x},${p.y}`).join(" ")}
                  fill={active ? "rgb(249 115 22 / 0.45)" : "rgb(250 204 21 / 0.4)"}
                  stroke={active ? "rgb(234 88 12)" : "none"}
                  strokeWidth={active ? 1.5 * hair : 0}
                />
              );
            })}
          </svg>
        )}
      </div>
    </div>
  );
}
