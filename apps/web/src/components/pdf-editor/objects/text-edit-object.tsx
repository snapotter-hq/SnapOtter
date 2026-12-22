import { applyMatrix, type EditObject, type Rect } from "@snapotter/shared";
import { TriangleAlert } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "@/contexts/i18n-context";
import { createColorCache, sampleCanvasBackground } from "@/lib/pdf-editor/bg-sample";
import type { PreviewFontCss } from "@/lib/pdf-editor/fonts";
import {
  dirAngle,
  isRtlText,
  lineExtent,
  measureTextWidth,
  originalFontCss,
  otherLineSpans,
  runsIntoNextSpan,
  sameBox,
  type TextEdit,
  unitDir,
} from "@/lib/pdf-editor/text-edit";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { useEditingStore } from "../editing-store";
import type { PageGeometry } from "../page-geometry-context";
import { inspectPageOf } from "../text-edit-actions";
import type { ObjectRendererProps } from "./registry";
import { usePreviewFont } from "./text-box-object";

/** Fired on a page element each time its canvas is repainted. */
export const CANVAS_RENDERED_EVENT = "pe-canvas-rendered";

/** How far outside the text box the background is read, in points. */
const RING_PT = 1.5;

/** Boxes whose background is remembered; a few pages' worth of spans. */
const MASK_CACHE_LIMIT = 2000;
const maskColors = createColorCache(MASK_CACHE_LIMIT);

// Keys hold page ids, which a new session may reuse for different pages.
usePdfEditorStore.subscribe((state, previous) => {
  if (state.session?.id !== previous.session?.id) maskColors.clear();
});

function boxKey(pageId: string, r: Rect): string {
  return `${pageId}:${r.x0.toFixed(2)},${r.y0.toFixed(2)},${r.x1.toFixed(2)},${r.y1.toFixed(2)}`;
}

/** The page CSS pixel box that `r` (U-space) covers once displayed. */
function viewportBox(geometry: PageGeometry, r: Rect) {
  const pts = [
    { x: r.x0, y: r.y0 },
    { x: r.x1, y: r.y0 },
    { x: r.x0, y: r.y1 },
    { x: r.x1, y: r.y1 },
  ].map((p) => applyMatrix(geometry.uToViewport, p));
  return {
    x0: Math.min(...pts.map((p) => p.x)),
    y0: Math.min(...pts.map((p) => p.y)),
    x1: Math.max(...pts.map((p) => p.x)),
    y1: Math.max(...pts.map((p) => p.y)),
  };
}

/**
 * The page background around a text box, read from the page's rendered
 * canvas (the original page: overlays are not part of it). White until the
 * canvas has painted. Returns a ref for any element on the page.
 */
export function useMaskColor(geometry: PageGeometry, bbox: Rect) {
  const ref = useRef<HTMLDivElement>(null);
  const key = boxKey(geometry.pageId, bbox);
  const [color, setColor] = useState(() => maskColors.get(key) ?? "#ffffff");
  const geometryRef = useRef(geometry);
  geometryRef.current = geometry;
  const bboxRef = useRef(bbox);
  bboxRef.current = bbox;

  useEffect(() => {
    const cached = maskColors.get(key);
    if (cached) {
      setColor(cached);
      return;
    }
    const pageEl = ref.current?.closest(".pdf-editor-page");
    if (!pageEl) return;
    const sample = () => {
      const canvas = pageEl.querySelector("canvas");
      if (!canvas) return;
      const g = geometryRef.current;
      const b = bboxRef.current;
      const ring = {
        x0: b.x0 - RING_PT,
        y0: b.y0 - RING_PT,
        x1: b.x1 + RING_PT,
        y1: b.y1 + RING_PT,
      };
      const sampled = sampleCanvasBackground(canvas, viewportBox(g, ring), g.width);
      if (!sampled) return;
      maskColors.set(key, sampled);
      setColor(sampled);
      pageEl.removeEventListener(CANVAS_RENDERED_EVENT, sample);
    };
    sample();
    pageEl.addEventListener(CANVAS_RENDERED_EVENT, sample);
    return () => pageEl.removeEventListener(CANVAS_RENDERED_EVENT, sample);
  }, [key]);

  return { ref, color };
}

