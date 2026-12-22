import { Replace, SquareX, X } from "lucide-react";
import { toast } from "sonner";
import { useTranslation } from "@/contexts/i18n-context";
import { format } from "@/lib/format";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { FindFields } from "../find-fields";
import type { LeftPanelTabProps } from "../left-panel-tabs";
import { redactAllMatches, redactHit } from "../redaction-actions";
import { removeReplaceAll } from "../search-actions";
import { useSearchStore } from "../search-store";
import { MAX_SEARCH_HITS } from "../use-text-search";

/** Results shown in the list; the counter still counts every match. */
const LIST_LIMIT = 500;

/** The Search tab: find fields, every match with its page and context, and pending replacements. */
export function SearchPanel({ onSelectPage }: LeftPanelTabProps) {
  const { t } = useTranslation();
  const labels = t.pdfEditor.search;
  const hits = useSearchStore((s) => s.hits);
  const active = useSearchStore((s) => s.active);
  const redactLabels = t.pdfEditor.redact;
  const pending = usePdfEditorStore((s) => s.doc.document.replaceAll);
  const query = useSearchStore((s) => s.query);
  const shown = hits.slice(0, LIST_LIMIT);

  return (
    <div data-testid="pe-search-panel" className="flex h-full min-h-0 flex-col">
      <div className="flex flex-col gap-2 border-b border-border p-3">
        <FindFields replace={false} onShowPage={onSelectPage} surface="panel" />
        <button
          type="button"
          data-testid="pe-open-replace"
          onClick={() => useSearchStore.getState().openDialog()}
          className="flex h-8 items-center justify-center gap-1.5 rounded-md border border-border text-xs font-medium text-foreground hover:bg-muted"
        >
          <Replace size={14} aria-hidden="true" />
          {labels.openReplace}
        </button>
        <button
          type="button"
          data-testid="pe-redact-all"
          disabled={!query.trim()}
          onClick={() => {
            const outcome = redactAllMatches();
            if (outcome === "added") {
              toast.success(format(redactLabels.redactAllAdded, { query: query.trim() }), {
                id: "pdf-editor-redact-all",
              });
            } else if (outcome === "duplicate") {
              toast.info(redactLabels.redactAllDuplicate, { id: "pdf-editor-redact-all" });
            }
          }}
          className="flex h-8 items-center justify-center gap-1.5 rounded-md border border-border text-xs font-medium text-foreground hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40"
        >
          <SquareX size={14} aria-hidden="true" />
          {redactLabels.redactAll}
        </button>
      </div>
      {pending.length > 0 && (
        <section
          data-testid="pe-replace-pending"
          aria-label={labels.pendingTitle}
          className="flex flex-col gap-1 border-b border-border p-3"
        >
          <h3 className="text-xs font-medium text-muted-foreground">{labels.pendingTitle}</h3>
          <ul className="flex flex-col gap-1">
            {pending.map((spec, index) => (
              <li
                // biome-ignore lint/suspicious/noArrayIndexKey: entries have no id and keep their order
                key={index}
                data-testid="pe-replace-pending-item"
                className="flex items-center gap-1 text-xs text-foreground"
              >
                <span className="min-w-0 flex-1 truncate">
                  {format(labels.pendingItem, { find: spec.find, replace: spec.replace })}
                </span>
                <button
                  type="button"
                  aria-label={labels.removePending}
                  title={labels.removePending}
                  data-testid="pe-replace-pending-remove"
                  onClick={() => removeReplaceAll(index)}
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  <X size={12} />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <ol data-testid="pe-search-results" className="min-h-0 flex-1 overflow-y-auto py-1">
        {shown.map((hit, index) => (
          <li key={hit.id} className="group flex items-start">
            <button
              type="button"
              data-testid="pe-search-result"
              data-active={index === active ? "true" : "false"}
              aria-current={index === active ? "true" : undefined}
              disabled={hit.hidden}
              onClick={() => {
                useSearchStore.getState().setActive(index);
                onSelectPage(hit.pageIndex);
              }}
              className={
                hit.hidden
                  ? "flex min-w-0 flex-1 cursor-not-allowed flex-col gap-0.5 ps-3 pe-1 py-1.5 text-start opacity-60"
                  : index === active
                    ? "flex min-w-0 flex-1 flex-col gap-0.5 bg-muted ps-3 pe-1 py-1.5 text-start"
                    : "flex min-w-0 flex-1 flex-col gap-0.5 ps-3 pe-1 py-1.5 text-start hover:bg-muted/60"
              }
            >
              <span className="text-[11px] font-medium text-muted-foreground">
                {format(labels.page, { page: hit.pageIndex + 1 })}
                {hit.hidden && (
                  <span data-testid="pe-search-result-hidden"> ({t.pdfEditor.crop.hiddenHit})</span>
                )}
              </span>
              <span dir="auto" className="line-clamp-2 break-words text-xs text-foreground">
                {hit.before}
                <mark className="rounded-sm bg-amber-300/70 px-0.5 text-foreground">
                  {hit.match}
                </mark>
                {hit.after}
              </span>
            </button>
            <button
              type="button"
              aria-label={redactLabels.redactHit}
              title={redactLabels.redactHit}
              data-testid="pe-search-result-redact"
              onClick={() => redactHit(hit)}
              className="me-1 mt-1 flex h-7 w-7 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-destructive"
            >
              <SquareX size={14} />
            </button>
          </li>
        ))}
        {hits.length >= MAX_SEARCH_HITS && (
          <li className="px-3 py-1.5 text-xs text-muted-foreground">
            {format(labels.results, { count: `${MAX_SEARCH_HITS}+` })}
          </li>
        )}
      </ol>
    </div>
  );
}
