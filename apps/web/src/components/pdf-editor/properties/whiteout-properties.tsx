import type { EditObject } from "@snapotter/shared";
import { Info } from "lucide-react";
import { useTranslation } from "@/contexts/i18n-context";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { WHITEOUT_COLOR_OPTION } from "../tools/whiteout-tool";
import { ColorField, FILL_COLOR_PRESETS, SectionStack } from "./controls";
import type { PropertySectionProps } from "./registry";

type Whiteout = Extract<EditObject, { type: "whiteout" }>;

export function WhiteoutProperties({ objects }: PropertySectionProps) {
  const { t } = useTranslation();
  const labels = t.pdfEditor.whiteout;
  const whiteout = objects[0] as Whiteout | undefined;
  if (!whiteout) return null;
  return (
    <SectionStack testId="pe-properties-whiteout">
      <ColorField
        id="pe-whiteout-color"
        label={labels.color}
        value={whiteout.color}
        presets={FILL_COLOR_PRESETS}
        onChange={(color) => {
          if (!color) return;
          const store = usePdfEditorStore.getState();
          store.updateObject(whiteout.id, { color }, { coalesceKey: `props:${whiteout.id}:color` });
          store.setToolOptions({ [WHITEOUT_COLOR_OPTION]: color });
        }}
      />
      <p
        data-testid="pe-whiteout-explainer"
        className="flex gap-2 rounded-md bg-muted p-2 text-xs text-muted-foreground"
      >
        <Info size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
        <span>{labels.explainer}</span>
      </p>
    </SectionStack>
  );
}
