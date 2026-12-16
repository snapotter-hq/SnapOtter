import { ChevronRight, Cloud, FileIcon, Folder, Loader2, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "@/contexts/i18n-context";
import { useFocusTrap } from "@/hooks/use-focus-trap";
import {
  apiBrowseRemoteSource,
  formatHeaders,
  getRemoteSourceDownloadUrl,
  type RemoteEntry,
  type RemoteSource,
  type RemoteSourceId,
} from "@/lib/api";
import { format } from "@/lib/format";
import { cn } from "@/lib/utils";

interface RemoteSourceModalProps {
  open: boolean;
  sources: RemoteSource[];
  multiple: boolean;
  /** Whether a remote file name is something the current tool accepts. */
  acceptsName: (name: string) => boolean;
  onClose: () => void;
  onImport: (files: File[]) => void;
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

export function RemoteSourceModal({
  open,
  sources,
  multiple,
  acceptsName,
  onClose,
  onImport,
}: RemoteSourceModalProps) {
  const { t } = useTranslation();
  const r = t.commonUi.remoteSources;
  const dialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(dialogRef, open);

  const [sourceId, setSourceId] = useState<RemoteSourceId | null>(sources[0]?.id ?? null);
  const [path, setPath] = useState("");
  const [entries, setEntries] = useState<RemoteEntry[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [selected, setSelected] = useState<Map<string, RemoteEntry>>(new Map());
  const [importing, setImporting] = useState(false);
  const [importFailed, setImportFailed] = useState<{ failed: number; total: number } | null>(null);
  // Only the newest browse request may write state, so a slow folder answering
  // after the user already moved on is dropped.
  const latestRequestRef = useRef(0);
  const latestImportRef = useRef(0);

  const load = useCallback(async (id: RemoteSourceId, folder: string, cursor?: string) => {
    const request = ++latestRequestRef.current;
    setLoading(true);
    setLoadFailed(false);
    try {
      const listing = await apiBrowseRemoteSource(id, folder, cursor);
      if (request !== latestRequestRef.current) return;
      setEntries((prev) => (cursor ? [...prev, ...listing.entries] : listing.entries));
      setNextCursor(listing.nextCursor);
    } catch (err) {
      if (request !== latestRequestRef.current) return;
      console.error("[remote-source-modal] failed to browse the remote source", err);
      if (!cursor) setEntries([]);
      setNextCursor(null);
      setLoadFailed(true);
    } finally {
      if (request === latestRequestRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    const first = sources[0]?.id ?? null;
    setSourceId(first);
    setPath("");
    setSelected(new Map());
    setImportFailed(null);
    setImporting(false);
    if (first) void load(first, "");
    return () => {
      latestRequestRef.current++;
      latestImportRef.current++;
    };
  }, [open, sources, load]);

  function navigate(id: RemoteSourceId, folder: string) {
    if (importing) return;
    setSourceId(id);
    setPath(folder);
    setImportFailed(null);
    void load(id, folder);
  }

  function switchSource(id: RemoteSourceId) {
    setSelected(new Map());
    navigate(id, "");
  }

  function toggleFile(entry: RemoteEntry) {
    if (importing) return;
    setImportFailed(null);
    setSelected((prev) => {
      const key = `${sourceId}:${entry.path}`;
      if (!multiple) {
        return prev.has(key) ? new Map() : new Map([[key, entry]]);
      }
      const next = new Map(prev);
      if (next.has(key)) next.delete(key);
      else next.set(key, entry);
      return next;
    });
  }

  async function handleImport() {
    if (!sourceId || selected.size === 0) return;
    const run = ++latestImportRef.current;
    const picks = [...selected.entries()].map(([key, entry]) => ({
      source: key.slice(0, key.indexOf(":")) as RemoteSourceId,
      entry,
    }));
    setImporting(true);
    setImportFailed(null);
    try {
      const outcomes = await Promise.allSettled(
        picks.map(async ({ source, entry }) => {
          const res = await fetch(getRemoteSourceDownloadUrl(source, entry.path), {
            headers: formatHeaders(),
          });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const blob = await res.blob();
          return new File([blob], entry.name, { type: blob.type || entry.contentType || "" });
        }),
      );
      if (run !== latestImportRef.current) return;
      const files: File[] = [];
      const failed = new Map<string, RemoteEntry>();
      outcomes.forEach((outcome, i) => {
        if (outcome.status === "fulfilled") {
          files.push(outcome.value);
        } else {
          console.error("[remote-source-modal] failed to import a remote file", outcome.reason);
          failed.set(`${picks[i].source}:${picks[i].entry.path}`, picks[i].entry);
        }
      });
      if (files.length > 0) onImport(files);
      if (failed.size === 0) {
        onClose();
      } else {
        setSelected(failed);
        setImportFailed({ failed: failed.size, total: picks.length });
      }
    } finally {
      if (run === latestImportRef.current) setImporting(false);
    }
  }

  if (!open || sources.length === 0) return null;

  const crumbs = path ? path.split("/") : [];
  const visible = entries.filter((e) => e.type === "directory" || acceptsName(e.name));
  const activeSource = sources.find((s) => s.id === sourceId);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-black/50 backdrop-blur-sm cursor-default"
        onClick={onClose}
      />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="remote-source-title"
        className="relative z-10 w-full max-w-lg max-h-[80dvh] bg-background border border-border rounded-xl shadow-xl flex flex-col mx-4"
      >
        <div className="flex items-center gap-3 px-4 py-3 border-b border-border shrink-0">
          <Cloud className="h-5 w-5 text-primary" />
          <h2 id="remote-source-title" className="text-sm font-semibold text-foreground flex-1">
            {r.title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={r.close}
            className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {sources.length > 1 && (
          <div className="flex items-center gap-2 px-4 py-2 border-b border-border shrink-0">
            <label htmlFor="remote-source-select" className="text-xs text-muted-foreground">
              {r.source}
            </label>
            <select
              id="remote-source-select"
              value={sourceId ?? ""}
              disabled={importing}
              onChange={(e) => switchSource(e.target.value as RemoteSourceId)}
              className="flex-1 px-2 py-1 text-sm bg-muted rounded-lg border border-border text-foreground"
            >
              {sources.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
        )}

        <nav
          aria-label={r.breadcrumb}
          className="flex flex-wrap items-center gap-1 px-4 py-2 border-b border-border text-xs shrink-0"
        >
          <button
            type="button"
            disabled={importing}
            onClick={() => sourceId && navigate(sourceId, "")}
            className="px-1.5 py-0.5 rounded hover:bg-muted text-foreground"
          >
            {activeSource?.name ?? r.root}
          </button>
          {crumbs.map((crumb, i) => (
            <span key={crumbs.slice(0, i + 1).join("/")} className="flex items-center gap-1">
              <ChevronRight className="h-3 w-3 text-muted-foreground rtl:rotate-180" />
              <button
                type="button"
                disabled={importing}
                onClick={() => sourceId && navigate(sourceId, crumbs.slice(0, i + 1).join("/"))}
                className="px-1.5 py-0.5 rounded hover:bg-muted text-foreground"
              >
                {crumb}
              </button>
            </span>
          ))}
        </nav>

        <div className="flex-1 overflow-y-auto min-h-0">
          {loading && entries.length === 0 && (
            <div className="flex items-center justify-center h-32" role="status">
              <Loader2 className="h-5 w-5 animate-spin text-primary" />
              <span className="sr-only">{r.loading}</span>
            </div>
          )}
          {!loading && loadFailed && entries.length === 0 && (
            <div className="flex flex-col items-center justify-center gap-2 h-32">
              <p role="alert" className="text-sm text-muted-foreground">
                {r.loadFailed}
              </p>
              <button
                type="button"
                onClick={() => sourceId && navigate(sourceId, path)}
                className="px-3 py-1.5 text-sm rounded-lg border border-border text-foreground hover:bg-muted"
              >
                {t.common.retry}
              </button>
            </div>
          )}
          {!loading && !loadFailed && visible.length === 0 && (
            <p className="flex items-center justify-center h-32 px-4 text-center text-sm text-muted-foreground">
              {r.empty}
            </p>
          )}
          {visible.length > 0 && (
            <ul className="divide-y divide-border">
              {visible.map((entry) => {
                const key = `${sourceId}:${entry.path}`;
                const checked = selected.has(key);
                return (
                  <li key={key}>
                    {entry.type === "directory" ? (
                      <button
                        type="button"
                        disabled={importing}
                        onClick={() => sourceId && navigate(sourceId, entry.path)}
                        aria-label={format(r.openFolder, { name: entry.name })}
                        className="w-full flex items-center gap-3 px-4 py-2 text-start text-sm hover:bg-muted disabled:opacity-50"
                      >
                        <Folder className="h-4 w-4 text-primary shrink-0" />
                        <span className="flex-1 truncate text-foreground">{entry.name}</span>
                        <ChevronRight className="h-4 w-4 text-muted-foreground rtl:rotate-180" />
                      </button>
                    ) : (
                      <label
                        className={cn(
                          "w-full flex items-center gap-3 px-4 py-2 text-sm cursor-pointer hover:bg-muted",
                          checked && "bg-primary/10",
                        )}
                      >
                        <input
                          type={multiple ? "checkbox" : "radio"}
                          name="remote-source-file"
                          checked={checked}
                          disabled={importing}
                          onChange={() => toggleFile(entry)}
                          className="h-4 w-4 accent-primary"
                        />
                        <FileIcon className="h-4 w-4 text-muted-foreground shrink-0" />
                        <span className="flex-1 truncate text-foreground">{entry.name}</span>
                        <span className="text-xs text-muted-foreground tabular-nums">
                          {formatSize(entry.size)}
                        </span>
                      </label>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {nextCursor && (
            <div className="flex justify-center p-2">
              <button
                type="button"
                disabled={loading || importing}
                onClick={() => sourceId && load(sourceId, path, nextCursor)}
                className="px-3 py-1.5 text-sm rounded-lg border border-border text-foreground hover:bg-muted disabled:opacity-50"
              >
                {r.loadMore}
              </button>
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 px-4 py-3 border-t border-border shrink-0">
          {importFailed && (
            <p role="alert" className="text-xs text-destructive flex-1">
              {format(r.importFailed, importFailed)}
            </p>
          )}
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-sm rounded-lg border border-border text-foreground hover:bg-muted"
          >
            {t.common.cancel}
          </button>
          <button
            type="button"
            onClick={handleImport}
            disabled={selected.size === 0 || importing}
            className="px-4 py-2 text-sm rounded-lg bg-primary text-primary-foreground font-medium hover:bg-primary/90 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
          >
            {importing ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                {r.importing}
              </>
            ) : selected.size > 0 ? (
              format(r.importCount, { count: selected.size })
            ) : (
              r.import
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
