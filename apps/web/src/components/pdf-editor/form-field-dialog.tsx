import { editObjectSchema, type InspectOption } from "@snapotter/shared";
import { ArrowDown, ArrowUp, Plus, RectangleEllipsis, X } from "lucide-react";
import {
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "@/contexts/i18n-context";
import { useFocusTrap } from "@/hooks/use-focus-trap";
import { format } from "@/lib/format";
import {
  choiceList,
  choiceOptions,
  defaultIsOn,
  FIELD_FONT_STACKS,
  type FieldAlignment,
  type FieldDraftErrors,
  type FieldFontFamily,
  type FormFieldObject,
  fieldDraftErrors,
  fieldFromWidget,
  groupExportValues,
  knownFields,
  nextExportValue,
  nextFieldName,
  saveField,
} from "@/lib/pdf-editor/forms";
import { newId } from "@/lib/pdf-editor/ids";
import { normalizeLinkUrl } from "@/lib/pdf-editor/links";
import { cn } from "@/lib/utils";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import {
  deleteFieldByName,
  deleteFieldWidget,
  type FieldDialogRequest,
  findField,
  useFormStore,
} from "./form-store";

interface Resolved {
  draft: FormFieldObject;
  /** The field's name before this edit, null for a new field. */
  ownName: string | null;
  /** The export value this field already has in its group (excluded from the clash check). */
  ownExport: string | null;
  create: boolean;
  /** A widget of the file (its name stays: other widgets may share it). */
  fromFile: boolean;
}

function resolve(request: FieldDialogRequest, optionLabel: (n: number) => string): Resolved | null {
  const state = usePdfEditorStore.getState();
  const known = knownFields(
    state.inspect.document,
    state.doc.pages,
    state.inspect.pages,
    state.doc.objects,
  );
  if (request.mode === "create") {
    const kind = request.kind;
    let name = nextFieldName(known, kind);
    let exportValue = "Yes";
    if (kind === "radio") {
      // A radio button joins the group made last, so a group is drawn button by button.
      const lastGroup = [...state.doc.objects]
        .reverse()
        .find((o) => o.type === "formField" && o.fieldType === "radio");
      if (lastGroup?.type === "formField") name = lastGroup.name;
      exportValue = nextExportValue(
        groupExportValues(name, state.doc.pages, state.inspect.pages, state.doc.objects),
      );
    }
    const draft = editObjectSchema.parse({
      id: newId(),
      pageId: request.pageId,
      type: "formField",
      fieldType: kind,
      name,
      rect: request.rect,
      exportValue,
      options: kind === "combo" || kind === "list" ? [optionLabel(1), optionLabel(2)] : [],
    }) as FormFieldObject;
    return { draft, ownName: null, ownExport: null, create: true, fromFile: false };
  }
  const view = findField({ pageId: request.pageId, key: request.key });
  if (!view) return null;
  if (view.objectId) {
    const object = state.doc.objects.find((o) => o.id === view.objectId);
    if (object?.type !== "formField") return null;
    return {
      draft: object,
      ownName: object.name,
      // The object is left out of the group's values below, and a widget it replaces is hidden.
      ownExport: null,
      create: false,
      fromFile: object.replacesXref !== undefined,
    };
  }
  const draft = fieldFromWidget(view, newId());
  if (!draft) return null;
  return { draft, ownName: view.name, ownExport: view.onState, create: false, fromFile: true };
}

const INPUT =
  "w-full rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary";

function Field({
  label,
  error,
  errorId,
  children,
}: {
  label: string;
  error?: string;
  errorId?: string;
  children: ReactNode;
}) {
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: every caller passes its control as children
    <label className="block text-sm">
      <span className="mb-1 block font-medium text-foreground">{label}</span>
      {children}
      {error && (
        <span id={errorId} role="alert" className="mt-1 block text-xs text-destructive">
          {error}
        </span>
      )}
    </label>
  );
}

function Check({
  label,
  checked,
  disabled,
  onChange,
  testId,
}: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
  testId: string;
}) {
  return (
    <label
      className={cn("flex items-center gap-2 text-sm text-foreground", disabled && "opacity-50")}
    >
      <input
        type="checkbox"
        data-testid={testId}
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
        className="h-4 w-4 accent-primary"
      />
      {label}
    </label>
  );
}

