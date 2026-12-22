import type {
  DocumentOps,
  EditDocument,
  EditObject,
  InspectPage,
  InspectWidget,
  PageRef,
  Rect,
} from "@snapotter/shared";
import { type Command, createCommand, type ObjectChange } from "@/stores/pdf-editor-history";
import { deepEqual } from "./doc-commands";

/*
 * Form fields as the editor shows them: the PDF's own widgets (from inspect)
 * and the formField objects made in this session, in one view model. Values
 * live in document.formValues keyed by the fully qualified field name; a
 * field without an entry shows the value the file (or the new field's
 * default) gives it. The server creates fields before it fills values, so a
 * field made here can be filled in the same save.
 */

export type FormFieldObject = Extract<EditObject, { type: "formField" }>;
export type FormFieldKind = FormFieldObject["fieldType"];
export type FormValue = DocumentOps["formValues"][string];

export const FORM_FIELD_KINDS: readonly FormFieldKind[] = [
  "text",
  "checkbox",
  "radio",
  "combo",
  "list",
  "signature",
  "button",
];

export interface FieldView {
  /** "w<xref>" for a widget of the file, "o<objectId>" for a formField object. */
  key: string;
  pageId: string;
  name: string;
  fieldType: InspectWidget["fieldType"];
  rect: Rect;
  options: string[];
  /** The name that selects a checkbox or radio button (its export value). */
  onState: string | null;
  required: boolean;
  readOnly: boolean;
  multiline: boolean;
  comb: boolean;
  password: boolean;
  maxLength: number;
  /** 0 = automatic. */
  fontSize: number;
  textColor: string;
  tooltip: string;
  multiSelect: boolean;
  editable: boolean;
  buttonLabel: string;
  /** The value before any edit here: the file's value, or a new field's default. */
  initial: string | boolean | string[];
  /** Set for a widget of the file. */
  xref: number | null;
  /** Set for a formField object. */
  objectId: string | null;
}

export function widgetView(pageId: string, widget: InspectWidget): FieldView {
  return {
    key: `w${widget.xref}`,
    pageId,
    name: widget.name,
    fieldType: widget.fieldType,
    rect: widget.rect,
    options: widget.options.map((option) => option.value),
    onState: widget.onState,
    required: widget.required,
    readOnly: widget.readOnly,
    multiline: widget.multiline,
    comb: widget.comb,
    password: widget.password,
    maxLength: widget.maxLength,
    fontSize: widget.fontSize,
    textColor: widget.textColor,
    tooltip: widget.tooltip,
    multiSelect: widget.multiSelect ?? false,
    editable: widget.editable ?? false,
    buttonLabel: "",
    initial: widget.value,
    xref: widget.xref,
    objectId: null,
  };
}

const TRUTHY = new Set(["true", "on", "yes", "1"]);

/** Whether a new checkbox or radio button starts selected (mirrors the server's rule). */
export function defaultIsOn(object: Pick<FormFieldObject, "defaultValue" | "exportValue">) {
  return (
    object.defaultValue === object.exportValue || TRUTHY.has(object.defaultValue.toLowerCase())
  );
}

function objectInitial(object: FormFieldObject): FieldView["initial"] {
  switch (object.fieldType) {
    case "checkbox":
    case "radio":
      return defaultIsOn(object);
    case "list":
      return object.defaultValue ? [object.defaultValue] : [];
    case "signature":
    case "button":
      return "";
    default:
      return object.defaultValue;
  }
}

export function objectView(object: FormFieldObject): FieldView {
  const button = object.fieldType === "checkbox" || object.fieldType === "radio";
  return {
    key: `o${object.id}`,
    pageId: object.pageId,
    name: object.name,
    fieldType: object.fieldType,
    rect: object.rect,
    options: object.options,
    onState: button ? object.exportValue : null,
    required: object.required,
    readOnly: object.readOnly,
    multiline: object.fieldType === "text" && object.multiline,
    comb: object.fieldType === "text" && object.comb && object.maxLength > 0,
    password: false,
    maxLength: object.fieldType === "text" ? object.maxLength : 0,
    fontSize: object.fontSize,
    textColor: "#000000",
    tooltip: object.tooltip,
    multiSelect: false,
    editable: false,
    buttonLabel: object.buttonLabel,
    initial: objectInitial(object),
    xref: null,
    objectId: object.id,
  };
}

