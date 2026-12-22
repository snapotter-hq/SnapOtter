import { Crop } from "lucide-react";
import { useTranslation } from "@/contexts/i18n-context";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { applyCropDraft } from "./crop-actions";
import { useCropDraft } from "./crop-store";
import { usePdfDocuments } from "./pdf-documents-context";

/**
 * Shown when the crop tool is left with a crop that was drawn but not
 * applied, so it is not lost without a word. It never blocks: the editor
 * stays usable and the prompt stays until answered.
 */
export function CropPrompt() {
  const { t } = useTranslation();
  const labels = t.pdfEditor.crop;
  const documents = usePdfDocuments();
  const pending = useCropDraft((s) => s.draft !== null);
  const tool = usePdfEditorStore((s) => s.tool);
  if (!pending || tool === "crop") return null;
  return (
    <section
      data-testid="pe-crop-prompt"
      aria-label={labels.unapplied}
      className="absolute bottom-2 start-1/2 z-40 flex w-[min(24rem,calc(100%-1rem))] -translate-x-1/2 items-center gap-2 rounded-lg border border-border bg-card px-3 py-2 shadow-xl rtl:translate-x-1/2"
    >
      <Crop size={14} className="shrink-0 text-primary" aria-hidden="true" />
      <span className="min-w-0 flex-1 text-xs text-foreground">{labels.unapplied}</span>
      <button
        type="button"
        data-testid="pe-crop-prompt-apply"
        onClick={() => {
          if (!applyCropDraft(documents)) useCropDraft.getState().clearDraft();
        }}
        className="rounded bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground hover:bg-primary/90"
      >
        {labels.apply}
      </button>
      <button
        type="button"
        data-testid="pe-crop-prompt-discard"
        onClick={() => useCropDraft.getState().clearDraft()}
        className="rounded px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
      >
        {labels.discard}
      </button>
    </section>
  );
}
