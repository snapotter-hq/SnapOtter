import type { EditObject } from "@snapotter/shared";
import { Link as LinkIcon } from "lucide-react";
import { useTranslation } from "@/contexts/i18n-context";
import { format } from "@/lib/format";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { useEditingStore } from "../editing-store";
import { ActionButton, SectionStack } from "./controls";
import type { PropertySectionProps } from "./registry";

type LinkObject = Extract<EditObject, { type: "link" }>;

export function LinkProperties({ objects }: PropertySectionProps) {
  const { t } = useTranslation();
  const labels = t.pdfEditor.link;
  const link = objects[0] as LinkObject | undefined;
  const pages = usePdfEditorStore((s) => s.doc.pages);
  if (!link) return null;
  const target = link.target;
  const pageIndex =
    target.kind === "page" ? pages.findIndex((page) => page.id === target.pageId) : -1;
  const summary =
    target.kind === "url"
      ? format(labels.toUrl, { url: target.url })
      : pageIndex >= 0
        ? format(labels.toPage, { page: pageIndex + 1 })
        : labels.toNothing;
  return (
    <SectionStack testId="pe-properties-link">
      <p data-testid="pe-link-summary" className="break-all text-sm text-foreground">
        {summary}
      </p>
      <ActionButton
        testId="pe-link-edit"
        onClick={() =>
          useEditingStore.getState().openLinkDialog({ mode: "edit", objectId: link.id })
        }
      >
        <LinkIcon />
        {labels.edit}
      </ActionButton>
      <p className="text-xs text-muted-foreground">{labels.hiddenNote}</p>
    </SectionStack>
  );
}
