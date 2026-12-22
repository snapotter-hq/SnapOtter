import type { Bookmark } from "@snapotter/shared";
import {
  ArrowDown,
  ArrowUp,
  BookmarkPlus,
  IndentDecrease,
  IndentIncrease,
  Pencil,
  Trash2,
} from "lucide-react";
import {
  type KeyboardEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";
import { useTranslation } from "@/contexts/i18n-context";
import { format } from "@/lib/format";
import {
  canIndent,
  canOutdent,
  flattenOutline,
  getNode,
  indentBookmark,
  insertBookmark,
  moveBookmark,
  type OutlineEdit,
  type OutlinePath,
  outdentBookmark,
  outlineToBookmarks,
  pageIdSet,
  removeBookmark,
  renameBookmark,
  samePath,
  withoutPlaceholders,
} from "@/lib/pdf-editor/outline";
import { CSS_UNITS, viewOffsetToUY } from "@/lib/pdf-editor/viewport-math";
import { cn } from "@/lib/utils";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { useDocumentUi } from "../document-ui-store";
import type { LeftPanelTabProps } from "../left-panel-tabs";

/** The U-space y at the top of the view on the current page, or 0 when it cannot be told. */
function viewPositionOnPage(pageIndex: number): number {
  const viewport = document.querySelector<HTMLElement>('[data-testid="pe-viewport"]');
  const pageEl = viewport?.querySelector<HTMLElement>(`[data-page-index="${pageIndex}"]`);
  if (!viewport || !pageEl) return 0;
  const state = usePdfEditorStore.getState();
  const ref = state.doc.pages[pageIndex];
  // The displayed (cropped) box of the page in U-space, set by its PageView.
  const visible = ref ? state.pageBounds.get(ref.id) : undefined;
  if (!ref || !visible) return 0;
  const offset = viewport.getBoundingClientRect().top - pageEl.getBoundingClientRect().top;
  const rotation = ref.rotate + state.viewRotation;
  return Math.round(viewOffsetToUY(offset, state.zoom * CSS_UNITS, rotation, visible));
}

interface BarButtonProps {
  testId: string;
  label: string;
  onClick: () => void;
  disabled?: boolean;
  children: ReactNode;
}

function BarButton({ testId, label, onClick, disabled, children }: BarButtonProps) {
  return (
    <button
      type="button"
      data-testid={testId}
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className="flex h-8 w-8 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent"
    >
      {children}
    </button>
  );
}

/**
 * Bookmarks of the document. Viewing works on the PDF's own outline; the first
 * edit copies it into the document's bookmark tree (naming pages by id), and
 * every change after that is one undoable step.
 */
export function OutlinePanel({ onSelectPage }: LeftPanelTabProps) {
  const { t } = useTranslation();
  const labels = t.pdfEditor.documentTools.outline;
  const stored = usePdfEditorStore((s) => s.doc.document.bookmarks);
  const outline = usePdfEditorStore((s) => s.inspect.document?.outline);
  const pages = usePdfEditorStore((s) => s.doc.pages);
  const updateDocumentOps = usePdfEditorStore((s) => s.updateDocumentOps);
  const selection = useDocumentUi((s) => s.outlineSelection);
  const select = useDocumentUi((s) => s.selectBookmark);
  const [renaming, setRenamingState] = useState<OutlinePath | null>(null);
  // Enter commits and unmounts the input, which can blur it once more: the ref makes that a no-op.
  const renamingRef = useRef<OutlinePath | null>(null);
  const setRenaming = useCallback((path: OutlinePath | null) => {
    renamingRef.current = path;
    setRenamingState(path);
  }, []);
  const [draft, setDraft] = useState("");
  const [confirmDelete, setConfirmDelete] = useState<OutlinePath | null>(null);
  const treeRef = useRef<HTMLDivElement>(null);

  const tree: Bookmark[] = useMemo(
    () => stored ?? outlineToBookmarks(outline ?? [], pages),
    [stored, outline, pages],
  );
  const ids = useMemo(() => pageIdSet(pages), [pages]);
  const rows = useMemo(() => flattenOutline(tree), [tree]);
  const selected = selection && getNode(tree, selection) ? selection : null;

  // An undo can remove the row being renamed or the one a delete prompt is about.
  useEffect(() => {
    if (renaming && !getNode(tree, renaming)) setRenaming(null);
    if (confirmDelete && !getNode(tree, confirmDelete)) setConfirmDelete(null);
  }, [tree, renaming, confirmDelete, setRenaming]);

  const commit = (next: Bookmark[]) => {
    updateDocumentOps({ bookmarks: withoutPlaceholders(next) });
  };
  /** An edit that moves its node: commit and keep the selection on the node. */
  const apply = (edit: OutlineEdit | null) => {
    if (!edit) return;
    commit(edit.tree);
    select(edit.path);
  };

  const jump = (node: Bookmark) => {
    const index = pages.findIndex((p) => p.id === node.pageId);
    if (index >= 0) onSelectPage(index, node.y);
  };

  const add = () => {
    const state = usePdfEditorStore.getState();
    const page = state.doc.pages[state.currentPage];
    if (!page) return;
    const node: Bookmark = {
      title: format(labels.defaultTitle, { page: state.currentPage + 1 }),
      pageId: page.id,
      y: viewPositionOnPage(state.currentPage),
      children: [],
    };
    const edit = insertBookmark(tree, selected, node);
    if (!edit) {
      toast.error(labels.tooMany);
      return;
    }
    apply(edit);
    setDraft(node.title);
    setRenaming(edit.path);
  };

  const startRename = (path: OutlinePath) => {
    const node = getNode(tree, path);
    if (!node) return;
    setDraft(node.title);
    setRenaming(path);
  };

  const finishRename = (accept: boolean) => {
    const path = renamingRef.current;
    setRenaming(null);
    if (!path || !accept) return;
    const title = draft.trim().slice(0, 500);
    const node = getNode(tree, path);
    if (title && node && title !== node.title) commit(renameBookmark(tree, path, title));
  };

  const remove = (path: OutlinePath, children: "promote" | "delete") => {
    setConfirmDelete(null);
    commit(removeBookmark(tree, path, children));
    select(null);
  };

  const askDelete = (path: OutlinePath) => {
    const node = getNode(tree, path);
    if (!node) return;
    if (node.children.length > 0) setConfirmDelete(path);
    else remove(path, "delete");
  };

  const onRowKey = (event: KeyboardEvent, row: { path: OutlinePath }) => {
    if (event.altKey && !event.ctrlKey && !event.metaKey) {
      const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
      const deeper = rtl ? "ArrowLeft" : "ArrowRight";
      const shallower = rtl ? "ArrowRight" : "ArrowLeft";
      if (event.key === "ArrowUp") apply(moveBookmark(tree, row.path, -1));
      else if (event.key === "ArrowDown") apply(moveBookmark(tree, row.path, 1));
      else if (event.key === deeper) apply(indentBookmark(tree, row.path));
      else if (event.key === shallower) apply(outdentBookmark(tree, row.path));
      else return;
      event.preventDefault();
      return;
    }
    if (event.key === "F2") {
      event.preventDefault();
      startRename(row.path);
    } else if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      askDelete(row.path);
    } else if (event.key === "Enter") {
      event.preventDefault();
      select(row.path);
      const node = getNode(tree, row.path);
      if (node) jump(node);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const items = [...(treeRef.current?.querySelectorAll<HTMLElement>("[data-row]") ?? [])];
      const at = items.indexOf(event.currentTarget as HTMLElement);
      items[at + (event.key === "ArrowDown" ? 1 : -1)]?.focus();
    }
  };

  const toolbar = (
    <div className="flex shrink-0 items-center gap-0.5 border-b border-border px-2 pb-2">
      <BarButton testId="pe-outline-add" label={labels.add} onClick={add}>
        <BookmarkPlus size={16} />
      </BarButton>
      <BarButton
        testId="pe-outline-rename"
        label={labels.rename}
        disabled={!selected}
        onClick={() => selected && startRename(selected)}
      >
        <Pencil size={15} />
      </BarButton>
      <BarButton
        testId="pe-outline-up"
        label={labels.moveUp}
        disabled={!selected}
        onClick={() => selected && apply(moveBookmark(tree, selected, -1))}
      >
        <ArrowUp size={15} />
      </BarButton>
      <BarButton
        testId="pe-outline-down"
        label={labels.moveDown}
        disabled={!selected}
        onClick={() => selected && apply(moveBookmark(tree, selected, 1))}
      >
        <ArrowDown size={15} />
      </BarButton>
      <BarButton
        testId="pe-outline-indent"
        label={labels.indent}
        disabled={!selected || !canIndent(tree, selected)}
        onClick={() => selected && apply(indentBookmark(tree, selected))}
      >
        <IndentIncrease size={15} className="rtl:-scale-x-100" />
      </BarButton>
      <BarButton
        testId="pe-outline-outdent"
        label={labels.outdent}
        disabled={!selected || !canOutdent(selected)}
        onClick={() => selected && apply(outdentBookmark(tree, selected))}
      >
        <IndentDecrease size={15} className="rtl:-scale-x-100" />
      </BarButton>
      <BarButton
        testId="pe-outline-delete"
        label={labels.delete}
        disabled={!selected}
        onClick={() => selected && askDelete(selected)}
      >
        <Trash2 size={15} />
      </BarButton>
    </div>
  );

  if (rows.length === 0) {
    return (
      <div data-testid="pe-panel-outline" className="flex h-full flex-col pt-1">
        {toolbar}
        <p className="px-4 py-6 text-center text-sm text-muted-foreground">
          {t.pdfEditor.panels.outlineEmpty}
        </p>
      </div>
    );
  }

  return (
    <div data-testid="pe-panel-outline" className="flex h-full flex-col pt-1">
      {toolbar}
      {confirmDelete && (
        <div
          role="alertdialog"
          aria-label={labels.deleteTitle}
          data-testid="pe-outline-delete-confirm"
          className="mx-2 mt-2 flex flex-col gap-1.5 rounded-md border border-border bg-muted/50 p-2 text-sm"
        >
          <p className="text-foreground">
            {format(labels.deleteQuestion, {
              title: getNode(tree, confirmDelete)?.title ?? "",
            })}
          </p>
          <button
            type="button"
            data-testid="pe-outline-delete-promote"
            onClick={() => remove(confirmDelete, "promote")}
            className="rounded-md border border-border px-2 py-1 text-start hover:bg-muted"
          >
            {labels.deleteKeepChildren}
          </button>
          <button
            type="button"
            data-testid="pe-outline-delete-all"
            onClick={() => remove(confirmDelete, "delete")}
            className="rounded-md border border-border px-2 py-1 text-start text-destructive hover:bg-destructive/10"
          >
            {labels.deleteWithChildren}
          </button>
          <button
            type="button"
            onClick={() => setConfirmDelete(null)}
            className="rounded-md px-2 py-1 text-start text-muted-foreground hover:bg-muted"
          >
            {t.common.cancel}
          </button>
        </div>
      )}
      <div
        ref={treeRef}
        role="tree"
        aria-label={labels.treeLabel}
        className="min-h-0 flex-1 overflow-y-auto p-2"
      >
        {rows.map((row) => {
          const isSelected = samePath(selected, row.path);
          const removed = !ids.has(row.node.pageId);
          const pageNumber = pages.findIndex((p) => p.id === row.node.pageId) + 1;
          const editing = samePath(renaming, row.path);
          return (
            <div
              key={row.path.join("-")}
              role="treeitem"
              aria-level={row.depth}
              aria-selected={isSelected}
              tabIndex={-1}
            >
              {editing ? (
                <input
                  // biome-ignore lint/a11y/noAutofocus: opens in place of the row the user just chose to rename
                  autoFocus
                  data-testid="pe-outline-rename-input"
                  aria-label={labels.titleLabel}
                  value={draft}
                  maxLength={500}
                  onChange={(event) => setDraft(event.target.value)}
                  onBlur={() => finishRename(true)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      finishRename(true);
                    } else if (event.key === "Escape") {
                      event.preventDefault();
                      event.stopPropagation();
                      finishRename(false);
                    }
                  }}
                  onFocus={(event) => event.currentTarget.select()}
                  className="w-full rounded border border-primary bg-background px-2 py-1 text-sm text-foreground focus:outline-none"
                  style={{
                    marginInlineStart: `${(row.depth - 1) * 0.875}rem`,
                    width: `calc(100% - ${(row.depth - 1) * 0.875}rem)`,
                  }}
                />
              ) : (
                <button
                  type="button"
                  data-row=""
                  data-testid="pe-outline-item"
                  data-depth={row.depth}
                  data-removed={removed || undefined}
                  aria-current={isSelected ? "true" : undefined}
                  onClick={() => {
                    select(row.path);
                    if (!removed) jump(row.node);
                  }}
                  onDoubleClick={() => startRename(row.path)}
                  onKeyDown={(event) => onRowKey(event, row)}
                  className={cn(
                    "flex w-full items-baseline gap-2 truncate rounded px-2 py-1 text-start text-sm hover:bg-muted",
                    isSelected ? "bg-primary/10 text-foreground" : "text-foreground",
                    removed && "text-muted-foreground",
                  )}
                  style={{ paddingInlineStart: `${0.5 + (row.depth - 1) * 0.875}rem` }}
                  title={row.node.title}
                >
                  <span className="min-w-0 flex-1 truncate">{row.node.title}</span>
                  <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                    {removed
                      ? labels.pageRemoved
                      : pageNumber > 0
                        ? format(labels.pageShort, { page: pageNumber })
                        : ""}
                  </span>
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
