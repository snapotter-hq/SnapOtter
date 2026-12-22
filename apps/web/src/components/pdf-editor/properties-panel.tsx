import type { EditObject } from "@snapotter/shared";
import { type ComponentType, useMemo } from "react";
import { useTranslation } from "@/contexts/i18n-context";
import { isMarkupSubtype } from "@/lib/pdf-editor/markup";
import { cn } from "@/lib/utils";
import {
  type PdfEditorToolId,
  selectEditableObjects,
  usePdfEditorStore,
} from "@/stores/pdf-editor-store";
import { CropProperties } from "./properties/crop-properties";
import {
  EraserToolProperties,
  InkToolProperties,
  MeasureToolProperties,
  ShapeToolProperties,
  StampToolProperties,
} from "./properties/draw-tool-properties";
import { FormToolProperties } from "./properties/form-tool-properties";
import { MarkupToolProperties } from "./properties/markup-properties";
import { NoteToolProperties } from "./properties/note-properties";
import { RedactToolProperties } from "./properties/redaction-properties";
import { PROPERTY_SECTIONS, propertySectionKey } from "./properties/registry";
import { SelectionSummary } from "./properties/selection-summary";
import { SignToolProperties } from "./properties/sign-tool-properties";

/** The drawing tools' options panels: the look of the next object. */
const DRAW_TOOL_PANELS: Partial<Record<PdfEditorToolId, ComponentType>> = {
  ink: InkToolProperties,
  eraser: EraserToolProperties,
  shape: ShapeToolProperties,
  stamp: StampToolProperties,
  measure: MeasureToolProperties,
  form: FormToolProperties,
  signature: SignToolProperties,
};

/** The right column (or phone sheet): the section registered for the selection. */
export function PropertiesPanel({ className }: { className?: string }) {
  const { t } = useTranslation();
  const objects = usePdfEditorStore(selectEditableObjects);
  const selection = usePdfEditorStore((s) => s.selection);
  const selected = useMemo(() => {
    const byId = new Map(objects.map((object) => [object.id, object]));
    return selection.map((id) => byId.get(id)).filter((o): o is EditObject => o !== undefined);
  }, [objects, selection]);
  const tool = usePdfEditorStore((s) => s.tool);
  // The crop tool's options replace the selection's sections: nothing is selectable while cropping.
  const cropping = tool === "crop";
  const key = propertySectionKey(selected);
  // With nothing selected, a markup or note tool shows the style its next object gets.
  // A drawing tool's options show whatever is selected: they set the next object,
  // and the select tool edits the objects already drawn.
  const DrawPanel = DRAW_TOOL_PANELS[tool];
  const toolStyle =
    selected.length === 0 && isMarkupSubtype(tool) ? (
      <MarkupToolProperties subtype={tool} />
    ) : selected.length === 0 && tool === "note" ? (
      <NoteToolProperties />
    ) : selected.length === 0 && tool === "redact" ? (
      <RedactToolProperties />
    ) : DrawPanel ? (
      <DrawPanel />
    ) : null;
  const Section = cropping ? CropProperties : (PROPERTY_SECTIONS[key] ?? SelectionSummary);

  return (
    <aside
      aria-label={t.pdfEditor.properties.title}
      data-testid="pe-properties"
      data-section={cropping ? "crop" : toolStyle ? `tool:${tool}` : key}
      className={cn("flex min-h-0 flex-col overflow-y-auto bg-card", className)}
    >
      <h2 className="px-3 pt-3 pb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        {t.pdfEditor.properties.title}
      </h2>
      {toolStyle ?? <Section objects={selected} />}
    </aside>
  );
}
