import { Search, ShieldAlert, SquareX, X } from "lucide-react";
import { useMemo } from "react";
import { useTranslation } from "@/contexts/i18n-context";
import { format } from "@/lib/format";
import { marksByPage } from "@/lib/pdf-editor/redaction";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import type { LeftPanelTabProps } from "../left-panel-tabs";
import { RedactPreviewToggle } from "../properties/redaction-properties";
import { removeRedactSearch } from "../redaction-actions";
import { redactSearchCount, useRedactionUi } from "../redaction-store";

function RemoveButton({
  label,
  testId,
  onClick,
}: {
  label: string;
  testId: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      data-testid={testId}
      onClick={onClick}
      className="flex h-7 w-7 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
    >
      <X size={14} />
    </button>
  );
}

/**
 * The Redactions tab: every mark by page and every pending "redact all
 * matches" entry with its match count, the warning that saving removes the
 * content for good, the preview switch and the metadata scrub option.
 */
export function RedactionsPanel({ onSelectPage }: LeftPanelTabProps) {
  const { t } = useTranslation();
  const labels = t.pdfEditor.redact;
  const pages = usePdfEditorStore((s) => s.doc.pages);
  const objects = usePdfEditorStore((s) => s.doc.objects);
  const searches = usePdfEditorStore((s) => s.doc.document.redactSearch);
  const scrub = usePdfEditorStore((s) => s.doc.export.scrubMetadata);
  const searchPreview = useRedactionUi((s) => s.searchPreview);
  const grouped = useMemo(() => marksByPage({ pages, objects }), [pages, objects]);
  const empty = grouped.length === 0 && searches.length === 0;

  return (
    <div data-testid="pe-redactions-panel" className="flex h-full min-h-0 flex-col">
      <div className="flex flex-col gap-3 border-b border-border p-3">
        <p
          data-testid="pe-redactions-explainer"
          className="flex gap-2 rounded-md bg-destructive/10 p-2 text-xs text-foreground"
        >
          <ShieldAlert size={14} className="mt-0.5 shrink-0 text-destructive" aria-hidden="true" />
          <span>{labels.explainer}</span>
        </p>
        <RedactPreviewToggle testId="pe-redactions-preview" />
        <label className="flex items-start gap-2 text-sm text-foreground">
          <input
            type="checkbox"
            data-testid="pe-redactions-scrub"
            checked={scrub}
            onChange={(event) => {
              useRedactionUi.getState().setScrubChosen();
              usePdfEditorStore.getState().updateExport({ scrubMetadata: event.target.checked });
            }}
            className="mt-0.5 h-4 w-4 accent-primary"
          />
          <span className="flex flex-col gap-0.5">
            {labels.scrubMetadata}
            <span className="text-xs text-muted-foreground">{labels.scrubHint}</span>
          </span>
        </label>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {empty && (
          <p data-testid="pe-redactions-empty" className="px-3 py-6 text-sm text-muted-foreground">
            {labels.empty}
          </p>
        )}
        {searches.length > 0 && (
          <section
            aria-label={labels.searchTitle}
            className="flex flex-col gap-1 border-b border-border p-3"
          >
            <h3 className="text-xs font-medium text-muted-foreground">{labels.searchTitle}</h3>
            <p data-testid="pe-redact-search-estimate" className="text-xs text-muted-foreground">
              {labels.searchEstimate}
            </p>
            <ul className="flex flex-col gap-1">
              {searches.map((spec, index) => {
                const count = redactSearchCount(searchPreview, searches, index);
                return (
                  <li
                    // biome-ignore lint/suspicious/noArrayIndexKey: entries have no id and keep their order
                    key={index}
                    data-testid="pe-redact-search-item"
                    className="flex items-center gap-2 text-xs text-foreground"
                  >
                    <Search size={14} className="shrink-0 text-muted-foreground" aria-hidden />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate font-medium">
                        {format(labels.searchItem, { query: spec.query })}
                      </span>
                      <span
                        data-testid="pe-redact-search-count"
                        data-count={count ?? undefined}
                        className="text-muted-foreground"
                      >
                        {count === null
                          ? labels.searchCounting
                          : format(labels.searchCount, { count })}
                      </span>
                    </span>
                    <RemoveButton
                      label={labels.removeSearch}
                      testId="pe-redact-search-remove"
                      onClick={() => removeRedactSearch(index)}
                    />
                  </li>
                );
              })}
            </ul>
          </section>
        )}
        {grouped.length > 0 && (
          <section aria-label={labels.marksTitle} className="flex flex-col gap-2 p-3">
            <h3 className="text-xs font-medium text-muted-foreground">{labels.marksTitle}</h3>
            {grouped.map((group) => (
              <div key={group.pageId} className="flex flex-col gap-1">
                <h4 className="text-[11px] font-medium text-muted-foreground">
                  {format(labels.page, { page: group.pageIndex + 1 })}
                </h4>
                <ul className="flex flex-col gap-0.5">
                  {group.marks.map((mark, index) => (
                    <li
                      key={mark.id}
                      data-testid="pe-redaction-item"
                      className="flex items-center gap-1 text-xs text-foreground"
                    >
                      <button
                        type="button"
                        title={labels.jump}
                        data-testid="pe-redaction-jump"
                        onClick={() => {
                          usePdfEditorStore.getState().select([mark.id]);
                          onSelectPage(group.pageIndex);
                        }}
                        className="flex min-w-0 flex-1 items-center gap-2 rounded px-1 py-1 text-start hover:bg-muted"
                      >
                        <SquareX size={14} className="shrink-0 text-destructive" aria-hidden />
                        <span className="flex min-w-0 flex-col">
                          <span className="truncate">
                            {mark.overlayText || format(labels.mark, { n: index + 1 })}
                          </span>
                          {mark.rects.length > 1 && (
                            <span className="text-muted-foreground">
                              {format(labels.boxes, { count: mark.rects.length })}
                            </span>
                          )}
                        </span>
                      </button>
                      <RemoveButton
                        label={labels.remove}
                        testId="pe-redaction-remove"
                        onClick={() => usePdfEditorStore.getState().removeObjects([mark.id])}
                      />
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </section>
        )}
      </div>
    </div>
  );
}
