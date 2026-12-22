import { Trash2, X } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "@/contexts/i18n-context";
import {
  NOTE_COLOR_PRESETS,
  NOTE_ICONS,
  NOTE_STYLE_KEY,
  type NoteIcon,
  type NoteStyle,
  noteStyle,
} from "@/lib/pdf-editor/markup";
import { cn } from "@/lib/utils";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { deleteAnnotation } from "./comment-actions";
import { useCommentStore } from "./comment-store";
import { CommentThreadEditor, useCommentEntry } from "./comment-thread";

const EDGE_PX = 8;
const GAP_PX = 8;
const WIDTH_PX = 288;

/** Note icon and colour pickers, shared with the note properties. */
export function NoteStyleFields({
  value,
  onChange,
  idPrefix,
}: {
  value: NoteStyle;
  onChange: (patch: Partial<NoteStyle>) => void;
  idPrefix: string;
}) {
  const { t } = useTranslation();
  const labels = t.pdfEditor.note;
  const current = value.color.toLowerCase();
  return (
    <div className="flex flex-wrap items-center gap-2">
      <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
        {labels.icon}
        <select
          data-testid={`${idPrefix}-icon`}
          value={value.icon}
          onChange={(event) => onChange({ icon: event.target.value as NoteIcon })}
          className="h-8 rounded-md border border-border bg-background px-2 text-xs text-foreground"
        >
          {NOTE_ICONS.map((icon) => (
            <option key={icon} value={icon}>
              {labels.icons[icon]}
            </option>
          ))}
        </select>
      </label>
      <fieldset aria-label={labels.color} className="flex items-center gap-1">
        {NOTE_COLOR_PRESETS.map((color) => (
          <button
            key={color}
            type="button"
            aria-label={color}
            title={color}
            aria-pressed={current === color}
            data-testid={`${idPrefix}-color-${color.slice(1)}`}
            onClick={() => onChange({ color })}
            className={cn(
              "h-6 w-6 rounded-full border border-border",
              current === color && "ring-2 ring-primary ring-offset-1",
            )}
            style={{ background: color }}
          />
        ))}
      </fieldset>
    </div>
  );
}

/** Restyle a note and remember the style for the next one. */
export function restyleNote(noteId: string, patch: Partial<NoteStyle>): void {
  const store = usePdfEditorStore.getState();
  store.updateObject(noteId, patch);
  store.setToolOptions({ [NOTE_STYLE_KEY]: { ...noteStyle(store.toolOptions), ...patch } });
}

/**
 * The comment editor that opens next to an annotation object on the page (a
 * new sticky note, or a highlight made with "Comment"). Fixed to the window
 * beside the object's icon or marks, nudged back inside the window, and
 * following the page as it scrolls.
 */
export function CommentPopup() {
  const { t } = useTranslation();
  const labels = t.pdfEditor.comments;
  const popupId = useCommentStore((s) => s.popupId);
  const close = useCommentStore((s) => s.closePopup);
  const object = usePdfEditorStore((s) =>
    popupId ? s.doc.objects.find((o) => o.id === popupId) : undefined,
  );
  const entry = useCommentEntry(popupId ? { kind: "object", objectId: popupId } : null);
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);

  // The object went away (undo, delete): nothing left to comment on.
  useEffect(() => {
    if (popupId && !object) close();
  }, [popupId, object, close]);

  const place = useCallback(() => {
    const el = ref.current;
    const anchor = popupId
      ? document.querySelector(`[data-pe-comment-anchor="${CSS.escape(popupId)}"]`)
      : null;
    if (!el || !anchor) {
      setPosition(null);
      return;
    }
    const box = anchor.getBoundingClientRect();
    const { width, height } = el.getBoundingClientRect();
    const fitsRight = box.right + GAP_PX + width <= window.innerWidth - EDGE_PX;
    const left = fitsRight ? box.right + GAP_PX : box.left - GAP_PX - width;
    setPosition({
      left: Math.max(EDGE_PX, Math.min(left, window.innerWidth - width - EDGE_PX)),
      top: Math.max(EDGE_PX, Math.min(box.top, window.innerHeight - height - EDGE_PX)),
    });
  }, [popupId]);

  useLayoutEffect(() => {
    if (object) place();
  }, [object, place]);

  // Focus moves in once the popup is placed: a hidden element cannot take focus.
  const placed = position !== null;
  useEffect(() => {
    const el = ref.current;
    if (!placed || !el || el.contains(document.activeElement)) return;
    el.querySelector<HTMLTextAreaElement>("textarea")?.focus({ preventScroll: true });
  }, [placed]);

  useEffect(() => {
    if (!popupId) return;
    const onScroll = () => place();
    const onDown = (event: PointerEvent) => {
      const target = event.target as Element;
      if (ref.current?.contains(target)) return;
      if (target.closest?.(`[data-pe-hit="${CSS.escape(popupId)}"]`)) return;
      close();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && ref.current?.contains(document.activeElement)) {
        event.preventDefault();
        close();
      }
    };
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onScroll);
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onScroll);
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("keydown", onKey);
    };
  }, [popupId, place, close]);

  if (!popupId || !object || !entry) return null;
  return (
    <div
      ref={ref}
      role="dialog"
      aria-label={object.type === "note" ? t.pdfEditor.tools.note : labels.title}
      data-testid="pe-comment-popup"
      data-object-id={object.id}
      className="fixed z-50 flex max-w-[calc(100vw-16px)] flex-col gap-2 rounded-lg border border-border bg-popover p-3 text-popover-foreground shadow-lg"
      style={{
        width: WIDTH_PX,
        ...(position ? position : { left: 0, top: 0, visibility: "hidden" }),
      }}
    >
      <div className="flex items-center gap-1">
        <h2 className="min-w-0 flex-1 truncate text-xs font-semibold text-muted-foreground">
          {object.type === "note" ? t.pdfEditor.tools.note : labels.title}
        </h2>
        <button
          type="button"
          aria-label={labels.delete}
          title={labels.delete}
          data-testid="pe-comment-popup-delete"
          onClick={() => {
            close();
            deleteAnnotation({ kind: "object", objectId: object.id });
          }}
          className="flex h-7 w-7 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <Trash2 size={14} />
        </button>
        <button
          type="button"
          aria-label={labels.done}
          title={labels.done}
          data-testid="pe-comment-popup-close"
          onClick={close}
          className="flex h-7 w-7 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <X size={14} />
        </button>
      </div>
      {object.type === "note" && (
        <NoteStyleFields
          value={{ icon: object.icon as NoteIcon, color: object.color }}
          onChange={(patch) => restyleNote(object.id, patch)}
          idPrefix="pe-comment-popup"
        />
      )}
      <CommentThreadEditor entry={entry} idPrefix="pe-comment-popup" showReplies={false} />
    </div>
  );
}
