import { normalizeRect, type Point, type Rect } from "@snapotter/shared";
import { inspectForRef } from "@/lib/pdf-editor/inspect-pages";
import { existingLinks } from "@/lib/pdf-editor/links";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { useEditingStore } from "../editing-store";
import { boxTool } from "./box-tool";
import { registerToolHandler } from "./tool-handlers";

const inside = (r: Rect, p: Point) => p.x >= r.x0 && p.x <= r.x1 && p.y >= r.y0 && p.y <= r.y1;

/**
 * Drag a box to make a link. A click on a link (one made here, or one the PDF
 * already had) opens it for editing.
 */
registerToolHandler(
  "link",
  boxTool("crosshair", ({ geometry, start, end, sized }) => {
    const editing = useEditingStore.getState();
    if (sized) {
      editing.openLinkDialog({
        mode: "create",
        pageId: geometry.pageId,
        rect: normalizeRect(start, end),
      });
      return;
    }
    const state = usePdfEditorStore.getState();
    const own = state.doc.objects
      .filter((o) => o.pageId === geometry.pageId && o.type === "link")
      .reverse()
      .find((o) => o.type === "link" && inside(o.rect, start));
    if (own) {
      state.select([own.id]);
      editing.openLinkDialog({ mode: "edit", objectId: own.id });
      return;
    }
    const pageRef = state.doc.pages.find((page) => page.id === geometry.pageId);
    if (pageRef?.kind !== "source") return;
    const original = existingLinks(
      pageRef,
      inspectForRef(pageRef, state.inspect.pages),
      state.doc.objects,
    )
      .reverse()
      .find((link) => inside(link.rect, start));
    if (original) {
      editing.openLinkDialog({ mode: "existing", pageId: geometry.pageId, xref: original.xref });
    }
  }),
);
