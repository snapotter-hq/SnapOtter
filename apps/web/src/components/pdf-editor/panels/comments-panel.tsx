import { ArrowLeft, MessageSquare, Trash2 } from "lucide-react";
import { useMemo } from "react";
import { useTranslation } from "@/contexts/i18n-context";
import { format, formatDateTime } from "@/lib/format";
import {
  COMMENT_KINDS,
  COMMENT_STATUSES,
  type CommentEntry,
  type CommentFilter,
  commentAuthors,
  filterComments,
  groupByPage,
} from "@/lib/pdf-editor/comments";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { deleteAnnotation } from "../comment-actions";
import { useCommentStore } from "../comment-store";
import { CommentThreadEditor, useCommentEntries } from "../comment-thread";
import type { LeftPanelTabProps } from "../left-panel-tabs";
import { PanelEmpty } from "./panel-empty";

function useEntryLabels() {
  const { t, locale } = useTranslation();
  const labels = t.pdfEditor.comments;
  return {
    labels,
    kind: (entry: CommentEntry) => labels.kinds[entry.kind],
    author: (entry: CommentEntry) => entry.author || labels.unknownAuthor,
    when: (entry: CommentEntry) =>
      entry.date ? formatDateTime(entry.date, locale) : labels.notSaved,
  };
}

function StatusBadge({ entry }: { entry: CommentEntry }) {
  const { t } = useTranslation();
  if (entry.status === "none") return null;
  return (
    <span
      data-testid="pe-comment-status-badge"
      data-status={entry.status}
      className="shrink-0 rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-medium text-foreground"
    >
      {t.pdfEditor.comments.statuses[entry.status]}
    </span>
  );
}

/** Jump to an annotation: scroll its page into view and select it when it is an object. */
function useJump(onSelectPage: (index: number) => void) {
  return (entry: CommentEntry) => {
    const store = usePdfEditorStore.getState();
    if (entry.target.kind === "object") {
      if (store.tool !== "select") store.setTool("select");
      store.select([entry.target.objectId]);
    } else {
      store.select([]);
    }
    onSelectPage(entry.pageIndex);
  };
}

function Filters({ entries, filter }: { entries: readonly CommentEntry[]; filter: CommentFilter }) {
  const { labels } = useEntryLabels();
  const setFilter = useCommentStore((s) => s.setFilter);
  const kinds = COMMENT_KINDS.filter((kind) => entries.some((entry) => entry.kind === kind));
  const authors = commentAuthors(entries);
  const selectClass =
    "h-7 min-w-0 flex-1 rounded-md border border-border bg-background px-1.5 text-xs text-foreground";
  return (
    <div className="flex gap-1.5 border-b border-border px-3 pb-2">
      <select
        aria-label={labels.filterKind}
        data-testid="pe-comments-filter-kind"
        value={filter.kind}
        onChange={(event) => setFilter({ kind: event.target.value as CommentFilter["kind"] })}
        className={selectClass}
      >
        <option value="all">{labels.filterKind}</option>
        {kinds.map((kind) => (
          <option key={kind} value={kind}>
            {labels.kinds[kind]}
          </option>
        ))}
      </select>
      <select
        aria-label={labels.filterAuthor}
        data-testid="pe-comments-filter-author"
        value={filter.author}
        onChange={(event) => setFilter({ author: event.target.value })}
        className={selectClass}
      >
        <option value="all">{labels.filterAuthor}</option>
        {authors.map((author) => (
          <option key={author} value={author}>
            {author || labels.unknownAuthor}
          </option>
        ))}
      </select>
      <select
        aria-label={labels.filterStatus}
        data-testid="pe-comments-filter-status"
        value={filter.status}
        onChange={(event) => setFilter({ status: event.target.value as CommentFilter["status"] })}
        className={selectClass}
      >
        <option value="all">{labels.filterStatus}</option>
        {COMMENT_STATUSES.map((status) => (
          <option key={status} value={status}>
            {labels.statuses[status]}
          </option>
        ))}
      </select>
    </div>
  );
}

