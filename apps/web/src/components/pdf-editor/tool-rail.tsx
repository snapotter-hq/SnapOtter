import { Fragment } from "react";
import { useTranslation } from "@/contexts/i18n-context";
import { isMarkupSubtype } from "@/lib/pdf-editor/markup";
import { cn } from "@/lib/utils";
import { type PdfEditorToolId, usePdfEditorStore } from "@/stores/pdf-editor-store";
import { TOOL_GROUPS } from "./tool-groups";

export function useToolLabel(): (id: PdfEditorToolId) => string {
  const { t } = useTranslation();
  return (id) => t.pdfEditor.tools[id];
}

/** Desktop: the vertical tool column, grouped like the mobile tool sheet. */
export function ToolRail() {
  const { t } = useTranslation();
  const label = useToolLabel();
  const tool = usePdfEditorStore((s) => s.tool);
  const setTool = usePdfEditorStore((s) => s.setTool);

  return (
    <div
      role="toolbar"
      aria-orientation="vertical"
      aria-label={t.pdfEditor.tools.railLabel}
      data-testid="pe-tool-rail"
      className="flex w-11 shrink-0 flex-col items-center gap-0.5 overflow-y-auto border-e border-border bg-card py-2"
    >
      {TOOL_GROUPS.map((group, gi) => (
        <Fragment key={group.id}>
          {gi > 0 && <div aria-hidden="true" className="my-1 h-px w-5 bg-border" />}
          {group.tools.map(({ id, icon: Icon }) => {
            const active = tool === id;
            return (
              <button
                key={id}
                type="button"
                data-testid={`pe-tool-${id}`}
                data-tool={id}
                data-active={active ? "true" : "false"}
                aria-pressed={active}
                title={label(id)}
                aria-label={label(id)}
                // A markup tool marks up text already selected, so pressing it keeps the selection.
                onMouseDown={(event) => isMarkupSubtype(id) && event.preventDefault()}
                onClick={() => setTool(id, { userInitiated: true })}
                className={cn(
                  "flex h-8 w-8 items-center justify-center rounded-md transition-colors",
                  active
                    ? "bg-primary text-primary-foreground hover:bg-primary/90"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                <Icon size={17} />
              </button>
            );
          })}
        </Fragment>
      ))}
    </div>
  );
}
