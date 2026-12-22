import type { PipelineTemplate } from "@snapotter/shared";
import { ArrowRight, Workflow } from "lucide-react";
import { useTranslation } from "@/contexts/i18n-context";
import { getModalityName } from "@/lib/tool-i18n";
import { TemplateCard } from "./template-card";
import { groupTemplatesByModality } from "./templates-section";

interface TemplatesGalleryProps {
  onUse: (template: PipelineTemplate) => void;
  onStartFromScratch: () => void;
  sectionRef?: React.Ref<HTMLDivElement>;
}

export function TemplatesGallery({ onUse, onStartFromScratch, sectionRef }: TemplatesGalleryProps) {
  const { t } = useTranslation();
  const groups = groupTemplatesByModality();

  return (
    <div
      ref={sectionRef}
      data-testid="templates-gallery"
      className="flex h-full min-h-0 w-full min-w-0 flex-1 flex-col overflow-y-auto"
    >
      <div className="mx-auto w-full max-w-5xl px-4 py-5 sm:px-5 sm:py-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <div className="mb-1 flex items-center gap-2">
              <Workflow className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
              <h1 className="text-lg font-semibold text-foreground">{t.automate.title}</h1>
            </div>
            <h2 className="text-sm font-medium text-foreground">
              {t.automate.templatesGalleryHeading}
            </h2>
            <p className="mt-1 max-w-xl text-sm text-muted-foreground">
              {t.automate.templatesGalleryIntro}
            </p>
          </div>
          <button
            type="button"
            onClick={onStartFromScratch}
            data-testid="automate-start-from-scratch"
            className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg border border-border px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-muted"
          >
            {t.automate.startFromScratch}
            <ArrowRight className="h-4 w-4 rtl:rotate-180" aria-hidden="true" />
          </button>
        </div>

        <div className="mt-6 space-y-6">
          {groups.map((group) => (
            <section key={group.modality}>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                {getModalityName(t, group.modality, group.modality)}
              </h3>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
                {group.templates.map((tpl) => (
                  <TemplateCard key={tpl.id} template={tpl} onUse={onUse} size="gallery" />
                ))}
              </div>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
