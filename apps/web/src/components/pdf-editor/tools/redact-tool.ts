import { normalizeRect } from "@snapotter/shared";
import { newId } from "@/lib/pdf-editor/ids";
import { areaRedaction, redactionStyle } from "@/lib/pdf-editor/redaction";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { boxTool } from "./box-tool";
import { registerToolHandler } from "./tool-handlers";

// Area mode: a dragged box becomes one mark. Text mode turns the capture layer
// off (capturesPointer) and marks the selected text on release instead.
registerToolHandler(
  "redact",
  boxTool("crosshair", ({ geometry, start, end, sized }) => {
    if (!sized) return;
    const store = usePdfEditorStore.getState();
    store.addObject(
      areaRedaction(
        geometry.pageId,
        normalizeRect(start, end),
        redactionStyle(store.toolOptions),
        newId(),
      ),
    );
  }),
);
