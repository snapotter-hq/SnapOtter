import { ArrowLeft, MessageSquare, Trash2 } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "@/contexts/i18n-context";
import { format, formatDateTime } from "@/lib/format";
import {
  COMMENT_KINDS,
  COMMENT_STATUSES,
  type CommentEntry,
  type CommentFilter,
  type CommentPageGroup,
  commentAuthors,
  filterComments,
  groupByPage,
} from "@/lib/pdf-editor/comments";
import { displayIdOf } from "@/lib/pdf-editor/existing-annots";
import { selectExistingDisplays, usePdfEditorStore } from "@/stores/pdf-editor-store";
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

/** The scrolling viewport, which carries the selection's keyboard focus. */
function focusViewport() {
  document.querySelector<HTMLElement>(".pdf-editor-viewport")?.focus({ preventScroll: true });
}

/**
 * Jump to an annotation: scroll its page into view and select it (an
 * annotation already in the PDF through its display). With `focus`, keyboard focus moves to the page, so the selection
 * shows its focus ring and the arrow keys act on it.
 */
function useJump(onSelectPage: (index: number) => void) {
  return (entry: CommentEntry, focus: boolean) => {
    const store = usePdfEditorStore.getState();
    const id =
      entry.target.kind === "object"
        ? entry.target.objectId
        : displayIdOf(selectExistingDisplays(store), entry.target.pageId, entry.target.xref);
    if (id) {
      if (store.tool !== "select") store.setTool("select");
      store.select([id]);
    } else {
      store.select([]);
    }
    onSelectPage(entry.pageIndex);
    if (focus) focusViewport();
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
        aria-label={labels.filterKindLabel}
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
        aria-label={labels.filterAuthorLabel}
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
        aria-label={labels.filterStatusLabel}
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
  onBack,
}: {
  entry: CommentEntry;
  onSelectPage: (index: number) => void;
  onBack: () => void;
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
          // biome-ignore lint/a11y/noAutofocus: the thread just opened from the list
          autoFocus
          onClick={onBack}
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
          onClick={() => jump(entry, true)}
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

const ROW_HEIGHT = { header: 28, item: 88 } as const;
/** Past this many comments the list renders only the rows in view. */
export const WINDOW_THRESHOLD = 200;
const OVERSCAN_PX = 400;

type Row =
  | { kind: "header"; key: string; pageIndex: number }
  | { kind: "item"; key: string; entry: CommentEntry };

function rowsOf(groups: CommentPageGroup[]): Row[] {
  return groups.flatMap((group) => [
    { kind: "header" as const, key: `h:${group.pageId}`, pageIndex: group.pageIndex },
    ...group.entries.map((entry) => ({ kind: "item" as const, key: entry.key, entry })),
  ]);
}

function EntryButton({
  entry,
  fixed,
  onOpen,
}: {
  entry: CommentEntry;
  fixed: boolean;
  onOpen: (entry: CommentEntry) => void;
}) {
  const { labels, kind, author, when } = useEntryLabels();
  return (
    <button
      type="button"
      data-testid="pe-comment-item"
      data-key={entry.key}
      data-kind={entry.kind}
      onClick={() => onOpen(entry)}
      className="flex w-full flex-col gap-0.5 overflow-hidden px-3 py-1.5 text-start hover:bg-muted/60 focus-visible:bg-muted/60"
      style={fixed ? { height: ROW_HEIGHT.item } : undefined}
    >
      <span className="flex w-full items-center gap-1.5 text-xs">
        <span className="min-w-0 flex-1 truncate font-medium text-foreground">{kind(entry)}</span>
        {entry.pending && (
          <span
            data-testid="pe-comment-unsaved"
            className="shrink-0 rounded-full border border-border px-1.5 py-0.5 text-[10px] text-muted-foreground"
          >
            {labels.unsaved}
          </span>
        )}
        <StatusBadge entry={entry} />
      </span>
      <span className="truncate text-[11px] text-muted-foreground">
        {author(entry)}
        {entry.date ? ` · ${when(entry)}` : ""}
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
  );
}

function PageHeader({ pageIndex, fixed }: { pageIndex: number; fixed: boolean }) {
  const { labels } = useEntryLabels();
  return (
    <h3
      className="px-3 pt-2 pb-1 text-[11px] font-medium text-muted-foreground"
      style={fixed ? { height: ROW_HEIGHT.header } : undefined}
    >
      {format(labels.page, { page: pageIndex + 1 })}
    </h3>
  );
}

/**
 * The grouped list. Short lists render whole; long ones render only the rows
 * in and near view, at fixed row heights, so thousands of annotations scroll
 * smoothly. `focusKey` is the entry to scroll to and focus on mount (coming
 * back from its thread).
 */
function CommentList({
  groups,
  count,
  focusKey,
  onOpen,
}: {
  groups: CommentPageGroup[];
  count: number;
  focusKey: string | null;
  onOpen: (entry: CommentEntry) => void;
}) {
  const { labels } = useEntryLabels();
  const ref = useRef<HTMLDivElement>(null);
  const rows = useMemo(() => rowsOf(groups), [groups]);
  const windowed = count > WINDOW_THRESHOLD;
  const offsets = useMemo(() => {
    const out = new Array<number>(rows.length + 1);
    out[0] = 0;
    rows.forEach((row, i) => {
      out[i + 1] = out[i] + ROW_HEIGHT[row.kind];
    });
    return out;
  }, [rows]);
  const [view, setView] = useState({ top: 0, height: 0 });

  // Only on mount: later scrolling is the user's.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once, when the list appears
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (focusKey) {
      const index = rows.findIndex((row) => row.key === focusKey);
      if (windowed && index >= 0) el.scrollTop = Math.max(0, offsets[index] - el.clientHeight / 2);
    }
    setView({ top: el.scrollTop, height: el.clientHeight });
  }, []);

  useEffect(() => {
    if (!focusKey) return;
    ref.current
      ?.querySelector<HTMLElement>(`[data-key="${CSS.escape(focusKey)}"]`)
      ?.focus({ preventScroll: !windowed });
  }, [focusKey, windowed]);

  if (!windowed) {
    return (
      <div ref={ref} data-testid="pe-comments-list" className="min-h-0 flex-1 overflow-y-auto py-1">
        {groups.map((group) => (
          <section
            key={group.pageId}
            aria-label={format(labels.page, { page: group.pageIndex + 1 })}
          >
            <PageHeader pageIndex={group.pageIndex} fixed={false} />
            <ul>
              {group.entries.map((entry) => (
                <li key={entry.key}>
                  <EntryButton entry={entry} fixed={false} onOpen={onOpen} />
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    );
  }

  // Rows overlapping the view plus a margin, found by binary search on the offsets.
  const height = view.height || 800;
  const from = Math.max(0, view.top - OVERSCAN_PX);
  const to = view.top + height + OVERSCAN_PX;
  let lo = 0;
  let hi = rows.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (offsets[mid + 1] <= from) lo = mid + 1;
    else hi = mid;
  }
  const visible: number[] = [];
  for (let i = lo; i < rows.length && offsets[i] < to; i++) visible.push(i);

  return (
    <div
      ref={ref}
      data-testid="pe-comments-list"
      data-windowed="true"
      className="min-h-0 flex-1 overflow-y-auto"
      onScroll={(event) =>
        setView({ top: event.currentTarget.scrollTop, height: event.currentTarget.clientHeight })
      }
    >
      <ul className="relative" style={{ height: offsets[rows.length] }}>
        {visible.map((i) => {
          const row = rows[i];
          return (
            <li
              key={row.key}
              className="absolute inset-x-0"
              style={{ top: offsets[i], height: ROW_HEIGHT[row.kind] }}
            >
              {row.kind === "header" ? (
                <PageHeader pageIndex={row.pageIndex} fixed />
              ) : (
                <EntryButton entry={row.entry} fixed onOpen={onOpen} />
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Announces comments appearing and disappearing to screen readers. */
function CommentAnnouncer({ count }: { count: number }) {
  const { labels } = useEntryLabels();
  const previous = useRef(count);
  const [message, setMessage] = useState("");
  useEffect(() => {
    if (count > previous.current) setMessage(labels.announceAdded);
    else if (count < previous.current) setMessage(labels.announceRemoved);
    previous.current = count;
  }, [count, labels]);
  return (
    <output aria-live="polite" data-testid="pe-comments-announcer" className="sr-only">
      {message}
    </output>
  );
}

/**
 * The Comments tab: every annotation, new and already in the PDF, grouped by
 * page with its author, date, comment, reply count and status; filters by
 * type, author and status; and a thread view to reply, set the status, edit
 * the comment or delete the annotation.
 */
export function CommentsPanel({ onSelectPage }: LeftPanelTabProps) {
  const { labels } = useEntryLabels();
  const entries = useCommentEntries();
  const filter = useCommentStore((s) => s.filter);
  const thread = useCommentStore((s) => s.thread);
  const openThread = useCommentStore((s) => s.openThread);
  const jump = useJump(onSelectPage);
  const shown = useMemo(() => filterComments(entries, filter), [entries, filter]);
  const groups = useMemo(() => groupByPage(shown), [shown]);
  const open = thread ? entries.find((entry) => entry.key === thread) : undefined;
  const [returnKey, setReturnKey] = useState<string | null>(null);

  const body = (() => {
    if (open) {
      return (
        <ThreadView
          entry={open}
          onSelectPage={onSelectPage}
          onBack={() => {
            setReturnKey(open.key);
            openThread(null);
          }}
        />
      );
    }
    if (entries.length === 0) {
      return <PanelEmpty testId="pe-comments-empty">{labels.empty}</PanelEmpty>;
    }
    return (
      <div data-testid="pe-comments-panel" className="flex h-full min-h-0 flex-col">
        <Filters entries={entries} filter={filter} />
        {groups.length === 0 ? (
          <PanelEmpty testId="pe-comments-no-match">{labels.noMatches}</PanelEmpty>
        ) : (
          <CommentList
            groups={groups}
            count={shown.length}
            focusKey={returnKey}
            onOpen={(entry) => {
              jump(entry, false);
              openThread(entry.key);
            }}
          />
        )}
      </div>
    );
  })();

  return (
    <>
      {body}
      <CommentAnnouncer count={entries.length} />
    </>
  );
}
