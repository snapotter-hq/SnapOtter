import type { EditObject, FontSpec } from "@snapotter/shared";
import { Minimize2 } from "lucide-react";
import {
  type CSSProperties,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useTranslation } from "@/contexts/i18n-context";
import { base14FontCss, type PreviewFontCss, previewFonts } from "@/lib/pdf-editor/fonts";
import { fitTextScale } from "@/lib/pdf-editor/text-fit";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { finishTextEditing, type TextEditing, useEditingStore } from "../editing-store";
import type { PageGeometry } from "../page-geometry-context";
import type { ObjectRendererProps } from "./registry";

type TextBox = Extract<EditObject, { type: "textBox" }>;

/** CSS for a catalog font, re-rendering once its face has loaded. */
export function usePreviewFont(spec: FontSpec): PreviewFontCss {
  useSyncExternalStore(previewFonts.subscribe, previewFonts.version);
  useEffect(() => {
    void previewFonts.ensure(spec);
  }, [spec]);
  return previewFonts.css(spec);
}

function borderWidth(object: TextBox): number {
  return object.border && object.border.width > 0 ? object.border.width : 0;
}

/** The box itself in U-space: position, turn, border drawn inside it, and fill. */
function frameStyle(object: TextBox): CSSProperties {
  const { rect } = object;
  const width = borderWidth(object);
  return {
    position: "absolute",
    left: rect.x0,
    top: rect.y0,
    width: rect.x1 - rect.x0,
    height: rect.y1 - rect.y0,
    transform: object.rotation ? `rotate(${object.rotation}deg)` : undefined,
    transformOrigin: "50% 50%",
    boxSizing: "border-box",
    margin: 0,
    padding: 0,
    border: width > 0 && object.border ? `${width}px solid ${object.border.color}` : "none",
    background: object.background ?? "transparent",
    opacity: object.opacity,
  };
}

/**
 * The text as the server sets it: font size in points with insert_htmlbox
 * for page content; an annotation (FreeText) uses a standard font and has no
 * line spacing or underline of its own.
 */
function textStyle(object: TextBox, font: PreviewFontCss): CSSProperties {
  const annotation = object.mode === "annotation";
  return {
    color: object.color,
    fontFamily: font.fontFamily,
    fontWeight: font.fontWeight,
    fontStyle: font.fontStyle,
    fontSize: object.size,
    lineHeight: annotation ? "normal" : object.lineHeight,
    textAlign: object.align,
    textDecoration: !annotation && object.underline ? "underline" : "none",
    whiteSpace: "pre-wrap",
    overflowWrap: "break-word",
  };
}

const OVERFLOW_BADGE_PX = 16;

/**
 * Text as saved: inset by the border width and, in page content mode, shrunk
 * uniformly (rewrapped wider) until it fits, the way the server does it.
 */
function TextBoxView({
  box,
  font,
  geometry,
}: {
  box: TextBox;
  font: PreviewFontCss;
  geometry: PageGeometry;
}) {
  const { t } = useTranslation();
  const textRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  const setFitScale = useEditingStore((s) => s.setFitScale);
  const w = box.rect.x1 - box.rect.x0;
  const h = box.rect.y1 - box.rect.y0;
  const inset = borderWidth(box);
  const style = textStyle(box, font);
  const shrinks = box.mode !== "annotation";

  // biome-ignore lint/correctness/useExhaustiveDependencies: re-measure whenever what the text looks like changes
  useLayoutEffect(() => {
    const el = textRef.current;
    if (!el) return;
    let next = 1;
    if (shrinks) {
      const transform = el.style.transform;
      el.style.transform = "none";
      next = fitTextScale(
        (width) => {
          el.style.width = `${width}px`;
          return el.offsetHeight;
        },
        w,
        h,
      );
      el.style.transform = transform;
      el.style.width = `${w / next}px`;
    }
    setScale((current) => (Math.abs(current - next) > 1e-3 ? next : current));
  }, [
    box.text,
    w,
    h,
    inset,
    shrinks,
    style.fontFamily,
    style.fontWeight,
    style.fontStyle,
    box.size,
    box.lineHeight,
  ]);

  useEffect(() => {
    setFitScale(box.id, scale);
  }, [box.id, scale, setFitScale]);
  useEffect(() => () => setFitScale(box.id, null), [box.id, setFitScale]);

  const overflow = shrinks && scale < 0.999;
  const badge = OVERFLOW_BADGE_PX / geometry.scale;
  return (
    <div
      aria-hidden="true"
      dir="auto"
      data-testid="pe-text-box"
      data-fit-scale={scale.toFixed(3)}
      className="pointer-events-none"
      style={{ ...frameStyle(box), overflow: "hidden" }}
    >
      <div
        ref={textRef}
        dir="auto"
        style={{
          ...style,
          position: "absolute",
          left: -inset,
          top: -inset,
          width: w / scale,
          padding: inset,
          boxSizing: "border-box",
          transform: scale < 1 ? `scale(${scale})` : undefined,
          transformOrigin: "0 0",
        }}
      >
        {box.text}
      </div>
      {overflow && (
        <span
          data-testid="pe-text-overflow"
          title={t.pdfEditor.textBox.overflowBadge}
          className="absolute flex items-center justify-center rounded-full bg-amber-500 text-white"
          style={{
            right: 0,
            bottom: 0,
            width: badge,
            height: badge,
            fontSize: badge * 0.7,
            lineHeight: 1,
          }}
        >
          <Minimize2 width={badge * 0.7} height={badge * 0.7} strokeWidth={2.5} />
        </span>
      )}
    </div>
  );
}

