import { PDF_EDITOR_FONTS } from "@snapotter/shared";
import { Bold, Italic, type LucideIcon } from "lucide-react";
import { type ReactNode, useEffect, useId, useRef } from "react";
import { NumberSlider } from "@/components/common/number-slider";
import { useTranslation } from "@/contexts/i18n-context";
import { useFocusTrap } from "@/hooks/use-focus-trap";
import { format } from "@/lib/format";
import type { PageRangeSpec } from "@/lib/pdf-editor/page-marks";
import { parsePageRange } from "@/lib/pdf-editor/page-marks";
import { cn } from "@/lib/utils";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { ColorField, Section, TEXT_COLOR_PRESETS, ToggleButton } from "./properties/controls";
import { fontScriptGroup, SCRIPT_GROUP_ORDER } from "./properties/text-box-properties";

interface PageMarkDialogProps {
  testId: string;
  title: string;
  icon: LucideIcon;
  children: ReactNode;
  applyDisabled: boolean;
  onApply: () => void;
  /** Present when the document already has this mark. */
  onRemove?: () => void;
  removeLabel: string;
  onClose: () => void;
}

/**
 * Shell of the page-mark dialogs. It is a docked panel without a backdrop: the
 * page behind it shows the live preview, so it must stay in view (a side card
 * on desktop, a bottom sheet on a phone).
 */
export function PageMarkDialog({
  testId,
  title,
  icon: Icon,
  children,
  applyDisabled,
  onApply,
  onRemove,
  removeLabel,
  onClose,
}: PageMarkDialogProps) {
  const { t } = useTranslation();
  const dialogRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useFocusTrap(dialogRef, true);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      onClose();
    };
    window.addEventListener("keydown", handler, true);
    return () => window.removeEventListener("keydown", handler, true);
  }, [onClose]);

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      data-testid={testId}
      className={cn(
        "fixed z-[70] flex flex-col border border-border bg-background text-start shadow-xl",
        "inset-x-0 bottom-0 max-h-[58dvh] rounded-t-xl pb-[env(safe-area-inset-bottom)]",
        "md:inset-x-auto md:bottom-auto md:end-4 md:top-16 md:max-h-[calc(100dvh-6rem)] md:w-80 md:rounded-xl md:pb-0",
      )}
    >
      <form
        className="flex min-h-0 flex-1 flex-col"
        onSubmit={(event) => {
          event.preventDefault();
          if (!applyDisabled) onApply();
        }}
      >
        <div className="flex items-center gap-2.5 px-4 pt-4">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/10">
            <Icon size={15} className="text-primary" aria-hidden="true" />
          </span>
          <h2 id={titleId} className="text-sm font-semibold text-foreground">
            {title}
          </h2>
        </div>
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 py-3">
          {children}
        </div>
        <div className="flex items-center gap-2 border-t border-border px-4 py-3">
          {onRemove && (
            <button
              type="button"
              data-testid={`${testId}-remove`}
              onClick={onRemove}
              className="rounded-md px-2 py-2 text-sm text-destructive hover:bg-destructive/10"
            >
              {removeLabel}
            </button>
          )}
          <div className="ms-auto flex gap-2">
            <button
              type="button"
              data-testid={`${testId}-cancel`}
              onClick={onClose}
              className="rounded-md border border-border px-3 py-2 text-sm text-foreground hover:bg-muted"
            >
              {t.common.cancel}
            </button>
            <button
              type="submit"
              data-testid={`${testId}-apply`}
              disabled={applyDisabled}
              className="rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {t.pdfEditor.pageMarks.apply}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}

export interface TextStyleValue {
  font: { family: string; bold: boolean; italic: boolean };
  size: number;
  color: string;
}

export const DEFAULT_MARK_FONT = { family: "noto-sans", bold: false, italic: false };

