import { FilePen } from "lucide-react";
import { useTranslation } from "@/contexts/i18n-context";
import { usePageTitle } from "@/hooks/use-page-title";

// Placeholder shell: the viewport, open flow and panels land with the rest of
// the web foundation work.
export function PdfEditorPage() {
  const { t } = useTranslation();
  usePageTitle(t.pdfEditor.title);

  return (
    <div
      data-testid="pdf-editor-page"
      className="flex h-dvh flex-col items-center justify-center gap-3 px-4 text-center"
    >
      <FilePen className="h-10 w-10 text-primary" aria-hidden="true" />
      <h1 className="text-xl font-semibold text-foreground">{t.pdfEditor.welcome.heading}</h1>
      <p className="max-w-md text-sm text-muted-foreground">{t.pdfEditor.welcome.description}</p>
    </div>
  );
}
