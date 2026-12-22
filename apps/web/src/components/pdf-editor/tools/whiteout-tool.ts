import { type EditObject, normalizeRect } from "@snapotter/shared";
import { newId } from "@/lib/pdf-editor/ids";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { boxTool } from "./box-tool";
import { registerToolHandler } from "./tool-handlers";

export const WHITEOUT_COLOR_OPTION = "whiteoutColor";

registerToolHandler(
  "whiteout",
  boxTool("crosshair", ({ geometry, start, end, sized }) => {
    if (!sized) return;
    const store = usePdfEditorStore.getState();
    const color = (store.toolOptions[WHITEOUT_COLOR_OPTION] as string | undefined) ?? "#ffffff";
    const object: EditObject = {
      id: newId(),
      pageId: geometry.pageId,
      type: "whiteout",
      rect: normalizeRect(start, end),
      color,
    };
    store.addObject(object, { select: true });
  }),
);
