import { FileClock, History } from "lucide-react";
import { useTranslation } from "@/contexts/i18n-context";
import { format, formatDateTime } from "@/lib/format";
import type { DraftRecord } from "@/lib/pdf-editor/draft";

interface DraftBannerProps {
  draft: DraftRecord;
  onRestore: () => void;
  onDiscard: () => void;
}

/** Offered when the opened file has unsaved work from an earlier visit. */
export function DraftBanner({ draft, onRestore, onDiscard }: DraftBannerProps) {
  const { t, locale } = useTranslation();
  const labels = t.pdfEditor.draft;
  return (
    <div
      role="status"
      data-testid="pe-draft-banner"
      className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-border bg-primary/5 px-3 py-2 text-xs"
    >
      <History size={14} className="shrink-0 text-primary" aria-hidden="true" />
      <span className="min-w-0 flex-1 text-foreground">
        {format(labels.found, { time: formatDateTime(draft.savedAt, locale) })}
      </span>
      <div className="flex items-center gap-2">
        <button
          type="button"
          data-testid="pe-draft-restore"
          onClick={onRestore}
          className="rounded bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground hover:bg-primary/90"
        >
          {labels.restore}
        </button>
        <button
          type="button"
          data-testid="pe-draft-discard"
          onClick={onDiscard}
          className="rounded px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          {labels.discard}
        </button>
      </div>
    </div>
  );
}

interface DraftListProps {
  drafts: DraftRecord[];
  onRestore: (draft: DraftRecord) => void;
  onDiscard: (draft: DraftRecord) => void;
}

/** Unsaved work found on the welcome screen, newest first. */
export function DraftList({ drafts, onRestore, onDiscard }: DraftListProps) {
  const { t, locale } = useTranslation();
  const labels = t.pdfEditor.draft;
  if (drafts.length === 0) return null;
  return (
    <section
      data-testid="pe-draft-list"
      aria-labelledby="pe-draft-list-title"
      className="mx-auto w-full max-w-md rounded-xl border border-border bg-card"
    >
      <h2
        id="pe-draft-list-title"
        className="border-b border-border px-4 py-2 text-sm font-medium text-foreground"
      >
        {labels.listTitle}
      </h2>
      <ul className="divide-y divide-border">
        {drafts.map((draft) => (
          <li
            key={draft.key}
            data-testid="pe-draft-item"
            className="flex items-center gap-3 px-4 py-2.5"
          >
            <FileClock size={16} className="shrink-0 text-muted-foreground" aria-hidden="true" />
            <div className="min-w-0 flex-1 text-start">
              <p className="truncate text-sm text-foreground" title={draft.filename}>
                {draft.filename}
              </p>
              <p className="text-xs text-muted-foreground">
                {format(labels.listItem, { time: formatDateTime(draft.savedAt, locale) })}
              </p>
            </div>
            <button
              type="button"
              data-testid="pe-draft-item-restore"
              onClick={() => onRestore(draft)}
              className="rounded bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground hover:bg-primary/90"
            >
              {labels.restore}
            </button>
            <button
              type="button"
              data-testid="pe-draft-item-discard"
              onClick={() => onDiscard(draft)}
              className="rounded px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              {labels.discard}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
