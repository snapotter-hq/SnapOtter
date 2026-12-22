import type { DocumentOps } from "@snapotter/shared";
import { Lock, PenLine } from "lucide-react";
import { type CSSProperties, memo } from "react";
import { useTranslation } from "@/contexts/i18n-context";
import { format } from "@/lib/format";
import {
  checkboxChecked,
  contentBox,
  displayFontSize,
  FIELD_FONT_STACKS,
  type FieldView,
  listValue,
  textValue,
} from "@/lib/pdf-editor/forms";
import { hasSignatureFieldHandler, openSignatureForField } from "@/lib/pdf-editor/signature-fields";
import { cn } from "@/lib/utils";
import { fillField } from "../form-store";

/** "fill": the controls take input. "design": the form-fields tool owns the pointer. "view": any other tool. */
export type FormLayerMode = "fill" | "design" | "view";

export interface FormWidgetProps {
  view: FieldView;
  mode: FormLayerMode;
  formValues: DocumentOps["formValues"];
  /** For a radio button: the export value its group has selected. */
  radioSelected: string | null;
  highlight: boolean;
  selected: boolean;
  /** CSS pixels per point, for hairlines. */
  scale: number;
}

// Comb cells assume a monospace advance of 0.6em (Courier and most monospace faces).
const MONO_ADVANCE = 0.6;

function CombInput({
  view,
  value,
  fontSize,
  disabled,
  interactive,
  onChange,
  label,
  hairline,
}: {
  view: FieldView;
  value: string;
  fontSize: number;
  disabled: boolean;
  interactive: boolean;
  onChange: (value: string) => void;
  label: string;
  hairline: number;
}) {
  const { width } = contentBox(view);
  const cell = width / Math.max(1, view.maxLength);
  const spacing = cell - MONO_ADVANCE * fontSize;
  return (
    <input
      type="text"
      data-testid="pe-form-input"
      aria-label={label}
      aria-required={view.required || undefined}
      value={value}
      maxLength={view.maxLength}
      disabled={disabled}
      readOnly={!interactive}
      tabIndex={interactive ? 0 : -1}
      onChange={(event) => onChange(event.target.value)}
      className="pe-form-control h-full w-full"
      style={{
        fontFamily: '"Courier New", Courier, monospace',
        fontSize,
        color: view.textColor,
        letterSpacing: spacing,
        paddingInline: 0,
        paddingLeft: Math.max(0, spacing / 2),
        backgroundImage: `linear-gradient(to right, transparent calc(100% - ${hairline}px), rgb(100 116 139 / 0.7) ${hairline}px)`,
        backgroundSize: `${cell}px 100%`,
      }}
    />
  );
}

/**
 * One form field drawn in U-space at its rect, as the HTML control that
 * matches its type. Values come from document.formValues, falling back to the
 * file's value; changes go back there. Read-only fields stay disabled.
 */