/** Inspect data for a page of the base PDF; other pages have none yet. */
export function inspectFor(
  pageRef: PageRef,
  inspectPages: ReadonlyMap<number, InspectPage>,
): InspectPage | undefined {
  if (pageRef.kind !== "source" || pageRef.source !== "base") return undefined;
  return inspectPages.get(pageRef.index);
}

/**
 * The fields shown on one page: the file's widgets, minus those a formField
 * object replaces and fields queued for deletion, then this session's fields.
 */
export function pageFieldViews(
  pageRef: PageRef,
  inspectPage: InspectPage | undefined,
  pageObjects: readonly EditObject[],
  deleteFields: readonly string[],
): FieldView[] {
  const deleted = new Set(deleteFields);
  const replaced = new Set<number>();
  const fields: FormFieldObject[] = [];
  for (const object of pageObjects) {
    if (object.type !== "formField" || object.pageId !== pageRef.id) continue;
    fields.push(object);
    if (object.replacesXref !== undefined) replaced.add(object.replacesXref);
  }
  const views: FieldView[] = [];
  for (const widget of inspectPage?.widgets ?? []) {
    if (replaced.has(widget.xref) || deleted.has(widget.name)) continue;
    views.push(widgetView(pageRef.id, widget));
  }
  for (const object of fields) {
    if (!deleted.has(object.name)) views.push(objectView(object));
  }
  return views;
}

const ROW_TOLERANCE = 2;

/** The rect's top-left corner as the page is displayed, in rotated U units. */
function displayedCorner(rect: Rect, rotation: number): { x: number; y: number } {
  switch (rotation) {
    case 90:
      return { x: -rect.y1, y: rect.x0 };
    case 180:
      return { x: -rect.x1, y: -rect.y1 };
    case 270:
      return { x: rect.y0, y: -rect.x1 };
    default:
      return { x: rect.x0, y: rect.y0 };
  }
}

/**
 * Tab order within a page as it is displayed (page and view rotation
 * applied): top to bottom, then left to right, with fields whose tops are
 * within a couple of points counted as one row.
 */
export function tabOrder(views: readonly FieldView[], rotation: number): FieldView[] {
  const keyed = views.map((view) => ({ view, at: displayedCorner(view.rect, rotation) }));
  keyed.sort((a, b) => {
    const dy = a.at.y - b.at.y;
    if (Math.abs(dy) > ROW_TOLERANCE) return dy;
    return a.at.x - b.at.x;
  });
  return keyed.map((entry) => entry.view);
}

/** Radio buttons grouped by field name, in the order given. */
export function radioGroups(views: readonly FieldView[]): Map<string, FieldView[]> {
  const groups = new Map<string, FieldView[]>();
  for (const view of views) {
    if (view.fieldType !== "radio") continue;
    const group = groups.get(view.name);
    if (group) group.push(view);
    else groups.set(view.name, [view]);
  }
  return groups;
}

/** The export value of the selected button of a radio group, or null. */
export function selectedRadio(
  name: string,
  group: readonly FieldView[],
  formValues: DocumentOps["formValues"],
): string | null {
  const value = formValues[name];
  if (typeof value === "string") return value === "Off" || value === "" ? null : value;
  if (Array.isArray(value)) return value[0] ?? null;
  const on = group.find((view) => view.initial === true);
  return on?.onState ?? null;
}

