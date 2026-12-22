import { Eraser, Highlighter, Pencil } from "lucide-react";
import type { ReactNode } from "react";
import { NumberSlider } from "@/components/common/number-slider";
import { useTranslation } from "@/contexts/i18n-context";
import { format } from "@/lib/format";
import {
  INK_COLOR_PRESETS,
  INK_PRESET_OPTION,
  type InkPreset,
  inkStyle,
  inkStylePatch,
  isPointShape,
  SHAPE_KIND_OPTION,
  SHAPE_KINDS,
  SHAPE_STYLE_OPTION,
  type ShapeKind,
  type ShapeStyle,
  shapeKind,
  shapeStyle,
} from "@/lib/pdf-editor/draw";
import {
  MEASURE_COLOR_PRESETS,
  MEASURE_KIND_OPTION,
  MEASURE_KINDS,
  MEASURE_STYLE_OPTION,
  measureKind,
  measureStyle,
} from "@/lib/pdf-editor/measure";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { StampPicker } from "../stamp-picker";
import {
  ActionButton,
  ColorField,
  OpacityField,
  Section,
  SectionStack,
  ToggleButton,
} from "./controls";
import { openScaleDialog } from "./draw-properties";
import { ShapeStyleFields } from "./shape-fields";

const setOptions = (patch: Record<string, unknown>) =>
  usePdfEditorStore.getState().setToolOptions(patch);

export function InkToolProperties() {
  const { t } = useTranslation();
  const labels = t.pdfEditor.ink;
  const toolOptions = usePdfEditorStore((s) => s.toolOptions);
  const style = inkStyle(toolOptions);
  const presets: Array<{ id: InkPreset; icon: ReactNode; label: string }> = [
    { id: "pen", icon: <Pencil />, label: labels.pen },
    { id: "highlighter", icon: <Highlighter />, label: labels.highlighter },
  ];
  return (
    <SectionStack testId="pe-properties-ink-tool">
      <p className="text-xs text-muted-foreground">{labels.toolHint}</p>
      <Section title={labels.preset}>
        <div className="flex gap-1">
          {presets.map((preset) => (
            <ToggleButton
              key={preset.id}
              label={preset.label}
              pressed={style.preset === preset.id}
              testId={`pe-ink-preset-${preset.id}`}
              onClick={() => setOptions({ [INK_PRESET_OPTION]: preset.id })}
            >
              {preset.icon}
            </ToggleButton>
          ))}
        </div>
      </Section>
      <ColorField
        id="pe-ink-tool-color"
        label={labels.color}
        value={style.color}
        presets={INK_COLOR_PRESETS}
        onChange={(color) => color && setOptions(inkStylePatch(toolOptions, { color }))}
      />
      <NumberSlider
        id="pe-ink-tool-width"
        label={labels.width}
        value={style.width}
        min={0.5}
        max={40}
        step={0.5}
        inputStep={0.5}
        unit="pt"
        onChange={(width) => setOptions(inkStylePatch(toolOptions, { width }))}
      />
      <OpacityField
        id="pe-ink-tool-opacity"
        value={style.opacity}
        onChange={(opacity) => setOptions(inkStylePatch(toolOptions, { opacity }))}
      />
    </SectionStack>
  );
}

export function EraserToolProperties() {
  const { t } = useTranslation();
  return (
    <SectionStack testId="pe-properties-eraser-tool">
      <p className="flex gap-2 text-xs text-muted-foreground">
        <Eraser size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
        <span>{t.pdfEditor.eraser.toolHint}</span>
      </p>
    </SectionStack>
  );
}

export function ShapeToolProperties() {
  const { t } = useTranslation();
  const labels = t.pdfEditor.shape;
  const toolOptions = usePdfEditorStore((s) => s.toolOptions);
  const kind = shapeKind(toolOptions);
  const style = shapeStyle(toolOptions);
  return (
    <SectionStack testId="pe-properties-shape-tool">
      <p className="text-xs text-muted-foreground">
        {isPointShape(kind) ? labels.pointHint : labels.dragHint}
      </p>
      <Section title={labels.kind}>
        <select
          data-testid="pe-shape-kind"
          aria-label={labels.kind}
          value={kind}
          onChange={(event) => setOptions({ [SHAPE_KIND_OPTION]: event.target.value as ShapeKind })}
          className="h-9 rounded-md border border-border bg-background px-2 text-sm text-foreground"
        >
          {SHAPE_KINDS.map((id) => (
            <option key={id} value={id}>
              {labels.kinds[id]}
            </option>
          ))}
        </select>
      </Section>
      <ShapeStyleFields
        idPrefix="pe-shape-tool"
        kind={kind}
        style={style}
        onChange={(patch: Partial<ShapeStyle>) =>
          setOptions({ [SHAPE_STYLE_OPTION]: { ...style, ...patch } })
        }
      />
    </SectionStack>
  );
}

export function StampToolProperties() {
  const { t } = useTranslation();
  return (
    <SectionStack testId="pe-properties-stamp-tool">
      <p className="text-xs text-muted-foreground">{t.pdfEditor.stamp.toolHint}</p>
      <StampPicker />
    </SectionStack>
  );
}

export function MeasureToolProperties() {
  const { t } = useTranslation();
  const labels = t.pdfEditor.measure;
  const toolOptions = usePdfEditorStore((s) => s.toolOptions);
  const scale = usePdfEditorStore((s) => s.measureScale);
  const kind = measureKind(toolOptions);
  const style = measureStyle(toolOptions);
  return (
    <SectionStack testId="pe-properties-measure-tool">
      <p className="text-xs text-muted-foreground">
        {kind === "distance" ? labels.dragHint : labels.pointHint}
      </p>
      <Section title={labels.kind}>
        <div className="flex gap-1">
          {MEASURE_KINDS.map((id) => (
            <ToggleButton
              key={id}
              label={labels.kinds[id]}
              pressed={kind === id}
              testId={`pe-measure-kind-${id}`}
              onClick={() => setOptions({ [MEASURE_KIND_OPTION]: id })}
            >
              <span className="text-xs">{labels.kinds[id]}</span>
            </ToggleButton>
          ))}
        </div>
      </Section>
      <Section title={labels.scale}>
        <p data-testid="pe-measure-scale" className="text-sm text-foreground">
          {scale
            ? format(labels.scaleValue, {
                page: `${Math.round(scale.pdfPoints * 100) / 100} pt`,
                real: `${scale.value} ${scale.unit}`,
              })
            : labels.noScale}
        </p>
        <ActionButton testId="pe-measure-set-scale" onClick={openScaleDialog}>
          {labels.setScale}
        </ActionButton>
      </Section>
      <ColorField
        id="pe-measure-tool-color"
        label={labels.color}
        value={style.color}
        presets={MEASURE_COLOR_PRESETS}
        onChange={(color) => color && setOptions({ [MEASURE_STYLE_OPTION]: { ...style, color } })}
      />
      <NumberSlider
        id="pe-measure-tool-width"
        label={labels.width}
        value={style.width}
        min={0.5}
        max={10}
        step={0.5}
        inputStep={0.5}
        unit="pt"
        onChange={(width) => setOptions({ [MEASURE_STYLE_OPTION]: { ...style, width } })}
      />
    </SectionStack>
  );
}
