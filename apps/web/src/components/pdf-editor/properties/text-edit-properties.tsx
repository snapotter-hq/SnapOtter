import { type EditObject, PDF_EDITOR_FONTS } from "@snapotter/shared";
import { Bold, Italic, PencilLine, RotateCcw } from "lucide-react";
import { NumberSlider } from "@/components/common/number-slider";
import { useTranslation } from "@/contexts/i18n-context";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { useTextEditFont, useTextEditOverflow } from "../objects/text-edit-object";
import { startEditingTextEdit } from "../text-edit-actions";
import {
  ActionButton,
  ColorField,
  Section,
  SectionStack,
  TEXT_COLOR_PRESETS,
  ToggleButton,
} from "./controls";
import type { PropertySectionProps } from "./registry";
import { fontScriptGroup, SCRIPT_GROUP_ORDER } from "./text-box-properties";

type TextEdit = Extract<EditObject, { type: "textEdit" }>;

const ORIGINAL = "original";

/** A span edit: its text, font (the original or a catalog font), size, colour, and revert. */
export function TextEditProperties({ objects }: PropertySectionProps) {
  const { t } = useTranslation();
  const labels = t.pdfEditor.editText;
  const boxLabels = t.pdfEditor.textBox;
  const edit = objects[0] as TextEdit | undefined;
  const font = useTextEditFont(
    edit ?? {
      font: { family: ORIGINAL, bold: false, italic: false },
      originalFont: { name: "", xref: null, flags: 0 },
    },
  );
  const overflow = useTextEditOverflow(edit ?? ({ text: "" } as TextEdit), font);
  if (!edit) return null;

  const set = (patch: Partial<TextEdit>, field: string) =>
    usePdfEditorStore
      .getState()
      .updateObject(edit.id, patch, { coalesceKey: `props:${edit.id}:${field}` });

  return (
    <SectionStack testId="pe-properties-textEdit">
      <ActionButton testId="pe-text-edit-edit" onClick={() => startEditingTextEdit(edit)}>
        <PencilLine />
        {boxLabels.editText}
      </ActionButton>
      <Section title={labels.originalText}>
        <p data-testid="pe-text-edit-original" className="break-words text-sm text-foreground">
          {edit.originalText}
        </p>
      </Section>
      {edit.text.trim() === "" && (
        <p role="status" className="rounded-md bg-muted p-2 text-xs text-foreground">
          {labels.removed}
        </p>
      )}
      {overflow && (
        <p
          data-testid="pe-text-edit-overflow-note"
          role="status"
          className="rounded-md bg-amber-500/10 p-2 text-xs text-foreground"
        >
          {labels.overflow}
        </p>
      )}
      {edit.ocr && <p className="text-xs text-muted-foreground">{labels.ocrNote}</p>}
      <Section title={boxLabels.font}>
        <select
          data-testid="pe-text-edit-font"
          aria-label={boxLabels.font}
          value={edit.font.family}
          onChange={(event) => {
            const family = event.target.value;
            // A catalog font takes the original's weight and slant, which the flags carried.
            const fromOriginal = edit.font.family === ORIGINAL && family !== ORIGINAL;
            const bold = fromOriginal ? font.fontWeight === "bold" : edit.font.bold;
            const italic = fromOriginal ? font.fontStyle === "italic" : edit.font.italic;
            set({ font: { family, bold, italic } }, "font");
          }}
          className="h-9 rounded-md border border-border bg-background px-2 text-sm text-foreground"
        >
          <option value={ORIGINAL}>
            {edit.originalFont.name
              ? `${labels.originalFont} (${edit.originalFont.name})`
              : labels.originalFont}
          </option>
          {SCRIPT_GROUP_ORDER.map((group) => {
            const fonts = PDF_EDITOR_FONTS.filter((f) => fontScriptGroup(f) === group);
            if (fonts.length === 0) return null;
            return (
              <optgroup key={group} label={boxLabels.scripts[group]}>
                {fonts.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.label}
                  </option>
                ))}
              </optgroup>
            );
          })}
        </select>
        <p data-testid="pe-text-edit-font-hint" className="text-xs text-muted-foreground">
          {edit.font.family === ORIGINAL ? labels.originalFontHint : boxLabels.previewApprox}
        </p>
      </Section>
      <NumberSlider
        id="pe-text-edit-size"
        label={boxLabels.size}
        value={edit.size}
        min={4}
        max={144}
        unit="pt"
        onChange={(size) => set({ size: Math.min(1000, Math.max(1, size)) }, "size")}
      />
      <div className="flex gap-1">
        <ToggleButton
          label={boxLabels.bold}
          testId="pe-text-edit-bold"
          pressed={font.fontWeight === "bold"}
          onClick={() => set({ font: { ...edit.font, bold: !edit.font.bold } }, "bold")}
        >
          <Bold />
        </ToggleButton>
        <ToggleButton
          label={boxLabels.italic}
          testId="pe-text-edit-italic"
          pressed={font.fontStyle === "italic"}
          onClick={() => set({ font: { ...edit.font, italic: !edit.font.italic } }, "italic")}
        >
          <Italic />
        </ToggleButton>
      </div>
      <ColorField
        id="pe-text-edit-color"
        label={boxLabels.color}
        value={edit.color}
        presets={TEXT_COLOR_PRESETS}
        onChange={(color) => color && set({ color }, "color")}
      />
      <ActionButton
        testId="pe-text-edit-revert"
        onClick={() => usePdfEditorStore.getState().removeObjects([edit.id])}
      >
        <RotateCcw />
        {labels.revert}
      </ActionButton>
    </SectionStack>
  );
}