/** Whether a checkbox shows checked. */
export function checkboxChecked(view: FieldView, formValues: DocumentOps["formValues"]): boolean {
  const value = formValues[view.name];
  if (typeof value === "boolean") return value;
  if (typeof value === "string") return value === view.onState || TRUTHY.has(value.toLowerCase());
  return view.initial === true;
}

/** A text or combo field's text. */
export function textValue(view: FieldView, formValues: DocumentOps["formValues"]): string {
  const value = formValues[view.name] ?? view.initial;
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value[0] ?? "";
  return "";
}

/** A list box's picks. */
export function listValue(view: FieldView, formValues: DocumentOps["formValues"]): string[] {
  const value = formValues[view.name] ?? view.initial;
  if (Array.isArray(value)) return value;
  if (typeof value === "string") return value === "" ? [] : [value];
  return [];
}

/** Fields that take a value. Signatures and push buttons do not. */
export function isFillable(view: Pick<FieldView, "fieldType">): boolean {
  return (
    view.fieldType !== "signature" && view.fieldType !== "button" && view.fieldType !== "unknown"
  );
}

/** Set one field's value; null when it already holds that value. */
export function setFormValue(doc: EditDocument, name: string, value: FormValue): Command | null {
  const current = doc.document.formValues;
  if (name in current && deepEqual(current[name], value)) return null;
  return createCommand(
    "form.fill",
    { document: doc.document },
    { document: { ...doc.document, formValues: { ...current, [name]: value } } },
  );
}

function withoutKey<T>(record: Record<string, T>, key: string): Record<string, T> {
  const { [key]: _gone, ...rest } = record;
  return rest;
}

/**
 * Delete a whole field by name, as one undo step: every formField object of
 * that name goes, its value is dropped, and when the file has the field its
 * name joins deleteFields. A radio group is one field, so this removes all
 * its buttons.
 */
export function deleteField(doc: EditDocument, name: string, inFile: boolean): Command | null {
  const before: ObjectChange[] = [];
  const after: ObjectChange[] = [];
  doc.objects.forEach((object, index) => {
    if (object.type !== "formField" || object.name !== name) return;
    before.push({ id: object.id, object, index });
    after.push({ id: object.id, object: null, index: 0 });
  });
  const ops = doc.document;
  const queue = inFile && !ops.deleteFields.includes(name);
  const hadValue = name in ops.formValues;
  if (before.length === 0 && !queue && !hadValue) return null;
  const document: DocumentOps = {
    ...ops,
    formValues: hadValue ? withoutKey(ops.formValues, name) : ops.formValues,
    deleteFields: queue ? [...ops.deleteFields, name] : ops.deleteFields,
  };
  return createCommand(
    "form.delete",
    { objects: before, document: ops },
    { objects: after, document },
  );
}

/**
 * Add or replace a formField object as one undo step. A rename carries the
 * value already typed into the field over to the new name.
 */
export function saveField(
  doc: EditDocument,
  object: FormFieldObject,
  previousName: string | null = null,
): Command | null {
  const index = doc.objects.findIndex((o) => o.id === object.id);
  if (!doc.pages.some((page) => page.id === object.pageId)) {
    throw new Error(`unknown page ${object.pageId}`);
  }
  const current = index >= 0 ? doc.objects[index] : null;
  const objectChanged = !current || !deepEqual(current, object);
  const ops = doc.document;
  const rename =
    previousName !== null && previousName !== object.name && previousName in ops.formValues;
  if (!objectChanged && !rename) return null;
  const before: { objects: ObjectChange[]; document?: DocumentOps } = {
    objects: [{ id: object.id, object: current, index: index >= 0 ? index : 0 }],
  };
  const after: { objects: ObjectChange[]; document?: DocumentOps } = {
    objects: [{ id: object.id, object, index: index >= 0 ? index : doc.objects.length }],
  };
  if (rename && previousName !== null) {
    before.document = ops;
    after.document = {
      ...ops,
      formValues: {
        ...withoutKey(ops.formValues, previousName),
        [object.name]: ops.formValues[previousName],
      },
    };
  }
  return createCommand(current ? "form.edit" : "form.add", before, after);
}