function OptionsEditor({
  options,
  onChange,
  error,
}: {
  options: InspectOption[];
  onChange: (options: InspectOption[]) => void;
  error?: string;
}) {
  const { t } = useTranslation();
  const labels = t.pdfEditor.forms.dialog;
  const move = (from: number, to: number) => {
    const next = [...options];
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item);
    onChange(next);
  };
  const edit = (index: number, patch: Partial<InspectOption>) =>
    onChange(options.map((o, i) => (i === index ? { ...o, ...patch } : o)));
  const iconButton =
    "flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40";
  return (
    <fieldset className="min-w-0" data-testid="pe-field-options">
      <legend className="mb-1 text-sm font-medium text-foreground">{labels.options}</legend>
      <p className="mb-1 text-xs text-muted-foreground">{labels.optionsHint}</p>
      <ol className="flex flex-col gap-1">
        {options.map((option, index) => (
          // Options are edited in place; their text can repeat while typing.
          // biome-ignore lint/suspicious/noArrayIndexKey: rows are positional
          <li key={index} className="flex items-center gap-1">
            <input
              type="text"
              data-testid="pe-field-option"
              aria-label={format(labels.option, { n: index + 1 })}
              value={option.label}
              onChange={(event) =>
                // An export value left equal to its label follows the label.
                edit(
                  index,
                  option.value === option.label
                    ? { label: event.target.value, value: event.target.value }
                    : { label: event.target.value },
                )
              }
              className={cn(INPUT, "min-w-0 py-1.5")}
            />
            <input
              type="text"
              data-testid="pe-field-option-value"
              spellCheck={false}
              aria-label={format(labels.optionValue, { n: index + 1 })}
              title={format(labels.optionValue, { n: index + 1 })}
              value={option.value}
              onChange={(event) => edit(index, { value: event.target.value })}
              className={cn(INPUT, "w-24 shrink-0 py-1.5 font-mono text-xs")}
            />
            <button
              type="button"
              aria-label={labels.moveUp}
              title={labels.moveUp}
              disabled={index === 0}
              onClick={() => move(index, index - 1)}
              className={iconButton}
            >
              <ArrowUp size={14} />
            </button>
            <button
              type="button"
              aria-label={labels.moveDown}
              title={labels.moveDown}
              disabled={index === options.length - 1}
              onClick={() => move(index, index + 1)}
              className={iconButton}
            >
              <ArrowDown size={14} />
            </button>
            <button
              type="button"
              data-testid="pe-field-option-remove"
              aria-label={labels.removeOption}
              title={labels.removeOption}
              onClick={() => onChange(options.filter((_, i) => i !== index))}
              className={iconButton}
            >
              <X size={14} />
            </button>
          </li>
        ))}
      </ol>
      <button
        type="button"
        data-testid="pe-field-option-add"
        onClick={() => {
          const text = format(labels.option, { n: options.length + 1 });
          onChange([...options, { value: text, label: text }]);
        }}
        className="mt-1 flex items-center gap-1 rounded-md px-2 py-1 text-sm text-primary-ink hover:bg-muted"
      >
        <Plus size={14} aria-hidden="true" />
        {labels.addOption}
      </button>
      {error && (
        <span role="alert" className="mt-1 block text-xs text-destructive">
          {error}
        </span>
      )}
    </fieldset>
  );
}

