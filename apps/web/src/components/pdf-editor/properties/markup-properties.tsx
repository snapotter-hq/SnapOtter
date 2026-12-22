import type { EditObject } from "@snapotter/shared";
import { Highlighter, Spline, Strikethrough, Underline } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "@/contexts/i18n-context";
import {
  MARKUP_COLOR_PRESETS,
  MARKUP_SUBTYPES,
  type MarkupObject,
  type MarkupStyle,
  type MarkupSubtype,
  markupStyle,
  markupStyleKey,
} from "@/lib/pdf-editor/markup";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { CommentSection } from "./comment-section";
import { ColorField, OpacityField, Section, SectionStack, ToggleButton } from "./controls";
import type { PropertySectionProps } from "./registry";

const SUBTYPE_ICONS: Record<MarkupSubtype, ReactNode> = {
  highlight: <Highlighter />,
  underline: <Underline />,
  strikeout: <Strikethrough />,
  squiggly: <Spline />,
};

function rememberStyle(subtype: MarkupSubtype, patch: Partial<MarkupStyle>) {
  const store = usePdfEditorStore.getState();
  store.setToolOptions({
    [markupStyleKey(subtype)]: { ...markupStyle(store.toolOptions, subtype), ...patch },
  });
}

function StyleFields({
  idPrefix,
  style,
  onChange,
}: {
  idPrefix: string;
  style: MarkupStyle;
  onChange: (patch: Partial<MarkupStyle>) => void;
}) {
  const { t } = useTranslation();
  return (
    <>
      <ColorField
        id={`${idPrefix}-color`}
        label={t.pdfEditor.markup.color}
        value={style.color}
        presets={MARKUP_COLOR_PRESETS}
        onChange={(color) => color && onChange({ color })}
      />
      <OpacityField
        id={`${idPrefix}-opacity`}
        value={style.opacity}
        onChange={(opacity) => onChange({ opacity })}
      />
    </>
  );
}

/** A markup's colour, opacity and kind (the next mark of that kind keeps the style), and its comment. */
export function MarkupProperties({ objects }: PropertySectionProps) {
  const { t } = useTranslation();
  const markup = objects[0] as MarkupObject | undefined;
  if (!markup) return null;
  const update = (patch: Partial<MarkupObject>, key?: string) =>
    usePdfEditorStore
      .getState()
      .updateObject(
        markup.id,
        patch as Partial<EditObject>,
        key ? { coalesceKey: `props:${markup.id}:${key}` } : undefined,
      );
  return (
    <SectionStack testId="pe-properties-markup">
      <Section title={t.pdfEditor.markup.kind}>
        <div className="flex gap-1">
          {MARKUP_SUBTYPES.map((subtype) => (
            <ToggleButton
              key={subtype}
              label={t.pdfEditor.tools[subtype]}
              pressed={markup.subtype === subtype}
              testId={`pe-markup-kind-${subtype}`}
              onClick={() => update({ subtype })}
            >
              {SUBTYPE_ICONS[subtype]}
            </ToggleButton>
          ))}
        </div>
      </Section>
      <StyleFields
        idPrefix="pe-markup"
        style={{ color: markup.color, opacity: markup.opacity }}
        onChange={(patch) => {
          update(patch, Object.keys(patch).join(","));
          rememberStyle(markup.subtype, patch);
        }}
      />
      <CommentSection object={markup} />
    </SectionStack>
  );
}

/** With a markup tool active and nothing selected: the style of the next mark. */
export function MarkupToolProperties({ subtype }: { subtype: MarkupSubtype }) {
  const { t } = useTranslation();
  const toolOptions = usePdfEditorStore((s) => s.toolOptions);
  const style = markupStyle(toolOptions, subtype);
  return (
    <SectionStack testId="pe-properties-markup-tool">
      <p className="text-xs text-muted-foreground">{t.pdfEditor.markup.toolHint}</p>
      <StyleFields
        idPrefix="pe-markup-tool"
        style={style}
        onChange={(patch) => rememberStyle(subtype, patch)}
      />
    </SectionStack>
  );
}
