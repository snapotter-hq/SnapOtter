import { Check, FolderOpen, ImageIcon, Loader2, Search, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useInRouterContext, useNavigate } from "react-router";
import { useTranslation } from "@/contexts/i18n-context";
import { useAuth } from "@/hooks/use-auth";
import { useFocusTrap } from "@/hooks/use-focus-trap";
import {
  apiListFiles,
  formatHeaders,
  getFileDownloadUrl,
  getFileThumbnailUrl,
  type UserFile,
} from "@/lib/api";
import { format } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useFilesPageStore } from "@/stores/files-page-store";

export function AuthImage({
  src,
  alt,
  className,
}: {
  src: string;
  alt: string;
  className?: string;
}) {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let revoked = false;
    let objectUrl: string | null = null;
    const controller = new AbortController();
    setFailed(false);
    fetch(src, { headers: formatHeaders(), signal: controller.signal })
      .then((res) => {
        if (!res.ok) throw new Error();
        return res.blob();
      })
      .then((blob) => {
        if (revoked) return;
        objectUrl = URL.createObjectURL(blob);
        setBlobUrl(objectUrl);
      })
      .catch(() => {
        if (!revoked) setFailed(true);
      });
    return () => {
      revoked = true;
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      setBlobUrl(null);
    };
  }, [src]);

  if (failed) {
    return (
      <div className={cn("flex items-center justify-center bg-muted/50", className)}>
        <ImageIcon className="h-8 w-8 text-muted-foreground" />
      </div>
    );
  }

  if (!blobUrl) {
    return (
      <div className={cn("flex items-center justify-center bg-muted/30", className)}>
        <div className="h-4 w-4 border-2 border-muted-foreground/30 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  return (
    <img
      src={blobUrl}
      alt={alt}
      className={className}
      loading="lazy"
      onError={() => setFailed(true)}
    />
  );
}

interface FileLibraryModalProps {
  open: boolean;
  onClose: () => void;
  /** `fileIds[i]` is the library id of `files[i]`, for callers that save back as a new version. */
  onImport: (files: File[], fileIds?: string[]) => boolean | undefined;
}

function RouterUploadFilesButton({ onClose, label }: { onClose: () => void; label: string }) {
  const navigate = useNavigate();
  return (
    <button
      type="button"
      onClick={() => {
        onClose();
        useFilesPageStore.getState().setActiveTab("upload");
        navigate("/files");
      }}
      className="px-3 py-1.5 text-sm rounded-lg bg-primary text-primary-foreground hover:bg-primary/90 transition-colors"
    >
      {label}
    </button>
  );
}

