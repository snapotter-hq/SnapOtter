import { type EditObject, PDF_EDITOR_FONTS, type PdfEditorFont } from "@snapotter/shared";
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Bold,
  Italic,
  PencilLine,
  Underline,
} from "lucide-react";
import type { ReactNode } from "react";
import { NumberSlider } from "@/components/common/number-slider";
import { useTranslation } from "@/contexts/i18n-context";
import { format } from "@/lib/format";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { startTextEditing, useEditingStore } from "../editing-store";
import { usePreviewFont } from "../objects/text-box-object";
import {
  DEFAULT_TEXT_BOX_STYLE,
  TEXT_BOX_STYLE_OPTION,
  type TextBoxStyle,
} from "../tools/text-box-tool";
import {
  ActionButton,
  ColorField,
  FILL_COLOR_PRESETS,
  OpacityField,
  Section,
  SectionStack,
  TEXT_COLOR_PRESETS,
  ToggleButton,
} from "./controls";
import type { PropertySectionProps } from "./registry";

type TextBox = Extract<EditObject, { type: "textBox" }>;
type ScriptGroup = "latin" | "arabic" | "hebrew" | "devanagari" | "bengali" | "thai" | "cjk";

export const SCRIPT_GROUP_ORDER: readonly ScriptGroup[] = [
  "latin",
  "arabic",
  "hebrew",
  "devanagari",
  "bengali",
  "thai",
  "cjk",
];

/** Which script group the family list shows a catalog font under. */
export function fontScriptGroup(font: PdfEditorFont): ScriptGroup {
  if (font.id.includes("-cjk-")) return "cjk";
  const script = font.scripts[0]?.toLowerCase();
  if (script && (SCRIPT_GROUP_ORDER as readonly string[]).includes(script))
    return script as ScriptGroup;
  return "latin";
}

const STYLE_KEYS = new Set<string>(Object.keys(DEFAULT_TEXT_BOX_STYLE));

const ALIGN_ICONS: Record<TextBox["align"], ReactNode> = {
  left: <AlignLeft />,
  center: <AlignCenter />,
  right: <AlignRight />,
  justify: <AlignJustify />,
};

