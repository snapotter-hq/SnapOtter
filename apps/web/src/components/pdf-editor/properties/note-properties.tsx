import type { EditObject } from "@snapotter/shared";
import { useTranslation } from "@/contexts/i18n-context";
import { NOTE_STYLE_KEY, type NoteIcon, noteStyle } from "@/lib/pdf-editor/markup";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { NoteStyleFields, restyleNote } from "../comment-popup";
import { CommentSection } from "./comment-section";
import { SectionStack } from "./controls";
import type { PropertySectionProps } from "./registry";

type Note = Extract<EditObject, { type: "note" }>;

export function NoteProperties({ objects }: PropertySectionProps) {
  const note = objects[0] as Note | undefined;
  if (!note) return null;
  return (
    <SectionStack testId="pe-properties-note">
      <NoteStyleFields
        value={{ icon: note.icon as NoteIcon, color: note.color }}
        onChange={(patch) => restyleNote(note.id, patch)}
        idPrefix="pe-note"
      />
      <CommentSection object={note} />
    </SectionStack>
  );
}

/** With the note tool active and nothing selected: the look of the next note. */
export function NoteToolProperties() {
  const { t } = useTranslation();
  const toolOptions = usePdfEditorStore((s) => s.toolOptions);
  const style = noteStyle(toolOptions);
  return (
    <SectionStack testId="pe-properties-note-tool">
      <p className="text-xs text-muted-foreground">{t.pdfEditor.note.toolHint}</p>
      <NoteStyleFields
        value={style}
        onChange={(patch) =>
          usePdfEditorStore.getState().setToolOptions({ [NOTE_STYLE_KEY]: { ...style, ...patch } })
        }
        idPrefix="pe-note-tool"
      />
    </SectionStack>
  );
}
