import { Eye, EyeOff } from "lucide-react";
import { useEffect } from "react";
import { useTranslation } from "@/contexts/i18n-context";
import { format } from "@/lib/format";
import { layerStates, setLayerVisible } from "@/lib/pdf-editor/layers";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { useLayersStore } from "../layers-store";
import type { LeftPanelTabProps } from "../left-panel-tabs";
import { usePdfDocuments } from "../pdf-documents-context";
import { PanelEmpty } from "./panel-empty";

/**
 * Optional content layers of the opened PDF. Toggling re-renders the pages
 * through pdf.js; it is a view setting only, the saved file is not changed.
 */
export function LayersPanel(_props: LeftPanelTabProps) {
  const { t } = useTranslation();
  const labels = t.pdfEditor.documentTools.layers;
  const layers = usePdfEditorStore((s) => s.inspect.document?.layers);
  const states = useLayersStore((s) => s.states);
  const apply = useLayersStore((s) => s.apply);
  const proxy = usePdfDocuments().get("base")?.proxy;

  useEffect(() => {
    if (!proxy || !layers || layers.length === 0 || useLayersStore.getState().version > 0) return;
    let cancelled = false;
    void layerStates(
      proxy,
      layers.map((l) => l.xref),
    ).then((initial) => {
      if (!cancelled && useLayersStore.getState().version === 0) {
        useLayersStore.setState({ states: initial });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [proxy, layers]);

  if (!layers || layers.length === 0) {
    return <PanelEmpty testId="pe-panel-layers">{t.pdfEditor.panels.layersEmpty}</PanelEmpty>;
  }

  const toggle = async (xref: number, visible: boolean) => {
    if (!proxy) return;
    await setLayerVisible(proxy, xref, visible);
    apply(
      await layerStates(
        proxy,
        layers.map((l) => l.xref),
      ),
    );
  };

  return (
    <div data-testid="pe-panel-layers" className="flex h-full flex-col">
      <p className="shrink-0 px-3 pb-2 text-xs text-muted-foreground">{labels.hint}</p>
      <ul className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-2 pb-2">
        {layers.map((layer, index) => {
          const on = states.get(layer.xref) ?? layer.on;
          const name = layer.name || format(labels.unnamed, { n: index + 1 });
          return (
            <li key={layer.xref}>
              <button
                type="button"
                data-testid="pe-layer-toggle"
                aria-pressed={on}
                aria-label={format(on ? labels.hide : labels.show, { name })}
                onClick={() => void toggle(layer.xref, !on)}
                className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-start text-sm hover:bg-muted"
              >
                {on ? (
                  <Eye size={14} className="shrink-0 text-muted-foreground" aria-hidden="true" />
                ) : (
                  <EyeOff size={14} className="shrink-0 text-muted-foreground" aria-hidden="true" />
                )}
                <span className="min-w-0 flex-1 truncate text-foreground">{name}</span>
                <span className="sr-only">
                  {on ? t.pdfEditor.panels.layerOn : t.pdfEditor.panels.layerOff}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