/** Font, size, bold/italic and color. */
export function TextStyleFields({
  idPrefix,
  value,
  onChange,
  minSize = 4,
  maxSize = 200,
}: {
  idPrefix: string;
  value: TextStyleValue;
  onChange: (patch: Partial<TextStyleValue>) => void;
  minSize?: number;
  maxSize?: number;
}) {
  const { t } = useTranslation();
  const labels = t.pdfEditor.textBox;
  return (
    <>
      <Section title={labels.font}>
        <select
          data-testid={`${idPrefix}-font`}
          aria-label={labels.font}
          value={value.font.family}
          onChange={(event) => onChange({ font: { ...value.font, family: event.target.value } })}
          className="h-9 rounded-md border border-border bg-background px-2 text-sm text-foreground"
        >
          {SCRIPT_GROUP_ORDER.map((group) => {
            const fonts = PDF_EDITOR_FONTS.filter((f) => fontScriptGroup(f) === group);
            if (fonts.length === 0) return null;
            return (
              <optgroup key={group} label={labels.scripts[group]}>
                {fonts.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.label}
                  </option>
                ))}
              </optgroup>
            );
          })}
        </select>
        <div className="flex gap-1">
          <ToggleButton
            label={labels.bold}
            testId={`${idPrefix}-bold`}
            pressed={value.font.bold}
            onClick={() => onChange({ font: { ...value.font, bold: !value.font.bold } })}
          >
            <Bold />
          </ToggleButton>
          <ToggleButton
            label={labels.italic}
            testId={`${idPrefix}-italic`}
            pressed={value.font.italic}
            onClick={() => onChange({ font: { ...value.font, italic: !value.font.italic } })}
          >
            <Italic />
          </ToggleButton>
        </div>
      </Section>
      <NumberSlider
        id={`${idPrefix}-size`}
        label={labels.size}
        value={value.size}
        min={minSize}
        max={maxSize}
        unit="pt"
        onChange={(size) => onChange({ size })}
      />
      <ColorField
        id={`${idPrefix}-color`}
        label={labels.color}
        value={value.color}
        presets={TEXT_COLOR_PRESETS}
        onChange={(color) => color && onChange({ color })}
      />
    </>
  );
}

export interface RangeState {
  all: boolean;
  from: string;
  to: string;
}

export function rangeStateOf(pages: PageRangeSpec, total: number): RangeState {
  if (pages === "all") return { all: true, from: "1", to: String(total) };
  return { all: false, from: String(pages.from), to: String(pages.to) };
}

/** The range a state selects, "all" for all pages, null when typed numbers are invalid. */
export function rangeOf(state: RangeState, total: number): PageRangeSpec | null {
  return state.all ? "all" : parsePageRange(state.from, state.to, total);
}

/** All pages or a from-to range, over the output pages. */
export function PageRangeFields({
  idPrefix,
  state,
  onChange,
  total,
}: {
  idPrefix: string;
  state: RangeState;
  onChange: (next: RangeState) => void;
  total: number;
}) {
  const { t } = useTranslation();
  const labels = t.pdfEditor.pageMarks;
  const invalid = !state.all && parsePageRange(state.from, state.to, total) === null;
  const errorId = useId();
  return (
    <Section title={labels.pages}>
      <fieldset aria-label={labels.pages} className="min-w-0 flex flex-col gap-1.5">
        {[true, false].map((all) => (
          <label key={String(all)} className="flex items-center gap-2 text-sm text-foreground">
            <input
              type="radio"
              name={`${idPrefix}-scope`}
              data-testid={`${idPrefix}-scope-${all ? "all" : "range"}`}
              checked={state.all === all}
              onChange={() => onChange({ ...state, all })}
            />
            {all ? t.pdfEditor.crop.scope.all : t.pdfEditor.crop.scope.range}
          </label>
        ))}
        {!state.all && (
          <div className="flex items-center gap-2 ps-6">
            <input
              type="number"
              inputMode="numeric"
              min={1}
              max={total}
              data-testid={`${idPrefix}-from`}
              aria-label={labels.from}
              aria-invalid={invalid}
              aria-describedby={invalid ? errorId : undefined}
              value={state.from}
              onChange={(event) => onChange({ ...state, from: event.target.value })}
              className="h-8 w-20 rounded-md border border-border bg-background px-2 text-sm"
            />
            <span aria-hidden="true" className="text-muted-foreground">
              {labels.to}
            </span>
            <input
              type="number"
              inputMode="numeric"
              min={1}
              max={total}
              data-testid={`${idPrefix}-to`}
              aria-label={labels.to}
              aria-invalid={invalid}
              aria-describedby={invalid ? errorId : undefined}
              value={state.to}
              onChange={(event) => onChange({ ...state, to: event.target.value })}
              className="h-8 w-20 rounded-md border border-border bg-background px-2 text-sm"
            />
          </div>
        )}
        {invalid && (
          <span id={errorId} role="alert" className="text-xs text-destructive">
            {format(labels.rangeInvalid, { count: total })}
          </span>
        )}
      </fieldset>
    </Section>
  );
}

export function useOutputPageCount(): number {
  return usePdfEditorStore((s) => s.doc.pages.length);
}
