import type { EditObject } from "@snapotter/shared";
import { useMemo } from "react";
import { useTranslation } from "@/contexts/i18n-context";
import { cn } from "@/lib/utils";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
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
  const key = propertySectionKey(selected);
  const Section = PROPERTY_SECTIONS[key] ?? SelectionSummary;

  return (
    <aside
      aria-label={t.pdfEditor.properties.title}
      data-testid="pe-properties"
      data-section={key}
      className={cn("flex min-h-0 flex-col overflow-y-auto bg-card", className)}
    >
      <h2 className="px-3 pt-3 pb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        {t.pdfEditor.properties.title}
      </h2>
      <Section objects={selected} />
    </aside>
  );
}
