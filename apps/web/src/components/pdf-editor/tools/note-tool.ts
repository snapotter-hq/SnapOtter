import type { EditObject } from "@snapotter/shared";
import { EMPTY_META } from "@/lib/pdf-editor/comments";
import { NOTE_ICON_SIZE } from "@/lib/pdf-editor/hit-test";
import { newId } from "@/lib/pdf-editor/ids";
import { noteStyle } from "@/lib/pdf-editor/markup";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { useCommentStore } from "../comment-store";
import { pageBox } from "../image-insert";
import { boxTool } from "./box-tool";
import { registerToolHandler } from "./tool-handlers";

type Note = Extract<EditObject, { type: "note" }>;

/** Top-left of a note icon centred on `p`, kept inside the page. */
export function notePointAt(
  p: { x: number; y: number },
  page: { x0: number; y0: number; x1: number; y1: number } | null,
) {
  const half = NOTE_ICON_SIZE / 2;
  const x = p.x - half;
  const y = p.y - half;
  if (!page) return { x, y };
  return {
    x: Math.min(Math.max(x, page.x0), page.x1 - NOTE_ICON_SIZE),
    y: Math.min(Math.max(y, page.y0), page.y1 - NOTE_ICON_SIZE),
  };
}

registerToolHandler(
  "note",
  boxTool("crosshair", ({ geometry, end }) => {
    const store = usePdfEditorStore.getState();
    const style = noteStyle(store.toolOptions);
    const object: Note = {
      id: newId(),
      pageId: geometry.pageId,
      type: "note",
      point: notePointAt(end, pageBox(geometry.pageId)),
      color: style.color,
      icon: style.icon,
      meta: { ...EMPTY_META, createdAt: new Date().toISOString() },
    };
    store.addObject(object, { select: true });
    useCommentStore.getState().openPopup(object.id);
  }),
);
