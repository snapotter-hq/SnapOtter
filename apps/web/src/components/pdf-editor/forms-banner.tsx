import { RectangleEllipsis, TriangleAlert, X } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "@/contexts/i18n-context";
import { formsBanner } from "@/lib/pdf-editor/forms";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { HighlightFieldsToggle } from "./properties/form-tool-properties";

const SCRIPTS_NOTE_KEY = "snapotter-pdf-editor-form-scripts-note";

function scriptsNoteSeen(): boolean {
  try {
    return localStorage.getItem(SCRIPTS_NOTE_KEY) === "seen";
  } catch {
    return false;
  }
}

function markScriptsNoteSeen(): void {
  try {
    localStorage.setItem(SCRIPTS_NOTE_KEY, "seen");
  } catch {
    // Without storage the note shows again next time; nothing else depends on it.
  }
}

/**
 * Shown above a PDF with form fields: the "Highlight fields" switch, a note
 * (until dismissed once in this browser) that field calculations and scripts
 * don't run here, and for XFA forms that only the AcroForm fields are shown.
 */
export function FormsBanner() {
  const { t } = useTranslation();
  const labels = t.pdfEditor.forms;
  const flags = usePdfEditorStore((s) => s.inspect.document?.flags);
  const [closed, setClosed] = useState(false);
  const [noteSeen] = useState(scriptsNoteSeen);
  const state = formsBanner(flags, closed, noteSeen);
  if (!state) return null;
  return (
    <div
      role="status"
      data-testid="pe-forms-banner"
      data-xfa={state.xfa ? "true" : "false"}
      className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-border bg-primary/5 px-3 py-2 text-xs"
    >
      {state.xfa ? (
        <TriangleAlert size={14} className="shrink-0 text-primary" aria-hidden="true" />
      ) : (
        <RectangleEllipsis size={14} className="shrink-0 text-primary" aria-hidden="true" />
      )}
      <span className="min-w-0 flex-1 text-foreground">
        <span data-testid={state.xfa ? "pe-forms-xfa" : undefined}>
          {state.xfa ? labels.xfa : labels.banner}
        </span>
        {state.scriptsNote && (
          <span data-testid="pe-forms-scripts-note" className="text-muted-foreground">
            {" "}
            {labels.scriptsNote}
          </span>
        )}
      </span>
      <HighlightFieldsToggle testId="pe-form-highlight" />
      <button
        type="button"
        data-testid="pe-forms-banner-close"
        aria-label={labels.dismiss}
        title={labels.dismiss}
        onClick={() => {
          markScriptsNoteSeen();
          setClosed(true);
        }}
        className="flex h-6 w-6 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
      >
        <X size={14} />
      </button>
    </div>
  );
}
