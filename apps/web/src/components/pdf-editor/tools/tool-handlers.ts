import type { Point } from "@snapotter/shared";
import { redactMode } from "@/lib/pdf-editor/redaction";
import type { PdfEditorToolId } from "@/stores/pdf-editor-store";
import type { PageGeometry } from "../page-geometry-context";
import type { ViewportActions } from "../viewport-actions-context";

/*
 * Pointer routing contract.
 *
 * Each page stacks: canvas (z0), pdf.js text layer (z1), ObjectLayer (z2),
 * ToolCaptureLayer (z3).
 *
 * - Pass-through tools (TEXT_SELECTION_TOOLS: select, editText and the text
 *   markup tools) leave the capture layer at pointer-events: none. Native
 *   text selection works on the text layer, and objects in the ObjectLayer
 *   opt in with pointer-events: auto to be hit, selected and dragged by their
 *   own handlers.
 * - Every other tool turns the capture layer on (pointer-events: auto,
 *   touch-action: none, pointer capture on down). It receives every pointer
 *   event on the page, objects included, and forwards it to
 *   TOOL_HANDLERS[tool] with the point already in U-space (PDF points, y
 *   down, unrotated crop box), the page geometry, and viewport actions.
 *   A tool with no handler yet still captures, so it never half-selects text.
 * - Handlers are plain objects registered once at module load with
 *   registerToolHandler. They read and write the editor through
 *   usePdfEditorStore.getState(); they keep per-gesture state themselves,
 *   keyed by event.pointerId when it can overlap.
 */

export interface ToolPointerContext {
  /** The pointer in U-space. */
  point: Point;
  /** The pointer in page CSS pixels (top-left of the displayed page). */
  viewportPoint: Point;
  geometry: PageGeometry;
  event: PointerEvent;
  viewport: ViewportActions;
}

export interface ToolHandler {
  /** CSS cursor over the page while the tool is active. */
  cursor: string;
  onPointerDown?: (ctx: ToolPointerContext) => void;
  /** Called for hover as well as drags; check event.buttons for a drag. */
  onPointerMove?: (ctx: ToolPointerContext) => void;
  onPointerUp?: (ctx: ToolPointerContext) => void;
  onPointerCancel?: (ctx: ToolPointerContext) => void;
}

/** Tools that work through native text selection or object hit-testing, not the capture layer. */
export const TEXT_SELECTION_TOOLS: ReadonlySet<PdfEditorToolId> = new Set<PdfEditorToolId>([
  "select",
  "editText",
  "highlight",
  "underline",
  "strikeout",
  "squiggly",
]);

export const TOOL_HANDLERS: Partial<Record<PdfEditorToolId, ToolHandler>> = {};

export function registerToolHandler(id: PdfEditorToolId, handler: ToolHandler): void {
  TOOL_HANDLERS[id] = handler;
}

/**
 * Whether the tool takes the page's pointer events. The Redact tool marks
 * text through native selection in its text mode, so it captures only in
 * area mode.
 */
export function capturesPointer(
  tool: PdfEditorToolId,
  toolOptions: Record<string, unknown> = {},
): boolean {
  if (tool === "redact") return redactMode(toolOptions) === "area";
  return !TEXT_SELECTION_TOOLS.has(tool);
}

/** Cursor for the capture layer; placing tools default to a crosshair. */
export function toolCursor(tool: PdfEditorToolId): string {
  return TOOL_HANDLERS[tool]?.cursor ?? "crosshair";
}
