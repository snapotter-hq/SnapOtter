import { DEFAULT_PDF_EDITOR_FONT, type EditObject } from "@snapotter/shared";
import { newId } from "@/lib/pdf-editor/ids";
import {
  DEFAULT_TEXT_BOX_SIZE,
  uprightBoxAt,
  uprightBoxFromDrag,
} from "@/lib/pdf-editor/placement";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { startTextEditing } from "../editing-store";
import { pageBox } from "../image-insert";
import { boxTool } from "./box-tool";
import { registerToolHandler } from "./tool-handlers";

type TextBox = Extract<EditObject, { type: "textBox" }>;

/** The look a new text box starts with; the properties panel remembers the last one used. */
export type TextBoxStyle = Pick<
  TextBox,
  | "font"
  | "size"
  | "color"
  | "align"
  | "lineHeight"
  | "underline"
  | "background"
  | "border"
  | "opacity"
  | "mode"
>;

export const DEFAULT_TEXT_BOX_STYLE: TextBoxStyle = {
  font: { family: DEFAULT_PDF_EDITOR_FONT, bold: false, italic: false },
  size: 14,
  color: "#000000",
  align: "left",
  lineHeight: 1.2,
  underline: false,
  background: null,
  border: null,
  opacity: 1,
  mode: "content",
};

export const TEXT_BOX_STYLE_OPTION = "textBoxStyle";

export function currentTextBoxStyle(): TextBoxStyle {
  const remembered = usePdfEditorStore.getState().toolOptions[TEXT_BOX_STYLE_OPTION];
  return { ...DEFAULT_TEXT_BOX_STYLE, ...(remembered as Partial<TextBoxStyle> | undefined) };
}

registerToolHandler(
  "textBox",
  boxTool("text", ({ geometry, start, end, sized }) => {
    const store = usePdfEditorStore.getState();
    const pageRef = store.doc.pages.find((page) => page.id === geometry.pageId);
    const page = pageBox(geometry.pageId);
    if (!pageRef || !page) return;
    const box = sized
      ? uprightBoxFromDrag(start, end, pageRef.rotate)
      : uprightBoxAt(start, DEFAULT_TEXT_BOX_SIZE, pageRef.rotate, page);
    const object: TextBox = {
      id: newId(),
      pageId: geometry.pageId,
      type: "textBox",
      rect: box.rect,
      rotation: box.rotation,
      text: "",
      ...currentTextBoxStyle(),
    };
    // Creating the box and typing into it are one undo step.
    const key = `text:${object.id}`;
    store.addObject(object, { coalesceKey: key, coalesceWindowMs: Number.POSITIVE_INFINITY });
    startTextEditing(object.id, key);
  }),
);
