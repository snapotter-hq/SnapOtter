import {
  CircleDot,
  List,
  type LucideIcon,
  MousePointerClick,
  Pencil,
  Signature,
  SquareCheck,
  SquareChevronDown,
  TextCursorInput,
  Trash2,
} from "lucide-react";
import { useTranslation } from "@/contexts/i18n-context";
import { format } from "@/lib/format";
import { FORM_FIELD_KINDS, type FormFieldKind } from "@/lib/pdf-editor/forms";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import {
  currentPageFields,
  deleteFieldByName,
  deleteFieldWidget,
  FORM_KIND_OPTION,
  findField,
  formFieldKind,
  useFormStore,
} from "../form-store";
import { ActionButton, Section, SectionStack, ToggleButton } from "./controls";

const KIND_ICONS: Record<FormFieldKind, LucideIcon> = {
  text: TextCursorInput,
  checkbox: SquareCheck,
  radio: CircleDot,
  combo: SquareChevronDown,
  list: List,
  signature: Signature,
  button: MousePointerClick,
};

/** The "Highlight fields" switch, shared by the tool options and the forms banner. */
export function HighlightFieldsToggle({ testId }: { testId: string }) {
  const { t } = useTranslation();
  const highlight = useFormStore((s) => s.highlight);
  return (
    <label className="flex items-center gap-2 text-sm text-foreground">
      <input
        type="checkbox"
        data-testid={testId}
        checked={highlight}
        onChange={(event) => useFormStore.getState().setHighlight(event.target.checked)}
        className="h-4 w-4 accent-primary"
      />
      {t.pdfEditor.forms.highlight}
    </label>
  );
}

function SelectedField() {
  const { t } = useTranslation();
  const labels = t.pdfEditor.forms;
  const selected = useFormStore((s) => s.selected);
  // Re-resolve whenever the document changes, so an undo that removes the field clears this.
  usePdfEditorStore((s) => s.doc);
  const view = findField(selected);
  if (!selected || !view) {
    return <p className="text-xs text-muted-foreground">{labels.noSelection}</p>;
  }
  const groupSize =
    view.fieldType === "radio"
      ? currentPageFields(selected.pageId).filter(
          (v) => v.fieldType === "radio" && v.name === view.name,
        ).length
      : 0;
  const kindLabel = view.fieldType === "unknown" ? view.fieldType : labels.kinds[view.fieldType];
  return (
    <div data-testid="pe-form-selected" data-field-name={view.name} className="flex flex-col gap-2">
      <p className="text-sm text-foreground">
        <span className="font-medium break-all">{view.name}</span>{" "}
        <span className="text-muted-foreground">({kindLabel})</span>
      </p>
      <div className="flex flex-wrap gap-2">
        <ActionButton
          testId="pe-form-edit"
          disabled={view.fieldType === "unknown"}
          onClick={() =>
            useFormStore
              .getState()
              .openDialog({ mode: "edit", pageId: selected.pageId, key: view.key })
          }
        >
          <Pencil aria-hidden="true" />
          {labels.edit}
        </ActionButton>
        {groupSize > 1 && (
          <ActionButton testId="pe-form-delete-button" onClick={() => deleteFieldWidget(view)}>
            <Trash2 aria-hidden="true" />
            {labels.deleteButton}
          </ActionButton>
        )}
        <ActionButton testId="pe-form-delete" onClick={() => deleteFieldByName(view.name)}>
          <Trash2 aria-hidden="true" />
          {groupSize > 1 ? labels.deleteGroup : labels.delete}
        </ActionButton>
      </div>
      {groupSize > 1 && (
        <p className="text-xs text-muted-foreground">
          {format(labels.deleteGroupHint, { count: groupSize })}
        </p>
      )}
    </div>
  );
}

/** Options of the form-fields tool: the kind of field to draw, highlighting, the picked field. */
export function FormToolProperties() {
  const { t } = useTranslation();
  const labels = t.pdfEditor.forms;
  const kind = usePdfEditorStore((s) => formFieldKind(s.toolOptions));
  return (
    <SectionStack testId="pe-properties-form-tool">
      <p className="text-xs text-muted-foreground">{labels.toolHint}</p>
      <Section title={labels.kind}>
        <div className="flex flex-wrap gap-1">
          {FORM_FIELD_KINDS.map((id) => {
            const Icon = KIND_ICONS[id];
            return (
              <ToggleButton
                key={id}
                label={labels.kinds[id]}
                pressed={kind === id}
                testId={`pe-form-kind-${id}`}
                onClick={() =>
                  usePdfEditorStore.getState().setToolOptions({ [FORM_KIND_OPTION]: id })
                }
              >
                <Icon />
              </ToggleButton>
            );
          })}
        </div>
      </Section>
      <HighlightFieldsToggle testId="pe-form-highlight-tool" />
      <Section title={labels.selected}>
        <SelectedField />
      </Section>
    </SectionStack>
  );
}