export function TextBoxProperties({ objects }: PropertySectionProps) {
  const { t } = useTranslation();
  const labels = t.pdfEditor.textBox;
  const box = objects[0] as TextBox | undefined;
  const fitScale = useEditingStore((s) => (box ? (s.fitScales[box.id] ?? 1) : 1));
  const font = usePreviewFont(box?.font ?? { family: "noto-sans", bold: false, italic: false });
  if (!box) return null;
  const exact = font.fontFamily.startsWith('"PdfEditor ');

  const set = (patch: Partial<TextBox>, field: string) => {
    const store = usePdfEditorStore.getState();
    store.updateObject(box.id, patch, { coalesceKey: `props:${box.id}:${field}` });
    // New boxes start with the look last chosen here.
    const style = Object.fromEntries(
      Object.entries(patch).filter(([key]) => STYLE_KEYS.has(key)),
    ) as Partial<TextBoxStyle>;
    const remembered = store.toolOptions[TEXT_BOX_STYLE_OPTION] as
      | Partial<TextBoxStyle>
      | undefined;
    store.setToolOptions({ [TEXT_BOX_STYLE_OPTION]: { ...remembered, ...style } });
  };

  return (
    <SectionStack testId="pe-properties-textBox">
      <ActionButton testId="pe-text-edit" onClick={() => startTextEditing(box.id)}>
        <PencilLine />
        {labels.editText}
      </ActionButton>
      {box.mode !== "annotation" && fitScale < 0.999 && (
        <p
          data-testid="pe-text-overflow-note"
          role="status"
          className="rounded-md bg-amber-500/10 p-2 text-xs text-foreground"
        >
          {format(labels.overflowNote, { percent: Math.round(fitScale * 100) })}
        </p>
      )}
      <Section title={labels.font}>
        <select
          data-testid="pe-text-font"
          aria-label={labels.font}
          value={box.font.family}
          onChange={(event) => set({ font: { ...box.font, family: event.target.value } }, "font")}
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
        <p
          data-testid="pe-text-font-hint"
          data-exact={exact}
          className="text-xs text-muted-foreground"
        >
          {exact ? labels.previewExact : labels.previewApprox}
        </p>
      </Section>
      <NumberSlider
        id="pe-text-size"
        label={labels.size}
        value={box.size}
        min={4}
        max={144}
        unit="pt"
        onChange={(size) => set({ size: Math.min(1000, Math.max(1, size)) }, "size")}
      />
      <div className="flex gap-1">
        <ToggleButton
          label={labels.bold}
          testId="pe-text-bold"
          pressed={box.font.bold}
          onClick={() => set({ font: { ...box.font, bold: !box.font.bold } }, "bold")}
        >
          <Bold />
        </ToggleButton>
        <ToggleButton
          label={labels.italic}
          testId="pe-text-italic"
          pressed={box.font.italic}
          onClick={() => set({ font: { ...box.font, italic: !box.font.italic } }, "italic")}
        >
          <Italic />
        </ToggleButton>
        <ToggleButton
          label={labels.underline}
          testId="pe-text-underline"
          pressed={box.underline}
          onClick={() => set({ underline: !box.underline }, "underline")}
        >
          <Underline />
        </ToggleButton>
      </div>
      <ColorField
        id="pe-text-color"
        label={labels.color}
        value={box.color}
        presets={TEXT_COLOR_PRESETS}
        onChange={(color) => color && set({ color }, "color")}
      />
      <Section title={labels.align}>
        <fieldset aria-label={labels.align} className="min-w-0 flex gap-1">
          {(Object.keys(ALIGN_ICONS) as TextBox["align"][]).map((align) => (
            <ToggleButton
              key={align}
              label={labels.alignModes[align]}
              testId={`pe-text-align-${align}`}
              pressed={box.align === align}
              onClick={() => set({ align }, "align")}
            >
              {ALIGN_ICONS[align]}
            </ToggleButton>
          ))}
        </fieldset>
      </Section>
      <NumberSlider
        id="pe-text-line-height"
        label={labels.lineHeight}
        value={box.lineHeight}
        min={0.8}
        max={3}
        step={0.05}
        inputStep={0.05}
        onChange={(lineHeight) => set({ lineHeight }, "lineHeight")}
      />
      <ColorField
        id="pe-text-background"
        label={labels.background}
        value={box.background}
        presets={FILL_COLOR_PRESETS}
        allowNone
        onChange={(background) => set({ background }, "background")}
      />
      <ColorField
        id="pe-text-border"
        label={labels.border}
        value={box.border && box.border.width > 0 ? box.border.color : null}
        presets={TEXT_COLOR_PRESETS}
        allowNone
        onChange={(color) =>
          set({ border: color ? { color, width: box.border?.width || 1 } : null }, "borderColor")
        }
      />
      {box.border && box.border.width > 0 && (
        <NumberSlider
          id="pe-text-border-width"
          label={labels.borderWidth}
          value={box.border.width}
          min={0}
          max={20}
          step={0.5}
          inputStep={0.5}
          unit="pt"
          onChange={(width) =>
            set(
              { border: width > 0 && box.border ? { ...box.border, width } : null },
              "borderWidth",
            )
          }
        />
      )}
      <OpacityField
        id="pe-text-opacity"
        value={box.opacity}
        onChange={(opacity) => set({ opacity }, "opacity")}
      />
      <Section title={labels.mode}>
        <fieldset aria-label={labels.mode} className="min-w-0 grid grid-cols-2 gap-1">
          {(["content", "annotation"] as const).map((mode) => (
            <ToggleButton
              key={mode}
              label={mode === "content" ? labels.modeContent : labels.modeAnnotation}
              testId={`pe-text-mode-${mode}`}
              pressed={box.mode === mode}
              onClick={() => set({ mode }, "mode")}
            >
              {mode === "content" ? labels.modeContent : labels.modeAnnotation}
            </ToggleButton>
          ))}
        </fieldset>
        <p className="text-xs text-muted-foreground">{labels.modeHint}</p>
      </Section>
    </SectionStack>
  );
}