/** Every field name in use: the file's (on pages inspected so far) and this session's. */
export function knownFields(
  pages: readonly PageRef[],
  inspectPages: ReadonlyMap<number, InspectPage>,
  objects: readonly EditObject[],
): Map<string, InspectWidget["fieldType"]> {
  const names = new Map<string, InspectWidget["fieldType"]>();
  const seen = new Set<number>();
  for (const pageRef of pages) {
    const inspect = inspectFor(pageRef, inspectPages);
    if (!inspect || seen.has(inspect.index)) continue;
    seen.add(inspect.index);
    for (const widget of inspect.widgets) {
      if (!names.has(widget.name)) names.set(widget.name, widget.fieldType);
    }
  }
  for (const object of objects) {
    if (object.type === "formField" && !names.has(object.name)) {
      names.set(object.name, object.fieldType);
    }
  }
  return names;
}

export type FieldNameError = "empty" | "invalid" | "taken" | "deleted" | "notRadio";

const NAME = /^[^.]+(\.[^.]+)*$/;

/**
 * Why a field name cannot be used, or null. Names are unique per document;
 * radio buttons joining a group share the group's name on purpose.
 * `ownName` is the field's current name when editing (keeping it is fine).
 */
export function fieldNameError(
  name: string,
  options: {
    known: ReadonlyMap<string, InspectWidget["fieldType"]>;
    deleted: readonly string[];
    ownName?: string | null;
    joinRadioGroup?: boolean;
  },
): FieldNameError | null {
  if (name.trim() === "") return "empty";
  if (name.length > 256 || !NAME.test(name) || name.includes(String.fromCharCode(0))) {
    return "invalid";
  }
  if (name === options.ownName) return null;
  // The server deletes fields after it creates them, so a new field under a
  // deleted name would be deleted too.
  if (options.deleted.includes(name)) return "deleted";
  const existing = options.known.get(name);
  if (options.joinRadioGroup) return existing === "radio" ? null : "notRadio";
  return existing === undefined ? null : "taken";
}

/** The export values the buttons of a radio group already use. */
export function groupExportValues(
  name: string,
  pages: readonly PageRef[],
  inspectPages: ReadonlyMap<number, InspectPage>,
  objects: readonly EditObject[],
): string[] {
  const values = new Set<string>();
  const replaced = new Set<number>();
  for (const object of objects) {
    if (object.type === "formField" && object.replacesXref !== undefined) {
      replaced.add(object.replacesXref);
    }
  }
  const seen = new Set<number>();
  for (const pageRef of pages) {
    const inspect = inspectFor(pageRef, inspectPages);
    if (!inspect || seen.has(inspect.index)) continue;
    seen.add(inspect.index);
    for (const widget of inspect.widgets) {
      if (widget.name === name && widget.onState && !replaced.has(widget.xref)) {
        values.add(widget.onState);
      }
    }
  }
  for (const object of objects) {
    if (object.type === "formField" && object.fieldType === "radio" && object.name === name) {
      values.add(object.exportValue);
    }
  }
  return [...values];
}

/** The first "Choice N" not already in use. */
export function nextExportValue(taken: readonly string[], base = "Choice"): string {
  const used = new Set(taken);
  for (let n = 1; ; n++) {
    const value = `${base}${n}`;
    if (!used.has(value)) return value;
  }
}

/** The first "<base>N" field name not in use. */
export function nextFieldName(known: ReadonlyMap<string, unknown>, base: string): string {
  for (let n = 1; ; n++) {
    const name = `${base}${n}`;
    if (!known.has(name)) return name;
  }
}

/**
 * The formField that edits a widget of the file: same name and settings, the
 * file's value as its default, replacing the widget by xref.
 */
