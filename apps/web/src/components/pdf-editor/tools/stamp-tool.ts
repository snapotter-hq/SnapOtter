import { stampChoice } from "@/lib/pdf-editor/stamps";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { placeStamp } from "../stamp-actions";
import { boxTool } from "./box-tool";
import { registerToolHandler } from "./tool-handlers";

// A click places the chosen stamp at its default size; a dragged box sizes it.
registerToolHandler(
  "stamp",
  boxTool("copy", ({ geometry, start, end, sized }) => {
    placeStamp(stampChoice(usePdfEditorStore.getState().toolOptions), {
      pageId: geometry.pageId,
      start,
      end,
      sized,
    });
  }),
);
