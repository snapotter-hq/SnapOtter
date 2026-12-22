import { Eye, EyeOff } from "lucide-react";
import { useTranslation } from "@/contexts/i18n-context";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import type { LeftPanelTabProps } from "../left-panel-tabs";
import { PanelEmpty } from "./panel-empty";

/** Read-only layer list from inspect; toggling visibility comes with the layers task. */
export function LayersPanel(_props: LeftPanelTabProps) {
  const { t } = useTranslation();
  const layers = usePdfEditorStore((s) => s.inspect.document?.layers ?? []);
  if (layers.length === 0) {
    return <PanelEmpty testId="pe-panel-layers">{t.pdfEditor.panels.layersEmpty}</PanelEmpty>;
  }
  return (
    <ul data-testid="pe-panel-layers" className="flex h-full flex-col gap-1 overflow-y-auto p-2">
      {layers.map((layer) => (
        <li key={layer.xref} className="flex items-center gap-2 rounded px-2 py-1.5 text-sm">
          {layer.on ? (
            <Eye size={14} className="shrink-0 text-muted-foreground" aria-hidden="true" />
          ) : (
            <EyeOff size={14} className="shrink-0 text-muted-foreground" aria-hidden="true" />
          )}
          <span className="min-w-0 flex-1 truncate text-foreground">{layer.name}</span>
          <span className="sr-only">
            {layer.on ? t.pdfEditor.panels.layerOn : t.pdfEditor.panels.layerOff}
          </span>
        </li>
      ))}
    </ul>
  );
}