export function FileLibraryModal({ open, onClose, onImport }: FileLibraryModalProps) {
  const { t } = useTranslation();
  const { libraryEnabled } = useAuth();
  const inRouter = useInRouterContext();
  const dialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(dialogRef, open);
  const onImportRef = useRef(onImport);
  onImportRef.current = onImport;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const [files, setFiles] = useState<UserFile[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importFailed, setImportFailed] = useState<{ failed: number; total: number } | null>(null);
  const [checkedIds, setCheckedIds] = useState<Set<string>>(new Set());
  const [searchQuery, setSearchQuery] = useState("");
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Every file seen while the modal has been open, keyed by id, so ticked files
  // filtered out by a later search still import when the user clicks Import (#1948).
  const knownFilesRef = useRef<Map<string, UserFile>>(new Map());
  // Only the newest list request may write state, so a slow search answering
  // after a newer request (say, the unfiltered list of a reopen) is dropped.
  const latestRequestRef = useRef(0);
  // Closing or reopening invalidates an import still in flight so its downloads
  // cannot import into the page or write error state after the modal moved on.
  const latestImportRef = useRef(0);

  const fetchFiles = useCallback(async (search?: string) => {
    const request = ++latestRequestRef.current;
    const isLatest = () => request === latestRequestRef.current;
    setLoading(true);
    setLoadFailed(false);
    try {
      const result = await apiListFiles({ search: search || undefined, limit: 200 });
      if (isLatest()) {
        for (const f of result.files) {
          knownFilesRef.current.set(f.id, f);
        }
        setFiles(result.files);
      }
    } catch (err) {
      if (!isLatest()) return;
      latestImportRef.current++;
      setImporting(false);
      console.error("[file-library-modal] failed to load the file library", err);
      setFiles([]);
      // The ticked files are gone from the list, so Import has nothing to fetch.
      setCheckedIds(new Set());
      setImportFailed(null);
      setLoadFailed(true);
    } finally {
      if (isLatest()) setLoading(false);
    }
  }, []);

  useEffect(() => {
    latestImportRef.current++;
    setImporting(false);
    setImportFailed(null);
    if (open) {
      knownFilesRef.current = new Map();
      fetchFiles();
      setCheckedIds(new Set());
      setSearchQuery("");
    }
    // Closing (or unmounting) the modal drops a search still waiting on its
    // debounce, and invalidates any list or import request still in flight.
    return () => {
      latestRequestRef.current++;
      latestImportRef.current++;
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [open, fetchFiles]);

  function handleSearchChange(e: React.ChangeEvent<HTMLInputElement>) {
    const val = e.target.value;
    setSearchQuery(val);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => fetchFiles(val), 300);
  }

  function retryFetch() {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    fetchFiles(searchQuery);
  }

  function toggleCheck(id: string) {
    if (importing) return;
    setImportFailed(null);
    setCheckedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAll() {
    if (importing || files.length === 0) return;
    setImportFailed(null);
    setCheckedIds((prev) => {
      const next = new Set(prev);
      if (files.every((f) => prev.has(f.id))) {
        for (const f of files) next.delete(f.id);
      } else {
        for (const f of files) next.add(f.id);
      }
      return next;
    });
  }

  async function handleImport() {
    if (checkedIds.size === 0) return;
    if (debounceRef.current) clearTimeout(debounceRef.current);
    const importRun = ++latestImportRef.current;
    const isLatestImport = () => importRun === latestImportRef.current;
    const toDownload: UserFile[] = [];
    for (const id of checkedIds) {
      const file = knownFilesRef.current.get(id) ?? files.find((f) => f.id === id);
      if (file) toDownload.push(file);
    }
    if (toDownload.length === 0) return;
    setImporting(true);
    setImportFailed(null);
    try {
      const outcomes = await Promise.allSettled(
        toDownload.map(async (f) => {
          const res = await fetch(getFileDownloadUrl(f.id), { headers: formatHeaders() });
          if (!res.ok) {
            throw new Error(`HTTP ${res.status}`);
          }
          const blob = await res.blob();
          return new File([blob], f.originalName, { type: f.mimeType });
        }),
      );
      if (!isLatestImport()) return;
      const valid: File[] = [];
      const validIds: string[] = [];
      const failedIds = new Set<string>();
      for (let i = 0; i < outcomes.length; i++) {
        const outcome = outcomes[i];
        const source = toDownload[i];
        if (outcome.status === "fulfilled") {
          valid.push(outcome.value);
          validIds.push(source.id);
        } else {
          console.error(
            `[file-library-modal] failed to download file ${source.id}`,
            outcome.reason,
          );
          failedIds.add(source.id);
        }
      }
      const accepted = valid.length > 0 && onImportRef.current(valid, validIds) !== false;
      if (failedIds.size === 0) {
        if (accepted) {
          onCloseRef.current();
        }
      } else {
        if (accepted) {
          setCheckedIds(failedIds);
        }
        setImportFailed({ failed: failedIds.size, total: toDownload.length });
      }
    } finally {
      if (isLatestImport()) setImporting(false);
    }
  }

  if (!open || !libraryEnabled) return null;

  const allChecked = files.length > 0 && files.every((f) => checkedIds.has(f.id));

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
        aria-labelledby="file-library-title"
        className="relative z-10 w-full max-w-lg max-h-[80dvh] bg-background border border-border rounded-xl shadow-xl flex flex-col mx-4"
      >
        {/* Header */}
        <div className="flex items-center gap-3 px-4 py-3 border-b border-border shrink-0">
          <FolderOpen className="h-5 w-5 text-primary" />
          <h2 id="file-library-title" className="text-sm font-semibold text-foreground flex-1">
            {t.automate.importFromLibrary}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Search */}
        <div className="px-4 py-2 border-b border-border shrink-0">
          <div className="relative">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <input
              type="text"
              placeholder={t.files.searchPlaceholder}
              value={searchQuery}
              onChange={handleSearchChange}
              disabled={importing}
              className="w-full ps-8 pe-3 py-1.5 text-sm bg-muted rounded-lg border border-border focus:outline-none focus:ring-2 focus:ring-ring text-foreground placeholder:text-muted-foreground disabled:opacity-50"
            />
          </div>
        </div>

        {/* Select all toolbar */}
        <div className="flex items-center gap-2 px-4 py-1.5 border-b border-border shrink-0">
          <input
            type="checkbox"
            checked={allChecked}
            onChange={toggleAll}
            disabled={importing}
            className="h-4 w-4 accent-primary"
          />
          <span className="text-xs text-muted-foreground flex-1">
            {checkedIds.size > 0
              ? format(t.files.selectedCount, { count: checkedIds.size })
              : format(t.files.fileCount, { count: files.length })}
          </span>
        </div>

        {/* File grid */}
        <div className="flex-1 overflow-y-auto p-3 min-h-0">
          {loading && (
            <div className="flex items-center justify-center h-32">
              <div className="h-6 w-6 border-2 border-primary border-t-transparent rounded-full animate-spin" />
            </div>
          )}
          {!loading && loadFailed && (
            <div className="flex flex-col items-center justify-center gap-2 h-32">
              <p role="alert" className="text-sm text-muted-foreground">
                {t.files.loadFailed}
              </p>
              <button
                type="button"
                onClick={retryFetch}
                className="px-3 py-1.5 text-sm rounded-lg border border-border text-foreground hover:bg-muted"
              >
                {t.common.retry}
              </button>
            </div>
          )}
          {!loading && !loadFailed && files.length === 0 && (
            <div className="flex flex-col items-center justify-center gap-2 h-32 px-4 text-center">
              {searchQuery.trim().length > 0 ? (
                <>
                  <p className="text-sm text-muted-foreground">{t.files.noMatchingFiles}</p>
                  <button
                    type="button"
                    onClick={() => {
                      if (debounceRef.current) {
                        clearTimeout(debounceRef.current);
                        debounceRef.current = null;
                      }
                      setSearchQuery("");
                      fetchFiles("");
                    }}
                    className="px-3 py-1.5 text-sm rounded-lg border border-border text-foreground hover:bg-muted transition-colors"
                  >
                    {t.files.clearSearch}
                  </button>
                </>
              ) : (
                <>
                  <p className="text-sm text-muted-foreground">{t.files.noFilesFound}</p>
                  {inRouter ? (
                    <RouterUploadFilesButton onClose={onClose} label={t.files.uploadTab} />
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        useFilesPageStore.getState().setActiveTab("upload");
                      }}
                      className="px-3 py-1.5 text-sm rounded-lg bg-primary text-primary-foreground hover:bg-primary/90 transition-colors"
                    >
                      {t.files.uploadTab}
                    </button>
                  )}
                </>
              )}
            </div>
          )}
          {!loading && files.length > 0 && (
            <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
              {files.map((file) => {
                const checked = checkedIds.has(file.id);
                return (
                  <button
                    key={file.id}
                    type="button"
                    disabled={importing}
                    onClick={() => toggleCheck(file.id)}
                    className={cn(
                      "relative group rounded-lg border overflow-hidden aspect-square flex items-center justify-center bg-muted/30 transition-all disabled:opacity-50",
                      checked
                        ? "border-primary ring-2 ring-primary/30"
                        : "border-border hover:border-primary/50",
                    )}
                  >
                    <AuthImage
                      src={getFileThumbnailUrl(file.id)}
                      alt={file.originalName}
                      className="w-full h-full object-cover"
                    />
                    {checked && (
                      <div className="absolute top-1 right-1 w-5 h-5 rounded-full bg-primary text-primary-foreground flex items-center justify-center">
                        <Check className="h-3 w-3" />
                      </div>
                    )}
                    <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/60 to-transparent px-1.5 py-1">
                      <p className="text-[10px] text-white truncate">{file.originalName}</p>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 px-4 py-3 border-t border-border shrink-0">
          {importFailed && (
            <p role="alert" className="text-xs text-destructive flex-1">
              {format(t.commonUi.fileLibrary.importFailed, importFailed)}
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
            disabled={checkedIds.size === 0 || importing}
            className="px-4 py-2 text-sm rounded-lg bg-primary text-primary-foreground font-medium hover:bg-primary/90 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
          >
            {importing ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                {t.commonUi.fileLibrary.importing}
              </>
            ) : checkedIds.size > 0 ? (
              format(t.commonUi.fileLibrary.importCount, { count: checkedIds.size })
            ) : (
              t.commonUi.fileLibrary.import
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
