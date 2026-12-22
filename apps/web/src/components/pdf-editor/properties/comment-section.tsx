import type { EditObject } from "@snapotter/shared";
import { useTranslation } from "@/contexts/i18n-context";
import { useCommentTargetOf } from "../comment-open";
import { CommentThreadEditor, useCommentEntry } from "../comment-thread";
import { Section, SectionStack } from "./controls";
import type { PropertySectionProps } from "./registry";

/**
 * The "Comment" part of an annotation's properties: its comment, status and
 * replies. Every annotation type's section ends with it (markup, note, ink,
 * shape, stamp, measure).
 */
export function CommentSection({ object }: { object: EditObject }) {
  const { t } = useTranslation();
  const target = useCommentTargetOf(object);
  const entry = useCommentEntry(target);
  if (!entry) return null;
  return (
    <Section title={t.pdfEditor.comments.title}>
      <CommentThreadEditor entry={entry} idPrefix="pe-comment-props" />
    </Section>
  );
}

/** Annotation types whose own section is not built yet show their comment. */
export function AnnotationProperties({ objects }: PropertySectionProps) {
  const object = objects[0];
  if (!object) return null;
  return (
    <SectionStack testId="pe-properties-annotation">
      <CommentSection object={object} />
    </SectionStack>
  );
}