function ThreadView({
  entry,
  onSelectPage,
}: {
  entry: CommentEntry;
  onSelectPage: (index: number) => void;
}) {
  const { labels, kind, author, when } = useEntryLabels();
  const openThread = useCommentStore((s) => s.openThread);
  const jump = useJump(onSelectPage);
  return (
    <div
      data-testid="pe-comment-thread"
      data-key={entry.key}
      className="flex h-full min-h-0 flex-col"
    >
      <div className="flex items-center gap-1 border-b border-border px-2 pb-2">
        <button
          type="button"
          data-testid="pe-comment-thread-back"
          onClick={() => openThread(null)}
          className="flex h-7 items-center gap-1 rounded px-1.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <ArrowLeft size={14} className="rtl:rotate-180" aria-hidden="true" />
          {labels.back}
        </button>
        <span className="flex-1" />
        <button
          type="button"
          aria-label={labels.delete}
          title={labels.delete}
          data-testid="pe-comment-thread-delete"
          onClick={() => {
            openThread(null);
            deleteAnnotation(entry.target);
          }}
          className="flex h-7 w-7 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <Trash2 size={14} />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        <button
          type="button"
          data-testid="pe-comment-thread-jump"
          onClick={() => jump(entry)}
          className="mb-2 flex w-full flex-col items-start gap-0.5 rounded-md text-start hover:bg-muted/60"
        >
          <span className="text-xs font-medium text-foreground">
            {kind(entry)} · {format(labels.page, { page: entry.pageIndex + 1 })}
          </span>
          <span className="text-[11px] text-muted-foreground">
            {author(entry)} · {when(entry)}
          </span>
        </button>
        <CommentThreadEditor entry={entry} idPrefix="pe-comment-thread" />
      </div>
    </div>
  );
}

/**
 * The Comments tab: every annotation, new and already in the PDF, grouped by
 * page with its author, date, comment, reply count and status; filters by
 * type, author and status; and a thread view to reply, set the status, edit
 * the comment or delete the annotation.
 */
export function CommentsPanel({ onSelectPage }: LeftPanelTabProps) {
  const { labels, kind, author, when } = useEntryLabels();
  const entries = useCommentEntries();
  const filter = useCommentStore((s) => s.filter);
  const thread = useCommentStore((s) => s.thread);
  const openThread = useCommentStore((s) => s.openThread);
  const jump = useJump(onSelectPage);
  const shown = useMemo(() => filterComments(entries, filter), [entries, filter]);
  const groups = useMemo(() => groupByPage(shown), [shown]);
  const open = thread ? entries.find((entry) => entry.key === thread) : undefined;

  if (open) return <ThreadView entry={open} onSelectPage={onSelectPage} />;
  if (entries.length === 0) {
    return <PanelEmpty testId="pe-comments-empty">{labels.empty}</PanelEmpty>;
  }
  return (
    <div data-testid="pe-comments-panel" className="flex h-full min-h-0 flex-col">
      <Filters entries={entries} filter={filter} />
      {groups.length === 0 ? (
        <PanelEmpty testId="pe-comments-no-match">{labels.noMatches}</PanelEmpty>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto py-1">
          {groups.map((group) => (
            <section
              key={group.pageId}
              aria-label={format(labels.page, { page: group.pageIndex + 1 })}
            >
              <h3 className="px-3 pt-2 pb-1 text-[11px] font-medium text-muted-foreground">
                {format(labels.page, { page: group.pageIndex + 1 })}
              </h3>
              <ul>
                {group.entries.map((entry) => (
                  <li key={entry.key}>
                    <button
                      type="button"
                      data-testid="pe-comment-item"
                      data-key={entry.key}
                      data-kind={entry.kind}
                      onClick={() => {
                        jump(entry);
                        openThread(entry.key);
                      }}
                      className="flex w-full flex-col gap-0.5 px-3 py-1.5 text-start hover:bg-muted/60"
                    >
                      <span className="flex w-full items-center gap-1.5 text-xs">
                        <span className="min-w-0 flex-1 truncate font-medium text-foreground">
                          {kind(entry)}
                        </span>
                        <StatusBadge entry={entry} />
                      </span>
                      <span className="truncate text-[11px] text-muted-foreground">
                        {author(entry)} · {when(entry)}
                      </span>
                      <span
                        dir="auto"
                        data-testid="pe-comment-preview"
                        className={
                          entry.contents
                            ? "line-clamp-2 break-words text-xs text-foreground"
                            : "text-xs italic text-muted-foreground"
                        }
                      >
                        {entry.contents || labels.noContents}
                      </span>
                      {entry.replies.length > 0 && (
                        <span
                          data-testid="pe-comment-reply-count"
                          className="flex items-center gap-1 text-[11px] text-muted-foreground"
                        >
                          <MessageSquare size={11} aria-hidden="true" />
                          {format(labels.replyCount, { count: entry.replies.length })}
                        </span>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