function FieldDialogBody({
  request,
  onClose,
}: {
  request: FieldDialogRequest;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const labels = t.pdfEditor.forms.dialog;
  const resolved = useMemo(
    () => resolve(request, (n) => format(labels.option, { n })),
    [request, labels.option],
  );
  const dialogRef = useRef<HTMLDivElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const nameErrorId = useId();
  const [draft, setDraft] = useState<FormFieldObject | null>(resolved?.draft ?? null);
  const [url, setUrl] = useState(
    resolved?.draft.buttonAction.kind === "url" ? resolved.draft.buttonAction.url : "",
  );
  const [showErrors, setShowErrors] = useState(false);
  useFocusTrap(dialogRef, true);

  const state = usePdfEditorStore.getState();
  const known = useMemo(
    () =>
      knownFields(state.inspect.document, state.doc.pages, state.inspect.pages, state.doc.objects),
    [state.inspect.document, state.doc.pages, state.inspect.pages, state.doc.objects],
  );
  const radioGroupNames = useMemo(
    () => [...known].filter(([, kind]) => kind === "radio").map(([name]) => name),
    [known],
  );
  const [groupMode, setGroupMode] = useState<"new" | "existing">(() =>
    resolved?.create &&
    resolved.draft.fieldType === "radio" &&
    known.get(resolved.draft.name) === "radio"
      ? "existing"
      : "new",
  );

  // Before paint, so the first keys typed land in the name field and nowhere else.
  useLayoutEffect(() => {
    nameRef.current?.focus();
    nameRef.current?.select();
  }, []);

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

  if (!resolved || !draft) return null;
  const kind = draft.fieldType;
  const patch = (next: Partial<FormFieldObject>) =>
    setDraft((current) => (current ? ({ ...current, ...next } as FormFieldObject) : current));

  const normalizedUrl = normalizeLinkUrl(url);
  const groupExports = groupExportValues(
    draft.name,
    state.doc.pages,
    state.inspect.pages,
    state.doc.objects.filter((o) => o.id !== draft.id),
  );
  const ownExportIndex =
    resolved.ownExport !== null && draft.name === resolved.ownName
      ? groupExports.indexOf(resolved.ownExport)
      : -1;
  if (ownExportIndex >= 0) groupExports.splice(ownExportIndex, 1);
  const final: FormFieldObject = {
    ...draft,
    name: draft.name.trim(),
    options: choiceOptions(
      choiceList(draft.options).map((option) => ({
        value: option.value.trim(),
        label: option.label.trim(),
      })),
    ),
    buttonAction:
      kind === "button" && draft.buttonAction.kind === "url"
        ? { kind: "url", url: normalizedUrl ?? url }
        : draft.buttonAction,
    comb: kind === "text" && draft.comb && draft.maxLength > 0 && !draft.multiline,
  };
  const errors: FieldDraftErrors = fieldDraftErrors(final, {
    known,
    deleted: state.doc.document.deleteFields,
    ownName: resolved.ownName,
    groupExports,
    urlValid: normalizedUrl !== null,
  });
  const nameError =
    groupMode === "existing" && kind === "radio" && resolved.create
      ? errors.name === "taken" || errors.name === "notRadio"
        ? "notRadio"
        : errors.name
      : errors.name;
  const show = (message: string | undefined) => (showErrors ? message : undefined);
  const nameMessage = nameError ? labels.nameErrors[nameError] : undefined;
  const exportMessage = errors.exportValue ? labels.exportErrors[errors.exportValue] : undefined;
  const optionsMessage =
    errors.options === "empty"
      ? labels.optionsEmpty
      : errors.options === "duplicate"
        ? labels.optionsDuplicate
        : undefined;

  const save = () => {
    const blocked =
      nameError ||
      errors.exportValue ||
      errors.options ||
      errors.url ||
      // A new group needs a name no field uses yet.
      (kind === "radio" && resolved.create && groupMode === "new" && known.has(final.name));
    if (blocked) {
      setShowErrors(true);
      return;
    }
    const parsed = editObjectSchema.safeParse(final);
    if (!parsed.success) {
      setShowErrors(true);
      return;
    }
    usePdfEditorStore
      .getState()
      .runCommand((doc) => saveField(doc, parsed.data as FormFieldObject, resolved.ownName));
    useFormStore.getState().select({ pageId: final.pageId, key: `o${final.id}` });
    onClose();
  };

  const remove = () => {
    deleteFieldByName(resolved.ownName ?? draft.name);
    onClose();
  };

  // One button of a radio group: the field the dialog opened on, by its view.
  const removeButton = () => {
    const view = request.mode === "edit" ? findField(request) : null;
    if (view) deleteFieldWidget(view);
    onClose();
  };

  const groupSize = kind === "radio" ? groupExports.length + 1 : 0;
  const newGroupTaken =
    kind === "radio" && resolved.create && groupMode === "new" && known.has(final.name);
  const choice = kind === "combo" || kind === "list";

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-4">
      <div aria-hidden="true" className="absolute inset-0 bg-black/60" onClick={onClose} />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-testid="pe-field-dialog"
        data-kind={kind}
        className="relative z-10 flex max-h-[90dvh] w-full max-w-md flex-col rounded-xl border border-border bg-background text-start shadow-xl"
      >
        <form
          noValidate
          className="flex min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
        >
          <div className="flex items-center gap-2.5 px-5 pt-5">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/10">
              <RectangleEllipsis size={15} className="text-primary" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h2 id={titleId} className="text-sm font-semibold text-foreground">
                {resolved.create ? labels.createTitle : labels.editTitle}
              </h2>
              <p className="text-xs text-muted-foreground">{t.pdfEditor.forms.kinds[kind]}</p>
            </div>
          </div>
          <div className="mt-4 flex min-h-0 flex-col gap-3 overflow-y-auto px-5 pb-1">
            {kind === "radio" && resolved.create && radioGroupNames.length > 0 && (
              <fieldset className="min-w-0">
                <legend className="mb-1 text-sm font-medium text-foreground">{labels.group}</legend>
                <div className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1">
                  {(["existing", "new"] as const).map((option) => (
                    <button
                      key={option}
                      type="button"
                      aria-pressed={groupMode === option}
                      data-testid={`pe-field-group-${option}`}
                      onClick={() => {
                        setGroupMode(option);
                        const name =
                          option === "existing"
                            ? radioGroupNames.includes(draft.name)
                              ? draft.name
                              : radioGroupNames[0]
                            : nextFieldName(known, "radio");
                        patch({
                          name,
                          exportValue: nextExportValue(
                            groupExportValues(
                              name,
                              state.doc.pages,
                              state.inspect.pages,
                              state.doc.objects,
                            ),
                          ),
                        });
                      }}
                      className={cn(
                        "rounded-md px-2 py-1.5 text-sm",
                        groupMode === option
                          ? "bg-background font-medium text-foreground shadow-sm"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {option === "existing" ? labels.existingGroup : labels.newGroup}
                    </button>
                  ))}
                </div>
              </fieldset>
            )}
            {kind === "radio" && resolved.create && groupMode === "existing" ? (
              <Field label={labels.group} error={show(nameMessage)} errorId={nameErrorId}>
                <select
                  data-testid="pe-field-group"
                  value={draft.name}
                  onChange={(event) => {
                    const name = event.target.value;
                    patch({
                      name,
                      exportValue: nextExportValue(
                        groupExportValues(
                          name,
                          state.doc.pages,
                          state.inspect.pages,
                          state.doc.objects,
                        ),
                      ),
                    });
                  }}
                  className={INPUT}
                >
                  {radioGroupNames.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </select>
              </Field>
            ) : (
              <Field
                label={kind === "radio" ? labels.group : labels.name}
                error={show(newGroupTaken ? labels.nameErrors.taken : nameMessage)}
                errorId={nameErrorId}
              >
                <input
                  ref={nameRef}
                  type="text"
                  data-testid="pe-field-name"
                  spellCheck={false}
                  autoComplete="off"
                  value={draft.name}
                  readOnly={resolved.fromFile && kind === "radio"}
                  aria-invalid={showErrors && (nameError !== undefined || newGroupTaken)}
                  aria-describedby={showErrors && nameError ? nameErrorId : undefined}
                  onChange={(event) => patch({ name: event.target.value })}
                  className={INPUT}
                />
              </Field>
            )}
            {(kind === "checkbox" || kind === "radio") && (
              <>
                <Field label={labels.exportValue} error={show(exportMessage)}>
                  <input
                    type="text"
                    data-testid="pe-field-export"
                    spellCheck={false}
                    value={draft.exportValue}
                    onChange={(event) => patch({ exportValue: event.target.value })}
                    className={INPUT}
                  />
                </Field>
                <Check
                  testId="pe-field-default-on"
                  label={kind === "checkbox" ? labels.defaultOn : labels.defaultSelected}
                  checked={defaultIsOn(draft)}
                  onChange={(on) => patch({ defaultValue: on ? draft.exportValue : "" })}
                />
              </>
            )}
            {kind === "text" && (
              <Field label={labels.defaultValue}>
                {draft.multiline ? (
                  <textarea
                    data-testid="pe-field-default"
                    value={draft.defaultValue}
                    onChange={(event) => patch({ defaultValue: event.target.value })}
                    rows={3}
                    className={INPUT}
                  />
                ) : (
                  <input
                    type="text"
                    data-testid="pe-field-default"
                    value={draft.defaultValue}
                    onChange={(event) => patch({ defaultValue: event.target.value })}
                    className={INPUT}
                  />
                )}
              </Field>
            )}
            {choice && (
              <>
                <OptionsEditor
                  options={choiceList(draft.options)}
                  onChange={(options) => patch({ options: choiceOptions(options) })}
                  error={show(optionsMessage)}
                />
                <Field label={labels.defaultValue}>
                  <select
                    data-testid="pe-field-default"
                    value={
                      choiceList(draft.options).some((o) => o.value === draft.defaultValue)
                        ? draft.defaultValue
                        : ""
                    }
                    onChange={(event) => patch({ defaultValue: event.target.value })}
                    className={INPUT}
                  >
                    <option value="">{labels.noDefault}</option>
                    {choiceList(draft.options)
                      .filter((o, i, all) => all.findIndex((x) => x.value === o.value) === i)
                      .map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                  </select>
                </Field>
                {kind === "list" ? (
                  <Check
                    testId="pe-field-multiselect"
                    label={labels.multiSelect}
                    checked={draft.multiSelect ?? false}
                    onChange={(multiSelect) => patch({ multiSelect })}
                  />
                ) : (
                  <Check
                    testId="pe-field-editable"
                    label={labels.editable}
                    checked={draft.editable ?? false}
                    onChange={(editable) => patch({ editable })}
                  />
                )}
              </>
            )}
            {kind === "text" && (
              <>
                <Check
                  testId="pe-field-multiline"
                  label={labels.multiline}
                  checked={draft.multiline}
                  onChange={(multiline) => patch({ multiline })}
                />
                <Field label={labels.maxLength}>
                  <input
                    type="number"
                    inputMode="numeric"
                    min={0}
                    max={100000}
                    data-testid="pe-field-maxlength"
                    value={draft.maxLength}
                    onChange={(event) =>
                      patch({
                        maxLength: Math.max(
                          0,
                          Math.min(100_000, Math.floor(Number(event.target.value) || 0)),
                        ),
                      })
                    }
                    className={INPUT}
                  />
                </Field>
                <div>
                  <Check
                    testId="pe-field-comb"
                    label={labels.comb}
                    checked={draft.comb && draft.maxLength > 0 && !draft.multiline}
                    disabled={draft.maxLength === 0 || draft.multiline}
                    onChange={(comb) => patch({ comb })}
                  />
                  <p className="ms-6 text-xs text-muted-foreground">{labels.combHint}</p>
                </div>
                <Check
                  testId="pe-field-password"
                  label={labels.password}
                  checked={draft.password ?? false}
                  onChange={(password) => patch({ password })}
                />
              </>
            )}
            {(kind === "text" || choice) && (
              <Field label={labels.alignment}>
                <select
                  data-testid="pe-field-alignment"
                  value={draft.alignment ?? "left"}
                  onChange={(event) => patch({ alignment: event.target.value as FieldAlignment })}
                  className={INPUT}
                >
                  {(["left", "center", "right"] as const).map((value) => (
                    <option key={value} value={value}>
                      {labels.alignments[value]}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            {(kind === "text" || choice || kind === "button") && (
              <div className="grid grid-cols-[1fr_auto] items-end gap-3">
                <Field label={labels.font}>
                  <select
                    data-testid="pe-field-font"
                    value={draft.fontFamily ?? "helv"}
                    onChange={(event) =>
                      patch({ fontFamily: event.target.value as FieldFontFamily })
                    }
                    className={INPUT}
                    style={{ fontFamily: FIELD_FONT_STACKS[draft.fontFamily ?? "helv"] }}
                  >
                    {(["helv", "tiro", "cour"] as const).map((value) => (
                      <option
                        key={value}
                        value={value}
                        style={{ fontFamily: FIELD_FONT_STACKS[value] }}
                      >
                        {labels.fonts[value]}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label={labels.textColor}>
                  <input
                    type="color"
                    data-testid="pe-field-color"
                    value={draft.textColor ?? "#000000"}
                    onChange={(event) => patch({ textColor: event.target.value })}
                    className="h-9 w-14 cursor-pointer rounded-md border border-border bg-background p-1"
                  />
                </Field>
              </div>
            )}
            {(kind === "text" || choice) && (
              <Field label={labels.fontSize}>
                <input
                  type="number"
                  inputMode="decimal"
                  min={0}
                  max={200}
                  step={0.5}
                  data-testid="pe-field-fontsize"
                  value={draft.fontSize}
                  onChange={(event) =>
                    patch({ fontSize: Math.max(0, Math.min(200, Number(event.target.value) || 0)) })
                  }
                  className={INPUT}
                />
              </Field>
            )}
            {kind === "button" && (
              <>
                <Field label={labels.buttonLabel}>
                  <input
                    type="text"
                    data-testid="pe-field-button-label"
                    value={draft.buttonLabel}
                    onChange={(event) => patch({ buttonLabel: event.target.value })}
                    className={INPUT}
                  />
                </Field>
                <Field label={labels.action}>
                  <select
                    data-testid="pe-field-action"
                    value={draft.buttonAction.kind}
                    onChange={(event) => {
                      const value = event.target.value;
                      patch({
                        buttonAction:
                          value === "url"
                            ? { kind: "url", url: normalizedUrl ?? "https://example.com" }
                            : { kind: value === "reset" ? "reset" : "none" },
                      });
                    }}
                    className={INPUT}
                  >
                    <option value="none">{labels.actions.none}</option>
                    <option value="reset">{labels.actions.reset}</option>
                    <option value="url">{labels.actions.url}</option>
                  </select>
                </Field>
                {draft.buttonAction.kind === "url" && (
                  <Field
                    label={labels.url}
                    error={show(errors.url ? labels.urlInvalid : undefined)}
                  >
                    <input
                      type="text"
                      inputMode="url"
                      spellCheck={false}
                      data-testid="pe-field-url"
                      placeholder="https://"
                      value={url}
                      onChange={(event) => setUrl(event.target.value)}
                      className={INPUT}
                    />
                  </Field>
                )}
              </>
            )}
            <Field label={labels.tooltip}>
              <input
                type="text"
                data-testid="pe-field-tooltip"
                value={draft.tooltip}
                onChange={(event) => patch({ tooltip: event.target.value })}
                className={INPUT}
              />
            </Field>
            <div className="flex flex-wrap gap-x-4 gap-y-2">
              <Check
                testId="pe-field-required"
                label={labels.required}
                checked={draft.required}
                onChange={(required) => patch({ required })}
              />
              {kind !== "button" && (
                <Check
                  testId="pe-field-readonly"
                  label={labels.readOnly}
                  checked={draft.readOnly}
                  onChange={(readOnly) => patch({ readOnly })}
                />
              )}
            </div>
            {!resolved.create && kind === "radio" && groupSize > 1 && (
              <p className="text-xs text-muted-foreground">
                {format(t.pdfEditor.forms.deleteGroupHint, { count: groupSize })}
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2 px-5 py-4">
            {!resolved.create && kind === "radio" && groupSize > 1 && (
              <button
                type="button"
                data-testid="pe-field-delete-button"
                onClick={removeButton}
                className="rounded-md px-3 py-2 text-sm text-destructive hover:bg-destructive/10"
              >
                {t.pdfEditor.forms.deleteButton}
              </button>
            )}
            {!resolved.create && (
              <button
                type="button"
                data-testid="pe-field-delete"
                onClick={remove}
                className="rounded-md px-3 py-2 text-sm text-destructive hover:bg-destructive/10"
              >
                {kind === "radio" && groupSize > 1 ? t.pdfEditor.forms.deleteGroup : labels.delete}
              </button>
            )}
            <div className="ms-auto flex gap-2">
              <button
                type="button"
                data-testid="pe-field-cancel"
                onClick={onClose}
                className="rounded-md border border-border px-3 py-2 text-sm text-foreground hover:bg-muted"
              >
                {labels.cancel}
              </button>
              <button
                type="submit"
                data-testid="pe-field-save"
                className="rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
              >
                {resolved.create ? labels.add : labels.save}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}

/** The form field dialog, opened by the form-fields tool (new field, or edit on double-click). */
export function FormFieldDialog() {
  const request = useFormStore((s) => s.dialog);
  const close = useFormStore((s) => s.closeDialog);
  if (!request) return null;
  return <FieldDialogBody request={request} onClose={close} />;
}
