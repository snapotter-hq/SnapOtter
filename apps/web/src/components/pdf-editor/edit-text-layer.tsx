import type { InspectSpan } from "@snapotter/shared";
import { type KeyboardEvent, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "@/contexts/i18n-context";
import {
  dirAngle,
  findSpanEdit,
  lineExtent,
  measureTextWidth,
  newSpanEdit,
} from "@/lib/pdf-editor/text-edit";
import { selectObjectsByPage, usePdfEditorStore } from "@/stores/pdf-editor-store";
import { useEditingStore } from "./editing-store";
import { useMaskColor, useTextEditFont } from "./objects/text-edit-object";
import { type PageGeometry, usePageGeometry } from "./page-geometry-context";
import {
  commitSpanText,
  inspectPageOf,
  startSpanEditing,
  stopSpanEditing,
} from "./text-edit-actions";

const EMPTY_SPANS: readonly InspectSpan[] = [];

/** Typing room past the text, in ems, so the caret never clips. */
const CARET_ROOM_EM = 0.6;

function SpanEditor({ span, geometry }: { span: InspectSpan; geometry: PageGeometry }) {
  const { t } = useTranslation();
  const existing = usePdfEditorStore((s) => findSpanEdit(s.doc.objects, geometry.pageId, span));
  // The editor previews the span as its edit (or a fresh one) would draw it.
  const preview = useMemo(
    () => existing ?? newSpanEdit("preview", geometry.pageId, span, span.text),
    [existing, geometry.pageId, span],
  );
  const font = useTextEditFont(preview);
  const mask = useMaskColor(geometry, span.bbox);
  const inputRef = useRef<HTMLInputElement>(null);
  const cancelled = useRef(false);
  const [value, setValue] = useState(() => existing?.text ?? span.text);

  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    el.select();
  }, []);

  const size = preview.size;
  const ascender = span.font.ascender > 0 ? span.font.ascender : 0.9;
  const descender = span.font.descender < 0 ? span.font.descender : -0.25;
  const height = (ascender - descender) * size;
  const measured = measureTextWidth(value, size, font) ?? 0;
  const width = Math.max(lineExtent(span), measured) + CARET_ROOM_EM * size;
  const angle = dirAngle(span.dir);

  const finish = () => {
    if (!cancelled.current) commitSpanText(geometry.pageId, span, value);
    cancelled.current = true;
    stopSpanEditing();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter") {
      event.preventDefault();
      finish();
    } else if (event.key === "Escape") {
      event.preventDefault();
      cancelled.current = true;
      stopSpanEditing();
    }
  };

  const { bbox } = span;
  return (
    <>
      <div
        ref={mask.ref}
        aria-hidden="true"
        data-testid="pe-span-mask"
        className="pointer-events-none absolute"
        style={{
          left: bbox.x0,
          top: bbox.y0,
          width: bbox.x1 - bbox.x0,
          height: bbox.y1 - bbox.y0,
          background: mask.color,
        }}
      />
      <input
        ref={inputRef}
        type="text"
        value={value}
        aria-label={t.pdfEditor.editText.editorLabel}
        data-pe-editing="span"
        data-testid="pe-span-editor"
        dir="auto"
        spellCheck
        autoComplete="off"
        enterKeyHint="done"
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={onKeyDown}
        onBlur={finish}
        className="absolute"
        style={{
          left: span.origin.x,
          top: span.origin.y - ascender * size,
          width,
          height,
          transform: angle ? `rotate(${angle}deg)` : undefined,
          transformOrigin: `0 ${ascender * size}px`,
          pointerEvents: "auto",
          margin: 0,
          padding: 0,
          border: "none",
          borderRadius: 0,
          outline: `${1 / geometry.scale}px solid var(--color-primary, #f97316)`,
          outlineOffset: 0,
          // The mask hides only the original glyphs; longer text shows over its
          // neighbours here exactly as it will in the saved page.
          background: "transparent",
          color: preview.color,
          fontFamily: font.fontFamily,
          fontWeight: font.fontWeight,
          fontStyle: font.fontStyle,
          fontSize: size,
          lineHeight: `${height}px`,
          boxSizing: "content-box",
        }}
      />
    </>
  );
}

/**
 * The edit-text tool's layer over one page, in U-space: a target on every
 * span of the page's own text (the hovered one outlined with the rest of its
 * line), and the inline editor on the span being edited. Only pages of the
 * session PDF have spans; the targets appear once the page is inspected.
 */
export function EditTextLayer() {
  const geometry = usePageGeometry();
  const spans = usePdfEditorStore((s) => inspectPageOf(s, geometry.pageId)?.spans ?? EMPTY_SPANS);
  // Re-render when this page's edits change, so edited spans show as edited.
  usePdfEditorStore((s) => selectObjectsByPage(s).get(geometry.pageId));
  const editingId = useEditingStore((s) =>
    s.span?.pageId === geometry.pageId ? s.span.spanId : null,
  );
  const [hovered, setHovered] = useState<InspectSpan | null>(null);
  const editable = useMemo(() => spans.filter((s) => s.text.trim() !== ""), [spans]);
  const editingSpan = editingId ? editable.find((s) => s.id === editingId) : undefined;
  const hair = 1 / geometry.scale;

  return (
    <div data-testid="pe-edit-text-layer" data-span-count={editable.length} className="contents">
      {editable.map((span) => {
        if (span.id === editingId) return null;
        const hover = hovered?.id === span.id;
        const sameLine = !hover && hovered?.lineId === span.lineId;
        return (
          <button
            key={span.id}
            type="button"
            tabIndex={-1}
            aria-label={span.text}
            data-testid="pe-span"
            data-span-id={span.id}
            data-text={span.text}
            className="absolute cursor-text rounded-[1px] p-0"
            style={{
              left: span.bbox.x0,
              top: span.bbox.y0,
              width: span.bbox.x1 - span.bbox.x0,
              height: span.bbox.y1 - span.bbox.y0,
              pointerEvents: "auto",
              background: hover ? "rgb(249 115 22 / 0.08)" : "transparent",
              outline: hover
                ? `${2 * hair}px solid rgb(249 115 22)`
                : sameLine
                  ? `${hair}px dashed rgb(249 115 22 / 0.7)`
                  : `${hair}px dashed rgb(148 163 184 / 0.45)`,
              border: "none",
            }}
            onPointerEnter={() => setHovered(span)}
            onPointerLeave={() => setHovered((h) => (h?.id === span.id ? null : h))}
            onClick={(event) => {
              event.preventDefault();
              startSpanEditing(geometry.pageId, span);
            }}
          />
        );
      })}
      {editingSpan && <SpanEditor key={editingSpan.id} span={editingSpan} geometry={geometry} />}
    </div>
  );
}
