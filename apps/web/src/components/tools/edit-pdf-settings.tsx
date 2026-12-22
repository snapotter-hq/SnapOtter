import { ANALYTICS_EVENTS } from "@snapotter/shared";
import { Link } from "react-router";
import { useTranslation } from "@/contexts/i18n-context";
import { track } from "@/lib/analytics";
import { useFileStore } from "@/stores/file-store";

// The PDF editor is a full-screen surface at /pdf-editor, not a settings
// panel. The tool page only hands people over to it.
export function EditPdfSettings() {
  const { t } = useTranslation();
  const s = t.toolSettings["edit-pdf"];
  const fileCount = useFileStore((st) => st.entries.length);

  return (
    <div className="space-y-4">
      <p className="text-xs text-muted-foreground">{s.description}</p>
      <Link
        to="/pdf-editor"
        data-testid="edit-pdf-open-editor"
        onClick={() =>
          track(ANALYTICS_EVENTS.TOOL_STARTED, {
            tool_id: "edit-pdf",
            is_batch: false,
            file_count: Math.max(fileCount, 1),
          })
        }
        className="inline-flex w-full items-center justify-center rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"
      >
        {s.open}
      </Link>
    </div>
  );
}
