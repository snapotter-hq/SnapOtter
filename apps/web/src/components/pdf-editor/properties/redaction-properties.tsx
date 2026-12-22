import { ShieldAlert, SquareDashedMousePointer, TextSelect } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "@/contexts/i18n-context";
import {
  MAX_OVERLAY_LENGTH,
  REDACT_FILL_OPTION,
  REDACT_MODE_OPTION,
  REDACT_OVERLAY_OPTION,
  type RedactionObject,
  type RedactMode,
  redactionStyle,
  redactMode,
} from "@/lib/pdf-editor/redaction";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { useRedactionUi } from "../redaction-store";
import { ColorField, Section, SectionStack, ToggleButton } from "./controls";
import type { PropertySectionProps } from "./registry";

const REDACT_FILL_PRESETS = ["#000000", "#ffffff", "#4b5563", "#dc2626", "#2563eb"];

function OverlayField({
  id,
  value,
  onChange,
}: {
  id: string;
  value: string;
  onChange: (text: string) => void;
}) {
  const { t } = useTranslation();
  const labels = t.pdfEditor.redact;
  return (
    <Section title={labels.overlay}>
      <input
        type="text"
        id={id}
        data-testid={id}
        data-owns-keys="true"
        aria-label={labels.overlay}
        maxLength={MAX_OVERLAY_LENGTH}
        placeholder={labels.overlayPlaceholder}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="h-9 rounded-md border border-border bg-background px-2 text-sm text-foreground"
      />
      <p className="text-xs text-muted-foreground">{labels.overlayHint}</p>
    </Section>
  );
}

/** "Preview redactions": marks drawn as the filled boxes the save paints. */
export function RedactPreviewToggle({ testId }: { testId: string }) {
  const { t } = useTranslation();
  const preview = useRedactionUi((s) => s.preview);
  return (
    <label className="flex items-center gap-2 text-sm text-foreground">
      <input
        type="checkbox"
        data-testid={testId}
        checked={preview}
        onChange={(event) => useRedactionUi.getState().setPreview(event.target.checked)}
        className="h-4 w-4 accent-primary"
      />
      {t.pdfEditor.redact.preview}
    </label>
  );
}

/** One selected redaction mark: its fill and overlay label. */
export function RedactionProperties({ objects }: PropertySectionProps) {
  const { t } = useTranslation();
  const labels = t.pdfEditor.redact;
  const mark = objects[0] as RedactionObject | undefined;
  if (!mark) return null;
  const update = (patch: Partial<Pick<RedactionObject, "fill" | "overlayText">>, key: string) => {
    const store = usePdfEditorStore.getState();
    store.updateObject(mark.id, patch, { coalesceKey: `props:${mark.id}:${key}` });
  };
  return (
    <SectionStack testId="pe-properties-redaction">
      <p
        data-testid="pe-redaction-note"
        className="flex gap-2 rounded-md bg-destructive/10 p-2 text-xs text-foreground"
      >
        <ShieldAlert size={14} className="mt-0.5 shrink-0 text-destructive" aria-hidden="true" />
        <span>{labels.markNote}</span>
      </p>
      <ColorField
        id="pe-redaction-fill"
        label={labels.fill}
        value={mark.fill}
        presets={REDACT_FILL_PRESETS}
        onChange={(fill) => {
          if (!fill) return;
          update({ fill }, "fill");
          usePdfEditorStore.getState().setToolOptions({ [REDACT_FILL_OPTION]: fill });
        }}
      />
      <OverlayField
        id="pe-redaction-overlay"
        value={mark.overlayText}
        onChange={(overlayText) => update({ overlayText }, "overlay")}
      />
      <RedactPreviewToggle testId="pe-redaction-preview" />
    </SectionStack>
  );
}

/** The Redact tool's options: how it marks, and the look of the next mark. */
export function RedactToolProperties() {
  const { t } = useTranslation();
  const labels = t.pdfEditor.redact;
  const options = usePdfEditorStore((s) => s.toolOptions);
  const mode = redactMode(options);
  const style = redactionStyle(options);
  const setOption = (patch: Record<string, unknown>) =>
    usePdfEditorStore.getState().setToolOptions(patch);
  const modes: Array<{ id: RedactMode; icon: ReactNode; label: string }> = [
    { id: "area", icon: <SquareDashedMousePointer />, label: labels.modeArea },
    { id: "text", icon: <TextSelect />, label: labels.modeText },
  ];
  return (
    <SectionStack testId="pe-properties-redact-tool">
      <Section title={labels.modeLabel}>
        <div className="flex gap-1">
          {modes.map((entry) => (
            <ToggleButton
              key={entry.id}
              label={entry.label}
              pressed={mode === entry.id}
              testId={`pe-redact-mode-${entry.id}`}
              onClick={() => setOption({ [REDACT_MODE_OPTION]: entry.id })}
            >
              {entry.icon}
            </ToggleButton>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">
          {mode === "area" ? labels.areaHint : labels.textHint}
        </p>
      </Section>
      <ColorField
        id="pe-redact-fill"
        label={labels.fill}
        value={style.fill}
        presets={REDACT_FILL_PRESETS}
        onChange={(fill) => fill && setOption({ [REDACT_FILL_OPTION]: fill })}
      />
      <OverlayField
        id="pe-redact-overlay"
        value={style.overlayText}
        onChange={(text) => setOption({ [REDACT_OVERLAY_OPTION]: text })}
      />
      <RedactPreviewToggle testId="pe-redact-preview-tool" />
      <p className="flex gap-2 rounded-md bg-destructive/10 p-2 text-xs text-foreground">
        <ShieldAlert size={14} className="mt-0.5 shrink-0 text-destructive" aria-hidden="true" />
        <span>{labels.explainer}</span>
      </p>
    </SectionStack>
  );
}