export function fieldFromWidget(view: FieldView, id: string): FormFieldObject | null {
  if (view.xref === null || view.fieldType === "unknown") return null;
  const kind = view.fieldType;
  let defaultValue = "";
  if (kind === "checkbox" || kind === "radio") {
    defaultValue = view.initial === true ? (view.onState ?? "") : "";
  } else if (Array.isArray(view.initial)) {
    defaultValue = view.initial[0] ?? "";
  } else if (typeof view.initial === "string") {
    defaultValue = view.initial;
  }
  return {
    id,
    pageId: view.pageId,
    type: "formField",
    fieldType: kind,
    name: view.name,
    rect: view.rect,
    tooltip: view.tooltip,
    required: view.required,
    readOnly: view.readOnly,
    defaultValue,
    options: view.options,
    exportValue: view.onState ?? "Yes",
    multiline: view.multiline,
    maxLength: view.maxLength,
    comb: view.comb,
    fontSize: view.fontSize,
    buttonLabel: "",
    buttonAction: { kind: "none" },
    replacesXref: view.xref,
  };
}

/** The font size a field is drawn at, for 0 (automatic) the way viewers size it. */
export function displayFontSize(
  view: Pick<FieldView, "fontSize" | "rect" | "multiline" | "fieldType">,
): number {
  if (view.fontSize > 0) return view.fontSize;
  const height = view.rect.y1 - view.rect.y0;
  // Several lines (a multiline text or a list box's rows) keep body-text size.
  if (view.multiline || view.fieldType === "list") return Math.min(12, Math.max(4, height * 0.7));
  return Math.min(24, Math.max(4, (height - 4) * 0.75));
}

export interface FieldDraftErrors {
  name?: FieldNameError;
  exportValue?: "empty" | "off" | "taken";
  options?: "empty" | "duplicate";
  url?: "invalid";
}

/**
 * What stops a field from the dialog being saved. `groupExports` are the
 * export values the radio group already uses, the field's own excluded.
 */
export function fieldDraftErrors(
  draft: FormFieldObject,
  context: {
    known: ReadonlyMap<string, InspectWidget["fieldType"]>;
    deleted: readonly string[];
    ownName: string | null;
    groupExports: readonly string[];
    urlValid: boolean;
  },
): FieldDraftErrors {
  const errors: FieldDraftErrors = {};
  const radio = draft.fieldType === "radio";
  const name = fieldNameError(draft.name, {
    known: context.known,
    deleted: context.deleted,
    ownName: context.ownName,
    joinRadioGroup: radio && context.known.get(draft.name) === "radio",
  });
  if (name) errors.name = name;
  if (draft.fieldType === "checkbox" || radio) {
    const value = draft.exportValue;
    if (value.trim() === "") errors.exportValue = "empty";
    else if (value === "Off") errors.exportValue = "off";
    else if (radio && context.groupExports.includes(value)) errors.exportValue = "taken";
  }
  if (draft.fieldType === "combo" || draft.fieldType === "list") {
    const options = draft.options.map((option) => option.trim());
    if (options.length === 0 || options.some((option) => option === "")) errors.options = "empty";
    else if (new Set(options).size !== options.length) errors.options = "duplicate";
  }
  if (draft.fieldType === "button" && draft.buttonAction.kind === "url" && !context.urlValid) {
    errors.url = "invalid";
  }
  return errors;
}

export interface FormsBannerState {
  /** The file has an XFA form, which the editor cannot fill. */
  xfa: boolean;
  /** Show the note that calculations and scripts do not run (until dismissed once). */
  scriptsNote: boolean;
}

/** What the forms banner shows for a document, or null for none. */
export function formsBanner(
  flags: { hasForms: boolean; xfa: boolean } | null | undefined,
  closed: boolean,
  scriptsNoteSeen: boolean,
): FormsBannerState | null {
  if (!flags || closed || (!flags.hasForms && !flags.xfa)) return null;
  return { xfa: flags.xfa, scriptsNote: !scriptsNoteSeen };
}
