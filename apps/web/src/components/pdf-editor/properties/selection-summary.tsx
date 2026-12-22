import { useTranslation } from "@/contexts/i18n-context";
import { format } from "@/lib/format";
import type { PropertySectionProps } from "./registry";

/** Fallback for a selection whose type has no properties section yet. */
export function SelectionSummary({ objects }: PropertySectionProps) {
  const { t } = useTranslation();
  return (
    <p data-testid="pe-properties-selection" className="px-3 py-2 text-sm text-foreground">
      {format(t.pdfEditor.properties.selection, { count: objects.length })}
    </p>
  );
}