/**
 * CSS an edit previews with: a look-alike of the original font picked from
 * the span flags, or the chosen catalog font.
 */
export function useTextEditFont(edit: Pick<TextEdit, "font" | "originalFont">): PreviewFontCss {
  const catalog = usePreviewFont(
    edit.font.family === "original"
      ? { family: "noto-sans", bold: false, italic: false }
      : edit.font,
  );
  if (edit.font.family !== "original") return catalog;
  return originalFontCss(edit.originalFont.flags, edit.font);
}

/** Whether the edit's new text runs into the next span on its line (the server's TEXT_OVERFLOW). */
export function useTextEditOverflow(edit: TextEdit | undefined, font: PreviewFontCss): boolean {
  const spans = usePdfEditorStore((s) => (edit ? inspectPageOf(s, edit.pageId)?.spans : undefined));
  const { fontFamily, fontWeight, fontStyle } = font;
  return useMemo(() => {
    if (!edit || !spans || edit.text.trim() === "") return false;
    const advance = measureTextWidth(edit.text, edit.size, { fontFamily, fontWeight, fontStyle });
    if (advance === null) return false;
    return runsIntoNextSpan(edit, advance, isRtlText(edit.text), otherLineSpans(spans, edit.bbox));
  }, [spans, edit, fontFamily, fontWeight, fontStyle]);
}

type ObjectTextEdit = Extract<EditObject, { type: "textEdit" }>;

/**
 * A span edit as the server writes it: the original glyphs gone (masked in
 * the page background) and the new text set on the original baseline at the
 * span origin, along the line direction.
 */
export function TextEditObject({ object, geometry }: ObjectRendererProps) {
  const edit = object as ObjectTextEdit;
  const { t } = useTranslation();
  const editing = useEditingStore(
    (s) => s.span?.pageId === edit.pageId && sameBox(s.span.bbox, edit.bbox),
  );
  const font = useTextEditFont(edit);
  const overflow = useTextEditOverflow(edit, font);
  const mask = useMaskColor(geometry, edit.bbox);
  const { bbox } = edit;
  const [dx, dy] = unitDir(edit.dir);
  const rtl = isRtlText(edit.text);
  const reach = lineExtent(edit);
  const anchor = rtl
    ? { x: edit.origin.x + dx * reach, y: edit.origin.y + dy * reach }
    : edit.origin;
  const angle = dirAngle(edit.dir);
  const badge = 14 / geometry.scale;
  const advance = overflow ? (measureTextWidth(edit.text, edit.size, font) ?? reach) : 0;

  return (
    <div
      ref={mask.ref}
      aria-hidden="true"
      data-testid="pe-text-edit"
      data-text={edit.text}
      data-overflow={overflow ? "true" : "false"}
      data-mask={mask.color}
      className="pointer-events-none"
      style={{ display: editing ? "none" : undefined }}
    >
      <div
        className="absolute"
        style={{
          left: bbox.x0,
          top: bbox.y0,
          width: bbox.x1 - bbox.x0,
          height: bbox.y1 - bbox.y0,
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
          x={anchor.x}
          y={anchor.y}
          transform={angle ? `rotate(${angle} ${anchor.x} ${anchor.y})` : undefined}
          textAnchor={rtl ? "end" : "start"}
          fontSize={edit.size}
          fill={edit.color}
          fontFamily={font.fontFamily}
          fontWeight={font.fontWeight}
          fontStyle={font.fontStyle}
          style={{ whiteSpace: "pre" }}
        >
          {edit.text}
        </text>
      </svg>
      {overflow && (
        <span
          data-testid="pe-text-edit-overflow"
          title={t.pdfEditor.editText.overflow}
          className="absolute flex items-center justify-center rounded-full bg-amber-500 text-white"
          style={{
            left: edit.origin.x + dx * advance,
            top: edit.origin.y + dy * advance - edit.size,
            width: badge,
            height: badge,
          }}
        >
          <TriangleAlert width={badge * 0.7} height={badge * 0.7} strokeWidth={2.5} />
        </span>
      )}
    </div>
  );
}
