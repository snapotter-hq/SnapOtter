/**
 * Turns the widget annotations pdf.js reports for a page into the field list
 * the Fill PDF Form panel renders.
 *
 * The server is the authority on what can be filled (it enumerates with
 * PyMuPDF and refuses XFA, scans and empty documents); this adapter exists so
 * the panel can show inputs before uploading anything. It is pure so the
 * mapping is unit-tested without a browser or a PDF.
 */

export type PdfFormFieldType = "text" | "checkbox" | "radio" | "choice" | "signature";

export interface PdfFormField {
  name: string;
  type: PdfFormFieldType;
  /** Zero-based page index, so the panel can order fields the way they print. */
  page: number;
  value: string | boolean | string[];
  readOnly: boolean;
  required: boolean;
  multiline?: boolean;
  multiple?: boolean;
  options?: Array<{ value: string; label: string }>;
}

/** The subset of a pdf.js annotation this adapter reads. */
export interface PdfJsWidgetAnnotation {
  subtype?: string;
  fieldName?: string;
  fieldType?: string;
  fieldValue?: unknown;
  alternativeText?: string;
  readOnly?: boolean;
  required?: boolean;
  multiLine?: boolean;
  checkBox?: boolean;
  radioButton?: boolean;
  pushButton?: boolean;
  multiSelect?: boolean;
  exportValue?: string | null;
  options?: Array<{ exportValue?: string | null; displayValue?: string | null }>;
}

function stringValue(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    const first = value[0];
    return typeof first === "string" ? first : "";
  }
  return "";
}

function asStrings(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string");
}

function choiceOptions(annotation: PdfJsWidgetAnnotation) {
  return (annotation.options ?? []).map((option) => {
    const value = option.exportValue ?? option.displayValue ?? "";
    return { value, label: option.displayValue || value };
  });
}

/**
 * Map one page's annotations. Radio group widgets share a field name, so the
 * group is merged into a single field whose options are the widgets' export
 * values and whose value is the selected one.
 */
export function annotationsToFormFields(
  annotations: readonly PdfJsWidgetAnnotation[],
  page: number,
): PdfFormField[] {
  const fields: PdfFormField[] = [];
  const byName = new Map<string, PdfFormField>();

  for (const annotation of annotations) {
    if (annotation.subtype !== "Widget") continue;
    const name = annotation.fieldName ?? "";
    if (!name) continue;

    if (annotation.fieldType === "Tx") {
      fields.push({
        name,
        type: "text",
        page,
        value: stringValue(annotation.fieldValue),
        readOnly: annotation.readOnly === true,
        required: annotation.required === true,
        multiline: annotation.multiLine === true,
      });
      continue;
    }

    if (annotation.fieldType === "Ch") {
      const options = choiceOptions(annotation);
      const selected = annotation.multiSelect
        ? asStrings(annotation.fieldValue)
        : stringValue(annotation.fieldValue);
      fields.push({
        name,
        type: "choice",
        page,
        value: selected,
        readOnly: annotation.readOnly === true,
        required: annotation.required === true,
        multiple: annotation.multiSelect === true,
        options,
      });
      continue;
    }

    if (annotation.fieldType === "Btn") {
      if (annotation.pushButton === true) continue;
      if (annotation.radioButton === true) {
        const state = annotation.exportValue ?? "";
        const existing = byName.get(name);
        if (existing) {
          if (state && !existing.options?.some((option) => option.value === state)) {
            existing.options = [...(existing.options ?? []), { value: state, label: state }];
          }
          if (!existing.value && annotation.fieldValue === state) existing.value = state;
          continue;
        }
        const field: PdfFormField = {
          name,
          type: "radio",
          page,
          value: annotation.fieldValue === state && state ? state : "",
          readOnly: annotation.readOnly === true,
          required: annotation.required === true,
          options: state ? [{ value: state, label: state }] : [],
        };
        fields.push(field);
        byName.set(name, field);
        continue;
      }
      if (annotation.checkBox === true) {
        const onState = annotation.exportValue ?? "Yes";
        const checked =
          typeof annotation.fieldValue === "string" &&
          annotation.fieldValue !== "Off" &&
          annotation.fieldValue === onState;
        fields.push({
          name,
          type: "checkbox",
          page,
          value: checked,
          readOnly: annotation.readOnly === true,
          required: annotation.required === true,
        });
      }
      continue;
    }

    if (annotation.fieldType === "Sig") {
      fields.push({
        name,
        type: "signature",
        page,
        value: "",
        readOnly: true,
        required: annotation.required === true,
      });
    }
  }

  return fields;
}

/** Map every page's annotations in page order. */
export function pagesToFormFields(
  pages: ReadonlyArray<readonly PdfJsWidgetAnnotation[]>,
): PdfFormField[] {
  return pages.flatMap((annotations, page) => annotationsToFormFields(annotations, page));
}
