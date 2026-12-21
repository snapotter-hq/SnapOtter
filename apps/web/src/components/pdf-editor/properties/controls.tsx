import type { ReactNode } from "react";
import { NumberSlider } from "@/components/common/number-slider";
import { useTranslation } from "@/contexts/i18n-context";
import { cn } from "@/lib/utils";

/*
 * Small building blocks shared by the object property sections, so every
 * section labels, spaces and colours its controls the same way.
 */

export const TEXT_COLOR_PRESETS = [
  "#000000",
  "#4b5563",
  "#dc2626",
  "#2563eb",
  "#16a34a",
  "#ffffff",
];
export const FILL_COLOR_PRESETS = [
  "#ffffff",
  "#000000",
  "#f3f4f6",
  "#fef3c7",
  "#dbeafe",
  "#fee2e2",
];

export function Section({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-1.5">
      {title && <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>}
      {children}
    </section>
  );
}

export function SectionStack({ testId, children }: { testId: string; children: ReactNode }) {
  return (
    <div data-testid={testId} className="flex flex-col gap-4 px-3 pt-2 pb-3">
      {children}
    </div>
  );
}

export function ToggleButton({
  label,
  pressed,
  onClick,
  testId,
  children,
}: {
  label: string;
  pressed: boolean;
  onClick: () => void;
  testId?: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      data-testid={testId}
      onClick={onClick}
      className={cn(
        "flex h-9 min-w-9 items-center justify-center rounded-md border px-2 text-sm [&_svg]:h-4 [&_svg]:w-4",
        pressed
          ? "border-primary bg-primary/10 text-foreground"
          : "border-border text-foreground hover:bg-muted",
      )}
    >
      {children}
    </button>
  );
}

export function ActionButton({
  onClick,
  testId,
  children,
  disabled,
}: {
  onClick: () => void;
  testId?: string;
  children: ReactNode;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      data-testid={testId}
      disabled={disabled}
      onClick={onClick}
      className="flex h-9 items-center justify-center gap-2 rounded-md border border-border px-3 text-sm text-foreground hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40 [&_svg]:h-4 [&_svg]:w-4"
    >
      {children}
    </button>
  );
}

/** Preset swatches, a custom colour picker and, with `allowNone`, a "none" swatch. */
export function ColorField({
  id,
  label,
  value,
  onChange,
  presets,
  allowNone = false,
}: {
  id: string;
  label: string;
  value: string | null;
  onChange: (color: string | null) => void;
  presets: readonly string[];
  allowNone?: boolean;
}) {
  const { t } = useTranslation();
  const labels = t.pdfEditor.properties;
  const current = value?.toLowerCase() ?? null;
  return (
    <Section title={label}>
      <fieldset aria-label={label} className="min-w-0 flex flex-wrap items-center gap-1.5">
        {allowNone && (
          <button
            type="button"
            aria-pressed={current === null}
            aria-label={labels.none}
            title={labels.none}
            data-testid={`${id}-none`}
            onClick={() => onChange(null)}
            className={cn(
              "relative h-7 w-7 overflow-hidden rounded-full border bg-background",
              current === null ? "ring-2 ring-primary ring-offset-1" : "border-border",
            )}
          >
            <span
              aria-hidden="true"
              className="absolute inset-x-0 top-1/2 h-px -rotate-45 bg-destructive"
            />
          </button>
        )}
        {presets.map((color) => (
          <button
            key={color}
            type="button"
            aria-pressed={current === color}
            aria-label={color}
            title={color}
            data-testid={`${id}-${color.slice(1)}`}
            onClick={() => onChange(color)}
            className={cn(
              "h-7 w-7 rounded-full border border-border",
              current === color && "ring-2 ring-primary ring-offset-1",
            )}
            style={{ background: color }}
          />
        ))}
        <label className="relative h-7 w-7 cursor-pointer overflow-hidden rounded-full border border-border bg-[conic-gradient(red,yellow,lime,aqua,blue,magenta,red)]">
          <span className="sr-only">{labels.customColor}</span>
          <input
            type="color"
            data-testid={`${id}-custom`}
            value={value ?? "#ffffff"}
            onChange={(event) => onChange(event.target.value.toLowerCase())}
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
          />
        </label>
      </fieldset>
    </Section>
  );
}

export function OpacityField({
  id,
  value,
  onChange,
}: {
  id: string;
  value: number;
  onChange: (opacity: number) => void;
}) {
  const { t } = useTranslation();
  return (
    <NumberSlider
      id={id}
      label={t.pdfEditor.properties.opacity}
      value={Math.round(value * 100)}
      min={0}
      max={100}
      unit="%"
      onChange={(percent) => onChange(percent / 100)}
    />
  );
}
