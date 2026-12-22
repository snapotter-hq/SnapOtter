import type { InspectSpan } from "@snapotter/shared";
import {
  type KeyboardEvent,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "@/contexts/i18n-context";
import { format } from "@/lib/format";
import {
  dirAngle,
  findSpanEdit,
  lineExtent,
  measureTextWidth,
  newSpanEdit,
} from "@/lib/pdf-editor/text-edit";
import { inputZoomFactor, keyboardRevealDelta } from "@/lib/pdf-editor/visual-viewport";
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
import { useViewportActions } from "./viewport-actions-context";

const EMPTY_SPANS: readonly InspectSpan[] = [];

/** Typing room past the text, in ems, so the caret never clips. */
const CARET_ROOM_EM = 0.6;
/** Screen pixels kept between the editor and the keyboard or the top edge. */
const KEYBOARD_MARGIN_PX = 16;

/**
 * On touch screens, keep the editor above the virtual keyboard: scroll the
 * document when the visible area shrinks (keyboard opening) or pans.
 */
function useKeepAboveKeyboard(ref: RefObject<HTMLElement | null>) {
  const viewport = useViewportActions();
  useEffect(() => {
    const visual = window.visualViewport;
    const el = ref.current;
    if (!visual || !el || !window.matchMedia?.("(pointer: coarse)").matches) return;
    const reveal = () => {
      const box = el.getBoundingClientRect();
      const dy = keyboardRevealDelta(box, visual, KEYBOARD_MARGIN_PX);
      if (dy !== 0) viewport.scrollBy(0, dy);
    };
    reveal();
    visual.addEventListener("resize", reveal);
    visual.addEventListener("scroll", reveal);
    return () => {
      visual.removeEventListener("resize", reveal);
      visual.removeEventListener("scroll", reveal);
    };
  }, [ref, viewport]);
}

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
  useKeepAboveKeyboard(inputRef);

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
  // The input is laid out `zoom` times larger and shrunk back with a
  // transform, so its own font size never drops under the 16px that makes
  // iOS zoom the whole page in on focus.
  const zoom = inputZoomFactor(size);
  const turn = [angle ? `rotate(${angle}deg)` : "", zoom !== 1 ? `scale(${1 / zoom})` : ""]
    .filter(Boolean)
    .join(" ");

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
          // The transform origin is the span origin, which stays where it is.
          top: span.origin.y - ascender * size * zoom,
          width: width * zoom,
          height: height * zoom,
          transform: turn || undefined,
          transformOrigin: `0 ${ascender * size * zoom}px`,
          pointerEvents: "auto",
          margin: 0,
          padding: 0,
          border: "none",
          borderRadius: 0,
          outline: `${zoom / geometry.scale}px solid var(--color-primary, #f97316)`,
          outlineOffset: 0,
          // The mask hides only the original glyphs; longer text shows over its
          // neighbours here exactly as it will in the saved page.
          background: "transparent",
          color: preview.color,
          fontFamily: font.fontFamily,
          fontWeight: font.fontWeight,
          fontStyle: font.fontStyle,
          fontSize: size * zoom,
          lineHeight: `${height * zoom}px`,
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
  const { t } = useTranslation();
  const geometry = usePageGeometry();
  const spans = usePdfEditorStore((s) => inspectPageOf(s, geometry.pageId)?.spans ?? EMPTY_SPANS);
  // Re-render when this page's edits change, so edited spans show as edited.
  usePdfEditorStore((s) => selectObjectsByPage(s).get(geometry.pageId));
  // Only the current page's spans are tab stops, so Tab walks one page's text
  // (inspect lists spans in reading order) instead of every rendered page's.
  const current = usePdfEditorStore((s) => s.currentPage === geometry.pageIndex);
  const editingId = useEditingStore((s) =>
    s.span?.pageId === geometry.pageId ? s.span.spanId : null,
  );
  const [hovered, setHovered] = useState<InspectSpan | null>(null);
  const [focused, setFocused] = useState<string | null>(null);
  const layerRef = useRef<HTMLDivElement>(null);
  const editable = useMemo(() => spans.filter((s) => s.text.trim() !== ""), [spans]);
  const editingSpan = editingId ? editable.find((s) => s.id === editingId) : undefined;
  const hair = 1 / geometry.scale;

  // Closing the editor hands focus back to its span, so the keyboard route
  // carries on from where it was instead of falling to the document.
  const lastEditing = useRef<string | null>(null);
  useEffect(() => {
    const closed = lastEditing.current;
    lastEditing.current = editingId;
    if (editingId || !closed) return;
    const active = document.activeElement;
    if (active && active !== document.body) return;
    layerRef.current
      ?.querySelector<HTMLButtonElement>(`[data-span-id="${CSS.escape(closed)}"]`)
      ?.focus({ preventScroll: true });
  }, [editingId]);

  return (
    <div
      ref={layerRef}
      data-testid="pe-edit-text-layer"
      data-span-count={editable.length}
      className="contents"
    >
      {editable.map((span) => {
        if (span.id === editingId) return null;
        const hover = hovered?.id === span.id || focused === span.id;
        const sameLine = !hover && hovered?.lineId === span.lineId;
        const open = () => startSpanEditing(geometry.pageId, span);
        return (
          <button
            key={span.id}
            type="button"
            tabIndex={current ? 0 : -1}
            aria-label={format(t.pdfEditor.editText.spanLabel, { text: span.text })}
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
            onFocus={() => setFocused(span.id)}
            onBlur={() => setFocused((f) => (f === span.id ? null : f))}
            onKeyDown={(event) => {
              // Handled here, not by the window shortcuts: Enter there would
              // reopen whichever edit is selected instead of this span.
              if (event.key !== "Enter" && event.key !== " ") return;
              event.preventDefault();
              event.stopPropagation();
              open();
            }}
            onClick={(event) => {
              event.preventDefault();
              open();
            }}
          />
        );
      })}
      {editingSpan && <SpanEditor key={editingSpan.id} span={editingSpan} geometry={geometry} />}
    </div>
  );
}
