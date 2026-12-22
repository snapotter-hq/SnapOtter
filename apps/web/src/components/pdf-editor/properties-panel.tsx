import type { EditObject } from "@snapotter/shared";
import { useMemo } from "react";
import { useTranslation } from "@/contexts/i18n-context";
import { isMarkupSubtype } from "@/lib/pdf-editor/markup";
import { cn } from "@/lib/utils";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { CropProperties } from "./properties/crop-properties";
import { MarkupToolProperties } from "./properties/markup-properties";
import { NoteToolProperties } from "./properties/note-properties";
import { PROPERTY_SECTIONS, propertySectionKey } from "./properties/registry";
import { SelectionSummary } from "./properties/selection-summary";

/** The right column (or phone sheet): the section registered for the selection. */
export function PropertiesPanel({ className }: { className?: string }) {
  const { t } = useTranslation();
  const objects = usePdfEditorStore((s) => s.doc.objects);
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
  const toolStyle =
    selected.length === 0 && isMarkupSubtype(tool) ? (
      <MarkupToolProperties subtype={tool} />
    ) : selected.length === 0 && tool === "note" ? (
      <NoteToolProperties />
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
