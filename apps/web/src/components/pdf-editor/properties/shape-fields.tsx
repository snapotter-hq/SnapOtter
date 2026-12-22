import { NumberSlider } from "@/components/common/number-slider";
import { useTranslation } from "@/contexts/i18n-context";
import {
  dashName,
  SHAPE_COLOR_PRESETS,
  SHAPE_DASHES,
  SHAPE_FILL_PRESETS,
  type ShapeDashName,
  type ShapeKind,
  type ShapeStyle,
} from "@/lib/pdf-editor/draw";
import { ColorField, OpacityField, Section, ToggleButton } from "./controls";

/** Whether a shape encloses an area that can be filled. */
export function isFillable(kind: ShapeKind): boolean {
  return kind === "rect" || kind === "ellipse" || kind === "polygon" || kind === "cloud";
}

const DASH_NAMES = Object.keys(SHAPE_DASHES) as ShapeDashName[];

/** Stroke, fill, width, dash and opacity: the look shared by a selected shape and the next one. */
export function ShapeStyleFields({
  idPrefix,
  kind,
  style,
  onChange,
}: {
  idPrefix: string;
  kind: ShapeKind;
  style: ShapeStyle;
  onChange: (patch: Partial<ShapeStyle>) => void;
}) {
  const { t } = useTranslation();
  const labels = t.pdfEditor.shape;
  const current = dashName(style.dash);
  const dashLabel = (name: ShapeDashName) => labels.dashes[name];
  return (
    <>
      <ColorField
        id={`${idPrefix}-stroke`}
        label={labels.stroke}
        value={style.color}
        presets={SHAPE_COLOR_PRESETS}
        onChange={(color) => color && onChange({ color })}
      />
      {isFillable(kind) && (
        <ColorField
          id={`${idPrefix}-fill`}
          label={labels.fill}
          value={style.fill}
          presets={SHAPE_FILL_PRESETS}
          allowNone
          onChange={(fill) => onChange({ fill })}
        />
      )}
      <NumberSlider
        id={`${idPrefix}-width`}
        label={labels.width}
        value={style.width}
        min={0}
        max={20}
        step={0.5}
        inputStep={0.5}
        unit="pt"
        onChange={(width) => onChange({ width })}
      />
      <Section title={labels.dash}>
        <div className="flex gap-1">
          {DASH_NAMES.map((name) => (
            <ToggleButton
              key={name}
              label={dashLabel(name)}
              pressed={current === name}
              testId={`${idPrefix}-dash-${name}`}
              onClick={() =>
                onChange({ dash: SHAPE_DASHES[name] ? [...SHAPE_DASHES[name]] : null })
              }
            >
              <svg viewBox="0 0 28 4" width={28} height={4} aria-hidden="true">
                <line
                  x1={1}
                  y1={2}
                  x2={27}
                  y2={2}
                  stroke="currentColor"
                  strokeWidth={2}
                  strokeLinecap={name === "dotted" ? "round" : "butt"}
                  strokeDasharray={SHAPE_DASHES[name]?.join(" ")}
                />
              </svg>
            </ToggleButton>
          ))}
        </div>
      </Section>
      <OpacityField
        id={`${idPrefix}-opacity`}
        value={style.opacity}
        onChange={(opacity) => onChange({ opacity })}
      />
    </>
  );
}
