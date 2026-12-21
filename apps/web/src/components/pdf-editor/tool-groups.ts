import {
  Crop,
  Eraser,
  Hand,
  Highlighter,
  ImagePlus,
  Link,
  type LucideIcon,
  MousePointer2,
  Pencil,
  RectangleEllipsis,
  RectangleHorizontal,
  Ruler,
  Shapes,
  Signature,
  Spline,
  SquareX,
  Stamp,
  StickyNote,
  Strikethrough,
  TextCursorInput,
  Type,
  Underline,
} from "lucide-react";
import type { PdfEditorToolId } from "@/stores/pdf-editor-store";

export type ToolGroupId = "edit" | "annotate" | "draw" | "forms" | "sign" | "redact";

export interface ToolEntry {
  id: PdfEditorToolId;
  icon: LucideIcon;
}

export interface ToolGroup {
  id: ToolGroupId;
  tools: ToolEntry[];
}

/** One list for the desktop rail and the mobile tool sheet, so both offer the same tools. */
export const TOOL_GROUPS: readonly ToolGroup[] = [
  {
    id: "edit",
    tools: [
      { id: "select", icon: MousePointer2 },
      { id: "pan", icon: Hand },
      { id: "editText", icon: TextCursorInput },
      { id: "textBox", icon: Type },
      { id: "image", icon: ImagePlus },
      { id: "whiteout", icon: RectangleHorizontal },
      { id: "link", icon: Link },
      { id: "crop", icon: Crop },
    ],
  },
  {
    id: "annotate",
    tools: [
      { id: "highlight", icon: Highlighter },
      { id: "underline", icon: Underline },
      { id: "strikeout", icon: Strikethrough },
      { id: "squiggly", icon: Spline },
      { id: "note", icon: StickyNote },
      { id: "stamp", icon: Stamp },
    ],
  },
  {
    id: "draw",
    tools: [
      { id: "ink", icon: Pencil },
      { id: "eraser", icon: Eraser },
      { id: "shape", icon: Shapes },
      { id: "measure", icon: Ruler },
    ],
  },
  { id: "forms", tools: [{ id: "form", icon: RectangleEllipsis }] },
  { id: "sign", tools: [{ id: "signature", icon: Signature }] },
  { id: "redact", tools: [{ id: "redact", icon: SquareX }] },
];
