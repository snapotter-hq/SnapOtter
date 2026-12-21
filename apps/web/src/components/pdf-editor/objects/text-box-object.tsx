import type { EditObject, FontSpec } from "@snapotter/shared";
import {
  type CSSProperties,
  useEffect,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
} from "react";
import { useTranslation } from "@/contexts/i18n-context";
import { type PreviewFontCss, previewFonts } from "@/lib/pdf-editor/fonts";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { finishTextEditing, type TextEditing, useEditingStore } from "../editing-store";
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

/**
 * The box's look in U-space, matching how the server lays it out with
 * insert_htmlbox: font size in points, the border drawn inside the box, and
 * the text inset by the border width.
 */
function boxStyle(object: TextBox, font: PreviewFontCss): CSSProperties {
  const { rect } = object;
  const border = object.border && object.border.width > 0 ? object.border : null;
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
    border: border ? `${border.width}px solid ${border.color}` : "none",
    background: object.background ?? "transparent",
    opacity: object.opacity,
    color: object.color,
    fontFamily: font.fontFamily,
    fontWeight: font.fontWeight,
    fontStyle: font.fontStyle,
    fontSize: object.size,
    lineHeight: object.lineHeight,
    textAlign: object.align,
    textDecoration: object.underline ? "underline" : "none",
    whiteSpace: "pre-wrap",
    overflowWrap: "break-word",
    overflow: "hidden",
  };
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

export function TextBoxObject({ object }: ObjectRendererProps) {
  const box = object as TextBox;
  const font = usePreviewFont(box.font);
  const editing = useEditingStore((s) => (s.text?.id === box.id ? s.text : null));
  const style = boxStyle(box, font);
  if (editing) return <TextBoxEditor object={box} editing={editing} style={style} />;
  return (
    <div
      aria-hidden="true"
      dir="auto"
      data-testid="pe-text-box"
      className="pointer-events-none"
      style={style}
    >
      {box.text}
    </div>
  );
}
