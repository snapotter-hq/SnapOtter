import { Pencil, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "@/contexts/i18n-context";
import { useAuth } from "@/hooks/use-auth";
import { formatDateTime } from "@/lib/format";
import {
  COMMENT_STATUSES,
  type CommentEntry,
  type CommentStatus,
  type CommentTarget,
  collectComments,
  targetKey,
} from "@/lib/pdf-editor/comments";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import {
  addReply,
  deleteReply,
  editReply,
  setCommentContents,
  setCommentStatus,
} from "./comment-actions";
import { useCommentStore } from "./comment-store";

/** Keep the comment author in step with the signed-in user; mounted once by the shell. */
export function useCommentAuthorSync(): void {
  const username = useAuth().username ?? "";
  useEffect(() => {
    useCommentStore.getState().setAuthor(username);
  }, [username]);
}

/** The name the server records as the author of new comments. */
export function useCommentAuthor(): string {
  return useCommentStore((s) => s.author);
}

/** Every annotation with its thread (lib/pdf-editor/comments.ts), kept current. */
export function useCommentEntries(): CommentEntry[] {
  const pages = usePdfEditorStore((s) => s.doc.pages);
  const objects = usePdfEditorStore((s) => s.doc.objects);
  const inspect = usePdfEditorStore((s) => s.inspect.pages);
  const user = useCommentAuthor();
  return useMemo(
    () => collectComments({ pages, objects }, inspect, user),
    [pages, objects, inspect, user],
  );
}

export function useCommentEntry(target: CommentTarget | null): CommentEntry | null {
  const entries = useCommentEntries();
  const key = target ? targetKey(target) : null;
  return useMemo(() => entries.find((entry) => entry.key === key) ?? null, [entries, key]);
}

const fieldClass =
  "w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/40";

export function StatusSelect({
  id,
  value,
  onChange,
}: {
  id: string;
  value: CommentStatus;
  onChange: (status: CommentStatus) => void;
}) {
  const { t } = useTranslation();
  const labels = t.pdfEditor.comments;
  return (
    <label className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
      {labels.status}
      <select
        id={id}
        data-testid={id}
        value={value}
        onChange={(event) => onChange(event.target.value as CommentStatus)}
        className="h-8 rounded-md border border-border bg-background px-2 text-xs text-foreground"
      >
        {COMMENT_STATUSES.map((status) => (
          <option key={status} value={status}>
            {labels.statuses[status]}
          </option>
        ))}
      </select>
    </label>
  );
}

function ReplyItem({
  entry,
  reply,
}: {
  entry: CommentEntry;
  reply: CommentEntry["replies"][number];
}) {
  const { t, locale } = useTranslation();
  const labels = t.pdfEditor.comments;
  const [editing, setEditing] = useState(false);
  return (
    <li data-testid="pe-comment-reply" className="flex flex-col gap-1 rounded-md bg-muted/60 p-2">
      <div className="flex items-center gap-1 text-[11px] text-muted-foreground">
        <span className="min-w-0 flex-1 truncate font-medium text-foreground">
          {reply.author || labels.unknownAuthor}
        </span>
        {reply.createdAt && <span>{formatDateTime(reply.createdAt, locale)}</span>}
        {reply.editable && (
          <>
            <button
              type="button"
              aria-label={labels.editReply}
              title={labels.editReply}
              data-testid="pe-comment-reply-edit"
              aria-pressed={editing}
              onClick={() => setEditing((on) => !on)}
              className="flex h-6 w-6 items-center justify-center rounded hover:bg-muted"
            >
              <Pencil size={12} />
            </button>
            <button
              type="button"
              aria-label={labels.deleteReply}
              title={labels.deleteReply}
              data-testid="pe-comment-reply-delete"
              onClick={() => deleteReply(entry.target, reply.id)}
              className="flex h-6 w-6 items-center justify-center rounded hover:bg-muted"
            >
              <Trash2 size={12} />
            </button>
          </>
        )}
      </div>
      {editing ? (
        <textarea
          aria-label={labels.editReply}
          data-testid="pe-comment-reply-text"
          // biome-ignore lint/a11y/noAutofocus: the edit button just asked to type here
          autoFocus
          value={reply.contents}
          rows={2}
          onChange={(event) => editReply(entry.target, reply.id, event.target.value)}
          onBlur={() => setEditing(false)}
          className={fieldClass}
        />
      ) : (
        <p dir="auto" className="whitespace-pre-wrap break-words text-xs text-foreground">
          {reply.contents}
        </p>
      )}
    </li>
  );
}

/**
 * One annotation's comment, status and replies, editable. Shared by the
 * comments panel's thread view, the comment popup and the "Comment" section
 * of every annotation's properties.
 */
export function CommentThreadEditor({
  entry,
  idPrefix,
  autoFocus = false,
  showReplies = true,
}: {
  entry: CommentEntry;
  idPrefix: string;
  autoFocus?: boolean;
  showReplies?: boolean;
}) {
  const { t } = useTranslation();
  const labels = t.pdfEditor.comments;
  const [draft, setDraft] = useState("");
  const user = useCommentAuthor();
  const rewritesAuthors =
    entry.target.kind === "existing" &&
    entry.pending &&
    entry.replies.some((reply) => !reply.editable && reply.author !== user);
  const submit = () => {
    addReply(entry.target, draft);
    setDraft("");
  };
  return (
    <div data-testid={`${idPrefix}-thread`} className="flex flex-col gap-2">
      <textarea
        aria-label={labels.title}
        data-testid={`${idPrefix}-contents`}
        placeholder={labels.placeholder}
        // biome-ignore lint/a11y/noAutofocus: opened to write this comment
        autoFocus={autoFocus}
        value={entry.contents}
        rows={3}
        onChange={(event) => setCommentContents(entry.target, event.target.value)}
        className={fieldClass}
      />
      <StatusSelect
        id={`${idPrefix}-status`}
        value={entry.status}
        onChange={(status) => setCommentStatus(entry.target, status)}
      />
      {showReplies && (
        <section aria-label={labels.replies} className="flex flex-col gap-1.5">
          {entry.replies.length > 0 && (
            <ul className="flex flex-col gap-1.5">
              {entry.replies.map((reply) => (
                <ReplyItem key={reply.id} entry={entry} reply={reply} />
              ))}
            </ul>
          )}
          <form
            className="flex items-start gap-1.5"
            onSubmit={(event) => {
              event.preventDefault();
              submit();
            }}
          >
            <textarea
              aria-label={labels.replyPlaceholder}
              data-testid={`${idPrefix}-reply-input`}
              placeholder={labels.replyPlaceholder}
              value={draft}
              rows={1}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  submit();
                }
              }}
              className={fieldClass}
            />
            <button
              type="submit"
              data-testid={`${idPrefix}-reply-add`}
              disabled={draft.trim() === ""}
              className="h-8 shrink-0 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-40"
            >
              {labels.addReply}
            </button>
          </form>
          {rewritesAuthors && (
            <p
              data-testid={`${idPrefix}-rewrite-note`}
              className="text-[11px] text-muted-foreground"
            >
              {labels.rewriteNote}
            </p>
          )}
        </section>
      )}
    </div>
  );
}