export const FormWidget = memo(function FormWidget({
  view,
  mode,
  formValues,
  radioSelected,
  highlight,
  selected,
  scale,
}: FormWidgetProps) {
  const { t } = useTranslation();
  const labels = t.pdfEditor.forms;
  const interactive = mode === "fill";
  const disabled = view.readOnly;
  const hairline = 1 / scale;
  const fontSize = displayFontSize(view);
  const label = view.tooltip || view.name;
  const width = view.rect.x1 - view.rect.x0;
  const height = view.rect.y1 - view.rect.y0;
  // The control is laid out in the field's own (possibly quarter-turned) box.
  const box = contentBox(view);
  const tabIndex = interactive ? 0 : -1;
  const common = {
    "aria-label": label,
    "aria-required": view.required || undefined,
    disabled,
    tabIndex,
  };
  const textStyle: CSSProperties = {
    fontSize,
    color: view.textColor,
    fontFamily: FIELD_FONT_STACKS[view.fontFamily],
    textAlign: view.alignment,
  };

  let control: React.ReactNode = null;
  switch (view.fieldType) {
    case "text": {
      const value = textValue(view, formValues);
      const set = (next: string) => fillField(view.name, next, true);
      if (view.comb && view.maxLength > 0 && !view.multiline) {
        control = (
          <CombInput
            view={view}
            value={value}
            fontSize={fontSize}
            disabled={disabled}
            interactive={interactive}
            onChange={set}
            label={label}
            hairline={hairline}
          />
        );
      } else if (view.multiline) {
        control = (
          <textarea
            {...common}
            data-testid="pe-form-input"
            value={value}
            maxLength={view.maxLength > 0 ? view.maxLength : undefined}
            readOnly={!interactive}
            onChange={(event) => set(event.target.value)}
            className="pe-form-control h-full w-full resize-none"
            style={textStyle}
          />
        );
      } else {
        control = (
          <input
            {...common}
            type={view.password ? "password" : "text"}
            data-testid="pe-form-input"
            autoComplete="off"
            value={value}
            maxLength={view.maxLength > 0 ? view.maxLength : undefined}
            readOnly={!interactive}
            onChange={(event) => set(event.target.value)}
            className="pe-form-control h-full w-full"
            style={textStyle}
          />
        );
      }
      break;
    }
    case "checkbox":
      control = (
        <input
          {...common}
          type="checkbox"
          data-testid="pe-form-input"
          checked={checkboxChecked(view, formValues)}
          onChange={(event) => interactive && fillField(view.name, event.target.checked)}
          className="pe-form-check h-full w-full"
        />
      );
      break;
    case "radio":
      control = (
        <input
          {...common}
          type="radio"
          name={`pe-radio:${view.name}`}
          value={view.onState ?? ""}
          data-testid="pe-form-input"
          checked={view.onState !== null && radioSelected === view.onState}
          onChange={(event) => {
            if (interactive && event.target.checked && view.onState) {
              fillField(view.name, view.onState);
            }
          }}
          className="pe-form-check h-full w-full"
        />
      );
      break;
    case "combo": {
      const value = textValue(view, formValues);
      if (view.editable) {
        const listId = `pe-combo-${view.key}`;
        control = (
          <>
            <input
              {...common}
              type="text"
              list={listId}
              data-testid="pe-form-input"
              autoComplete="off"
              value={value}
              readOnly={!interactive}
              onChange={(event) => fillField(view.name, event.target.value, true)}
              className="pe-form-control h-full w-full"
              style={textStyle}
            />
            <datalist id={listId}>
              {view.options.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </datalist>
          </>
        );
      } else {
        // A value outside the options (an editable combo's, or a broken file's) still shows.
        const options =
          value && !view.options.some((option) => option.value === value)
            ? [{ value, label: value }, ...view.options]
            : view.options;
        control = (
          <select
            {...common}
            data-testid="pe-form-input"
            value={value}
            onChange={(event) => interactive && fillField(view.name, event.target.value)}
            className="pe-form-control h-full w-full"
            style={textStyle}
          >
            {!value && <option value="" />}
            {options.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        );
      }
      break;
    }
    case "list": {
      const picks = listValue(view, formValues);
      const rows = Math.max(
        2,
        Math.min(view.options.length, Math.floor(box.height / (fontSize * 1.2))),
      );
      control = view.multiSelect ? (
        <select
          {...common}
          data-testid="pe-form-input"
          multiple
          size={rows}
          value={picks}
          onChange={(event) =>
            interactive &&
            fillField(
              view.name,
              [...event.target.selectedOptions].map((option) => option.value),
            )
          }
          className="pe-form-control h-full w-full overflow-y-auto"
          style={textStyle}
        >
          {view.options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      ) : (
        <select
          {...common}
          data-testid="pe-form-input"
          size={rows}
          value={picks[0] ?? ""}
          onChange={(event) => interactive && fillField(view.name, [event.target.value])}
          className="pe-form-control h-full w-full overflow-y-auto"
          style={textStyle}
        >
          {view.options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      );
      break;
    }
    case "signature": {
      const canSign = interactive && hasSignatureFieldHandler();
      control = canSign ? (
        <button
          type="button"
          data-testid="pe-form-sign"
          onClick={() => openSignatureForField(view)}
          aria-label={format(labels.signatureField, { name: view.name })}
          tabIndex={tabIndex}
          className="pe-form-control flex h-full w-full items-center justify-center gap-[0.3em] text-primary-ink"
          style={{ fontSize: Math.min(12, box.height * 0.5) }}
        >
          <PenLine aria-hidden="true" style={{ width: "1em", height: "1em" }} />
          {labels.sign}
        </button>
      ) : (
        <div
          role="img"
          data-testid="pe-form-stub"
          aria-label={format(labels.signatureField, { name: view.name })}
          tabIndex={tabIndex}
          className="pe-form-control flex h-full w-full items-center justify-center text-muted-foreground"
          style={{ fontSize: Math.min(10, box.height * 0.45) }}
        >
          {labels.signature}
        </div>
      );
      break;
    }
    case "button":
      // The editor never runs a button's action, so it shows as a labelled stub.
      control = (
        <div
          role="img"
          data-testid="pe-form-stub"
          aria-label={format(labels.buttonField, {
            name: view.buttonLabel ? `${view.name} (${view.buttonLabel})` : view.name,
          })}
          tabIndex={tabIndex}
          className="pe-form-control flex h-full w-full items-center justify-center overflow-hidden rounded-[2px] bg-muted text-foreground"
          style={{
            fontSize: Math.min(12, box.height * 0.55),
            fontFamily: FIELD_FONT_STACKS[view.fontFamily],
            color: view.textColor,
          }}
        >
          {view.buttonLabel || labels.button}
        </div>
      );
      break;
    default:
      control = null;
  }

  const design = mode === "design";
  return (
    <div
      data-testid="pe-form-field"
      data-field-key={view.key}
      data-field-name={view.name}
      data-field-type={view.fieldType}
      data-xref={view.xref ?? undefined}
      data-object-id={view.objectId ?? undefined}
      data-readonly={view.readOnly ? "true" : undefined}
      data-required={view.required ? "true" : undefined}
      data-selected={selected ? "true" : undefined}
      // The select tool leaves pointer input inside a field to the field.
      data-pe-editing={interactive ? "" : undefined}
      title={view.tooltip || undefined}
      className={cn(
        "pe-form-field absolute",
        highlight && "pe-form-field-highlight",
        design && "pe-form-field-design",
        selected && "pe-form-field-selected",
      )}
      style={{
        left: view.rect.x0,
        top: view.rect.y0,
        width,
        height,
        pointerEvents: interactive ? "auto" : "none",
        ["--pe-hairline" as string]: `${hairline}px`,
      }}
    >
      {view.rotation === 0 ? (
        control
      ) : (
        // /MK /R turns the content counterclockwise so it reads upright on a turned page.
        <div
          data-testid="pe-form-turned"
          data-rotation={view.rotation}
          className="absolute"
          style={{
            left: (width - box.width) / 2,
            top: (height - box.height) / 2,
            width: box.width,
            height: box.height,
            transform: `rotate(${-view.rotation}deg)`,
            transformOrigin: "50% 50%",
          }}
        >
          {control}
        </div>
      )}
      {view.required && (
        <span
          aria-hidden="true"
          className="pe-form-required pointer-events-none absolute"
          style={{ top: 0, left: -6, fontSize: 8, lineHeight: 1 }}
        >
          *
        </span>
      )}
      {view.readOnly && (
        <span
          role="img"
          aria-label={labels.readOnly}
          title={labels.readOnly}
          data-testid="pe-form-lock"
          className="pointer-events-auto absolute flex items-center justify-center rounded-full bg-background/90 text-muted-foreground"
          style={{ top: 1, right: 1, width: 9, height: 9 }}
        >
          <Lock aria-hidden="true" style={{ width: 6, height: 6 }} />
        </span>
      )}
      {design && (
        <span
          aria-hidden="true"
          className="pe-form-name pointer-events-none absolute bottom-full max-w-full truncate rounded-t-[2px] px-[2px] leading-tight"
          // U-space is physical: left, not start, in every layout direction.
          style={{ left: 0, fontSize: 7 }}
        >
          {view.name}
        </span>
      )}
      {design &&
        selected &&
        view.objectId &&
        (["nw", "ne", "sw", "se"] as const).map((corner) => (
          <span
            key={corner}
            aria-hidden="true"
            data-testid="pe-form-handle"
            className="pe-form-handle pointer-events-none absolute"
            style={{
              width: 7 * hairline,
              height: 7 * hairline,
              left: corner.endsWith("w") ? -3.5 * hairline : undefined,
              right: corner.endsWith("e") ? -3.5 * hairline : undefined,
              top: corner.startsWith("n") ? -3.5 * hairline : undefined,
              bottom: corner.startsWith("s") ? -3.5 * hairline : undefined,
            }}
          />
        ))}
    </div>
  );
});