let plaintextOnly: boolean | null = null;
/** Chromium and Safari take contenteditable="plaintext-only"; others fall back to "true". */
function editableMode(): "plaintext-only" | "true" {
  if (plaintextOnly === null) {
    const probe = document.createElement("div");
    try {
      probe.contentEditable = "plaintext-only";
      plaintextOnly = probe.contentEditable === "plaintext-only";
    } catch {
      plaintextOnly = false;
    }
  }
  return plaintextOnly ? "plaintext-only" : "true";
}

/** The typed text: innerText ends with an extra newline when the last line is empty. */
export function editableText(el: HTMLElement): string {
  return el.innerText.replace(/\r\n?/g, "\n").replace(/\n$/, "");
}

function placeCaretAtEnd(el: HTMLElement) {
  const range = document.createRange();
  range.selectNodeContents(el);
  range.collapse(false);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

function TextBoxEditor({
  object,
  editing,
  style,
}: {
  object: TextBox;
  editing: TextEditing;
  style: CSSProperties;
}) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDivElement>(null);
  // The DOM owns the text while typing: React writes it once, so re-renders
  // from the store never move the caret.
  const initial = useRef(object.text);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.textContent = initial.current;
    el.focus({ preventScroll: true });
    placeCaretAtEnd(el);
  }, []);

  const onInput = () => {
    const el = ref.current;
    if (!el) return;
    const store = usePdfEditorStore.getState();
    const current = store.doc.objects.find((o) => o.id === object.id);
    if (current?.type !== "textBox") return;
    const text = editableText(el);
    // Grow downwards to fit the text; the width stays as drawn.
    const borders = el.offsetHeight - el.clientHeight;
    const needed = el.scrollHeight + borders;
    const height = current.rect.y1 - current.rect.y0;
    const rect =
      needed > height + 0.5 ? { ...current.rect, y1: current.rect.y0 + needed } : current.rect;
    store.updateObject(
      object.id,
      { text, rect },
      { coalesceKey: editing.key, coalesceWindowMs: Number.POSITIVE_INFINITY },
    );
  };

  return (
    // biome-ignore lint/a11y/useSemanticElements: a rich text box positioned in page space, not a form field
    <div
      ref={ref}
      role="textbox"
      aria-multiline="true"
      aria-label={t.pdfEditor.textBox.editLabel}
      tabIndex={0}
      contentEditable={editableMode()}
      suppressContentEditableWarning
      spellCheck
      dir="auto"
      data-pe-editing="text"
      data-testid="pe-text-editor"
      data-placeholder={t.pdfEditor.textBox.placeholder}
      className="pdf-editor-text-editor"
      style={{
        ...style,
        pointerEvents: "auto",
        overflow: "visible",
        outline: "none",
        cursor: "text",
      }}
      onInput={onInput}
      onBlur={() => finishTextEditing()}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          ref.current?.blur();
        }
      }}
    />
  );
}

export function TextBoxObject({ object, geometry }: ObjectRendererProps) {
  const box = object as TextBox;
  const previewFont = usePreviewFont(box.font);
  const font = box.mode === "annotation" ? base14FontCss(box.font) : previewFont;
  const editing = useEditingStore((s) => (s.text?.id === box.id ? s.text : null));
  if (editing) {
    // Typing shows the text at full size in a box that grows to hold it; the
    // border-box frame starts the text at the border width, as the server does.
    const style = { ...frameStyle(box), ...textStyle(box, font) };
    return <TextBoxEditor object={box} editing={editing} style={style} />;
  }
  return <TextBoxView box={box} font={font} geometry={geometry} />;
}
