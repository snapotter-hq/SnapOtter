import type { EditObject } from "@snapotter/shared";
import { formatMeasureLabel } from "@snapotter/shared";
import { RotateCw } from "lucide-react";
import { NumberSlider } from "@/components/common/number-slider";
import { useTranslation } from "@/contexts/i18n-context";
import {
  INK_COLOR_PRESETS,
  SHAPE_STYLE_OPTION,
  type ShapeKind,
  type ShapeStyle,
} from "@/lib/pdf-editor/draw";
import { MEASURE_COLOR_PRESETS, MEASURE_STYLE_OPTION } from "@/lib/pdf-editor/measure";
import { STAMP_TEXT_COLORS } from "@/lib/pdf-editor/stamps";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { useMeasureUi } from "../measure-store";
import { CommentSection } from "./comment-section";
import { ActionButton, ColorField, OpacityField, Section, SectionStack } from "./controls";
import type { PropertySectionProps } from "./registry";
import { ShapeStyleFields } from "./shape-fields";

type Ink = Extract<EditObject, { type: "ink" }>;
type Shape = Extract<EditObject, { type: "shape" }>;
type Stamp = Extract<EditObject, { type: "stamp" }>;
type Measure = Extract<EditObject, { type: "measure" }>;

function patchObject(id: string, patch: Partial<EditObject>, field: string) {
  usePdfEditorStore.getState().updateObject(id, patch, { coalesceKey: `props:${id}:${field}` });
}

export function InkProperties({ objects }: PropertySectionProps) {
  const { t } = useTranslation();
  const ink = objects[0] as Ink | undefined;
  if (!ink) return null;
  return (
    <SectionStack testId="pe-properties-ink">
      <ColorField
        id="pe-ink-color"
        label={t.pdfEditor.ink.color}
        value={ink.color}
        presets={INK_COLOR_PRESETS}
        onChange={(color) => color && patchObject(ink.id, { color }, "color")}
      />
      <NumberSlider
        id="pe-ink-width"
        label={t.pdfEditor.ink.width}
        value={ink.width}
        min={0.5}
        max={40}
        step={0.5}
        inputStep={0.5}
        unit="pt"
        onChange={(width) => patchObject(ink.id, { width }, "width")}
      />
      <OpacityField
        id="pe-ink-opacity"
        value={ink.opacity}
        onChange={(opacity) => patchObject(ink.id, { opacity }, "opacity")}
      />
      <CommentSection object={ink} />
    </SectionStack>
  );
}

export function ShapeProperties({ objects }: PropertySectionProps) {
  const { t } = useTranslation();
  const shape = objects[0] as Shape | undefined;
  if (!shape) return null;
  const style: ShapeStyle = {
    color: shape.color,
    fill: shape.fill,
    width: shape.width,
    dash: shape.dash,
    opacity: shape.opacity,
  };
  return (
    <SectionStack testId="pe-properties-shape">
      <p className="text-xs text-muted-foreground">{t.pdfEditor.shape.kinds[shape.shape]}</p>
      <ShapeStyleFields
        idPrefix="pe-shape"
        kind={shape.shape as ShapeKind}
        style={style}
        onChange={(patch) => {
          patchObject(shape.id, patch as Partial<EditObject>, Object.keys(patch).join(","));
          const store = usePdfEditorStore.getState();
          const remembered = (store.toolOptions[SHAPE_STYLE_OPTION] ?? {}) as Partial<ShapeStyle>;
          store.setToolOptions({ [SHAPE_STYLE_OPTION]: { ...remembered, ...patch } });
        }}
      />
      <CommentSection object={shape} />
    </SectionStack>
  );
}

export function StampProperties({ objects }: PropertySectionProps) {
  const { t } = useTranslation();
  const labels = t.pdfEditor.stamp;
  const stamp = objects[0] as Stamp | undefined;
  if (!stamp) return null;
  const spec = stamp.stamp;
  return (
    <SectionStack testId="pe-properties-stamp">
      {spec.kind === "text" && (
        <>
          <Section title={labels.textLabel}>
            <input
              type="text"
              data-testid="pe-stamp-text"
              aria-label={labels.textLabel}
              value={spec.text}
              maxLength={200}
              onChange={(event) => {
                const text = event.target.value;
                if (text.trim() === "") return;
                patchObject(stamp.id, { stamp: { ...spec, text } } as Partial<EditObject>, "text");
              }}
              className="h-9 rounded-md border border-border bg-background px-2 text-sm text-foreground"
            />
          </Section>
          <ColorField
            id="pe-stamp-color"
            label={labels.color}
            value={spec.color}
            presets={STAMP_TEXT_COLORS}
            onChange={(color) =>
              color &&
              patchObject(stamp.id, { stamp: { ...spec, color } } as Partial<EditObject>, "color")
            }
          />
        </>
      )}
      <ActionButton
        testId="pe-stamp-rotate"
        onClick={() => {
          const rotation = ((stamp.rotation + 90) % 360) as Stamp["rotation"];
          usePdfEditorStore.getState().updateObject(stamp.id, { rotation });
        }}
      >
        <RotateCw />
        {labels.rotate}
      </ActionButton>
      <CommentSection object={stamp} />
    </SectionStack>
  );
}

export function MeasureProperties({ objects }: PropertySectionProps) {
  const { t } = useTranslation();
  const labels = t.pdfEditor.measure;
  const measure = objects[0] as Measure | undefined;
  if (!measure) return null;
  return (
    <SectionStack testId="pe-properties-measure">
      <Section title={labels.kinds[measure.kind]}>
        <p data-testid="pe-measure-value" className="text-lg font-semibold text-foreground">
          {formatMeasureLabel(measure.kind, measure.points, measure.scale)}
        </p>
      </Section>
      <ColorField
        id="pe-measure-color"
        label={labels.color}
        value={measure.color}
        presets={MEASURE_COLOR_PRESETS}
        onChange={(color) => {
          if (!color) return;
          patchObject(measure.id, { color }, "color");
          rememberMeasureStyle({ color });
        }}
      />
      <NumberSlider
        id="pe-measure-width"
        label={labels.width}
        value={measure.width}
        min={0.5}
        max={10}
        step={0.5}
        inputStep={0.5}
        unit="pt"
        onChange={(width) => {
          patchObject(measure.id, { width }, "width");
          rememberMeasureStyle({ width });
        }}
      />
      <CommentSection object={measure} />
    </SectionStack>
  );
}

function rememberMeasureStyle(patch: { color?: string; width?: number }) {
  const store = usePdfEditorStore.getState();
  const saved = (store.toolOptions[MEASURE_STYLE_OPTION] ?? {}) as Record<string, unknown>;
  store.setToolOptions({ [MEASURE_STYLE_OPTION]: { ...saved, ...patch } });
}

/** Opens the scale dialog; shared by the measure tool panel. */
export function openScaleDialog() {
  useMeasureUi.getState().openDialog();
}
