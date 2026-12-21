import { normalizeRect } from "@snapotter/shared";
import { openImagePicker } from "../image-insert";
import { boxTool } from "./box-tool";
import { registerToolHandler } from "./tool-handlers";

// A click places the picture centred there; a dragged box fits it inside.
registerToolHandler(
  "image",
  boxTool("copy", ({ geometry, start, end, sized }) => {
    openImagePicker(
      sized
        ? { pageId: geometry.pageId, point: null, target: normalizeRect(start, end) }
        : { pageId: geometry.pageId, point: start },
    );
  }),
);
