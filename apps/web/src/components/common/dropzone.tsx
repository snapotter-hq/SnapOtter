import { AlertCircle, Camera, FileImage, FileUp, Upload } from "lucide-react";
import { type DragEvent, useCallback, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "@/contexts/i18n-context";
import { useTouchDevice } from "@/hooks/use-mobile";
import { useUploadLimitMb } from "@/hooks/use-upload-limit";
import { useUrlImport } from "@/hooks/use-url-import";
import { signalDropResult } from "@/lib/drop-result";
import { format } from "@/lib/format";
import { openFileInput } from "@/lib/open-file-input";
import { BYTES_PER_MB, formatUploadLimitMb } from "@/lib/upload-limit";
import { cn } from "@/lib/utils";
import { UrlImportModal } from "./url-import-modal";

const IMAGE_EXTENSIONS = new Set([
  "jpg",
  "jpeg",
  "png",
  "gif",
  "webp",
  "svg",
  "bmp",
  "avif",
  "tiff",
  "tif",
  "ico",
  "heic",
  "heif",
  "hif",
  "jxl",
  "apng",
  "dng",
  "cr2",
  "cr3",
  "nef",
  "nrw",
  "arw",
  "orf",
  "rw2",
  "raf",
  "pef",
  "3fr",
  "iiq",
  "srw",
  "x3f",
  "rwl",
  "gpr",
  "fff",
  "mrw",
  "mef",
  "kdc",
  "dcr",
  "erf",
  "ptx",
  "tga",
  "psd",
  "exr",
  "hdr",
  "svgz",
  "jp2",
  "j2k",
  "j2c",
  "jpc",
  "jpf",
  "jpx",
  "qoi",
  "eps",
  "epsf",
  "dds",
  "cur",
  "dpx",
  "cin",
  "fits",
  "fit",
  "fts",
  "pbm",
  "pgm",
  "ppm",
  "pnm",
  "pam",
  "pfm",
]);

export function isImageFile(file: File): boolean {
  if (file.type.startsWith("image/")) return true;
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  return IMAGE_EXTENSIONS.has(ext);
}

interface DropzoneProps {
  onFiles?: (files: File[]) => void;
  onUrlImport?: (file: File) => boolean | undefined;
  accept?: string;
  multiple?: boolean;
  /** Files that have already been dropped (for showing count & list). */
  currentFiles?: File[];
  /** Use a smaller layout that fits constrained containers like the pipeline preview. */
  compact?: boolean;
  /** Override the default isImageFile check for drag/drop and paste. */
  fileFilter?: (file: File) => boolean;
  /** Override the format hint text (e.g. "SVG files only"). */
  acceptDescription?: string;
  /** The complete accepted-format list, revealed by expanding "and N more". */
  fullAcceptDescription?: string;
  /** The trailing "and N more" of `acceptDescription`, rendered as the disclosure button. */
  acceptDescriptionMore?: string;
  /** Identity for the expanded-format disclosure; a change collapses the list. */
  resetKey?: string;
  /** Offer a "Take photo" button on touch devices (image-accepting tools). */
  cameraCapture?: boolean;
  /** Attach a document-level paste listener while mounted. Defaults to true. */
  enablePaste?: boolean;
  /** Controlled open state for the bulk URL import modal. */
  bulkModalOpen?: boolean;
  /** Controlled open-state change handler for the bulk URL import modal. */
  onBulkModalOpenChange?: (open: boolean) => void;
  /** Override the instance's per-file upload cap (MB). 0 means unlimited. */
  maxFileSizeMb?: number;
}

// Browsers may not map certain formats (HEIC, JXL, RAW, etc.) to image/* in file pickers.
// Append explicit extensions so they are selectable.
export function expandAccept(accept?: string): string | undefined {
  if (!accept?.includes("image/*")) return accept;
  return `${accept},.avif,.heic,.heif,.hif,.jxl,.tiff,.tif,.ico,.dng,.cr2,.cr3,.nef,.nrw,.arw,.orf,.rw2,.raf,.pef,.3fr,.iiq,.srw,.x3f,.rwl,.gpr,.fff,.mrw,.mef,.kdc,.dcr,.erf,.ptx,.tga,.psd,.exr,.hdr,.svgz,.jp2,.j2k,.j2c,.jpc,.jpf,.jpx,.qoi,.eps,.epsf,.dds,.cur,.apng,.dpx,.cin,.fits,.fit,.fts,.ppm,.pgm,.pbm,.pnm,.pam,.pfm`;
}

export function Dropzone({
  onFiles,
  onUrlImport,
  accept,
  multiple = true,
  currentFiles = [],
  compact = false,
  fileFilter,
  acceptDescription,
  fullAcceptDescription,
  acceptDescriptionMore,
  resetKey,
  cameraCapture = false,
  enablePaste = true,
  bulkModalOpen,
  onBulkModalOpenChange,
  maxFileSizeMb,
}: DropzoneProps) {
  const { t } = useTranslation();
  // When no explicit filter is given, accept any file: the file picker still
  // restricts via `accept`, and the server validates per modality. Image tools
  // pass an explicit fileFilter, so they are unaffected.
  const checkFile = fileFilter ?? (() => true);
  const instanceLimitMb = useUploadLimitMb();
  const limitMb = maxFileSizeMb ?? instanceLimitMb;
  const limitBytes = limitMb > 0 ? limitMb * BYTES_PER_MB : 0;
  const resolvedAccept = expandAccept(accept);
  const isTouchDevice = useTouchDevice();
  const unsupportedMessage = acceptDescription || t.dropzone.unsupportedFileType;
  // With a formats hint on screen, name the rejected file's type instead of
  // repeating that hint as the error. Without a hint the message is unchanged.
  const rejectedMessage = useCallback(
    (rejected: File[]): string => {
      if (!acceptDescription) return unsupportedMessage;
      const name = rejected[0]?.name ?? "";
      const dot = name.lastIndexOf(".");
      const ext = dot > 0 && dot < name.length - 1 ? name.slice(dot + 1).toUpperCase() : null;
      return ext
        ? format(t.dropzone.unsupportedFileNamed, { ext })
        : t.dropzone.unsupportedFileType;
    },
    [
      acceptDescription,
      unsupportedMessage,
      t.dropzone.unsupportedFileNamed,
      t.dropzone.unsupportedFileType,
    ],
  );
  const partitionFiles = useCallback(
    (files: File[]): { valid: File[]; rejected: File[]; oversized: File[] } => {
      const valid: File[] = [];
      const rejected: File[] = [];
      const oversized: File[] = [];
      for (const file of files) {
        if (!checkFile(file)) rejected.push(file);
        else if (limitBytes > 0 && file.size > limitBytes) oversized.push(file);
        else valid.push(file);
      }
      return { valid, rejected, oversized };
    },
    [checkFile, limitBytes],
  );
  const rejectionMessage = useCallback(
    (oversized: File[], rejected: File[]): string | null => {
      if (oversized.length > 0) {
        return format(t.dropzone.fileTooLarge, {
          file: oversized[0]?.name ?? "",
          limit: formatUploadLimitMb(limitMb),
        });
      }
      return rejected.length > 0 ? rejectedMessage(rejected) : null;
    },
    [limitMb, rejectedMessage, t.dropzone.fileTooLarge],
  );
  const [isDragging, setIsDragging] = useState(false);
  const formatsHintId = useId();
  // Store which list was expanded, not a flag: a different tool's list no
  // longer matches the key, so it starts collapsed without an effect.
  const formatsKey = `${resetKey ?? ""}\u0000${acceptDescription ?? ""}\u0000${fullAcceptDescription ?? ""}`;
  const [expandedFormatsKey, setExpandedFormatsKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [urlInput, setUrlInput] = useState("");
  const [urlLoading, setUrlLoading] = useState(false);
  const urlLoadingRef = useRef(false);
  const [urlError, setUrlError] = useState<string | null>(null);
  const [uncontrolledBulkModal, setUncontrolledBulkModal] = useState(false);
  const bulkModalControlled = onBulkModalOpenChange !== undefined;
  const showBulkModal = bulkModalControlled ? Boolean(bulkModalOpen) : uncontrolledBulkModal;
  const onUrlImportRef = useRef(onUrlImport);
  onUrlImportRef.current = onUrlImport;

  useEffect(() => {
    if (error && !showBulkModal) {
      const timer = setTimeout(() => setError(null), 5000);
      return () => clearTimeout(timer);
    }
  }, [error, showBulkModal]);

  const { importSingleUrl } = useUrlImport();

  const handleUrlSubmit = useCallback(async () => {
    const url = urlInput.trim();
    if (!url || urlLoadingRef.current) return;
    urlLoadingRef.current = true;
    setUrlLoading(true);
    setUrlError(null);
    let file: File | null;
    try {
      file = await importSingleUrl(url);
    } catch (err) {
      setUrlError(err instanceof Error && err.message ? err.message : t.dropzone.urlFetchFailed);
      return;
    } finally {
      urlLoadingRef.current = false;
      setUrlLoading(false);
    }
    if (file) {
      if (!checkFile(file)) {
        setUrlError(rejectedMessage([file]));
      } else if (onUrlImportRef.current?.(file) !== false) {
        setUrlInput("");
      }
    }
  }, [urlInput, importSingleUrl, checkFile, rejectedMessage, t.dropzone.urlFetchFailed]);

  const handleDrag = useCallback((e: DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.type === "dragenter" || e.type === "dragover") setIsDragging(true);
    else if (e.type === "dragleave") setIsDragging(false);
  }, []);

  const handleDrop = useCallback(
    (e: DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      setIsDragging(false);
      setError(null);
      const dropped = Array.from(e.dataTransfer?.files ?? []);
      const { valid, rejected, oversized } = partitionFiles(dropped);
      const message = rejectionMessage(oversized, rejected);
      if (message) setError(message);
      if (valid.length > 0 && onFiles) {
        onFiles(valid);
        signalDropResult(e, "accepted");
      } else if (dropped.length > 0) {
        signalDropResult(e, "rejected");
      }
    },
    [onFiles, partitionFiles, rejectionMessage],
  );

  const handleClick = useCallback(() => {
    setError(null);
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = multiple;
    if (resolvedAccept) input.accept = resolvedAccept;
    input.onchange = (e) => {
      const { valid, rejected, oversized } = partitionFiles(
        Array.from((e.target as HTMLInputElement).files || []),
      );
      const message = rejectionMessage(oversized, rejected);
      if (message) setError(message);
      if (valid.length > 0) onFiles?.(valid);
    };
    openFileInput(input);
  }, [multiple, resolvedAccept, partitionFiles, onFiles, rejectionMessage]);

  const handleCameraClick = useCallback(() => {
    setError(null);
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/*";
    // Attribute, not property: jsdom and some engines do not reflect .capture.
    input.setAttribute("capture", "environment");
    input.onchange = (e) => {
      const { valid, rejected, oversized } = partitionFiles(
        Array.from((e.target as HTMLInputElement).files || []),
      );
      const message = rejectionMessage(oversized, rejected);
      if (message) setError(message);
      if (valid.length > 0) onFiles?.(valid);
    };
    openFileInput(input);
  }, [partitionFiles, onFiles, rejectionMessage]);

  useEffect(() => {
    if (!enablePaste) return;
    const handlePaste = (e: ClipboardEvent) => {
      const clip = e.clipboardData;
      if (!clip) return;

      const gathered: File[] = [];
      if (clip.files.length > 0) {
        gathered.push(...Array.from(clip.files));
      } else if (clip.items) {
        for (const item of clip.items) {
          if (item.kind === "file") {
            const file = item.getAsFile();
            if (file) gathered.push(file);
          }
        }
      }
      if (gathered.length === 0) return;

      const { valid, rejected, oversized } = partitionFiles(gathered);
      const message = rejectionMessage(oversized, rejected);
      setError(message);
      if (valid.length > 0) {
        e.preventDefault();
        onFiles?.(valid);
      }
    };
    document.addEventListener("paste", handlePaste);
    return () => document.removeEventListener("paste", handlePaste);
  }, [enablePaste, partitionFiles, onFiles, rejectionMessage]);

  const hasMultipleFiles = currentFiles.length > 1;

  const formatsMore = acceptDescriptionMore ?? "";
  const canExpandFormats =
    !!acceptDescription &&
    !!fullAcceptDescription &&
    formatsMore.length > 0 &&
    fullAcceptDescription !== acceptDescription &&
    acceptDescription.endsWith(formatsMore);
  const formatsExpanded = canExpandFormats && expandedFormatsKey === formatsKey;
  const collapsedFormats =
    canExpandFormats && acceptDescription
      ? acceptDescription.slice(0, acceptDescription.length - formatsMore.length).trimEnd()
      : (acceptDescription ?? t.dropzone.defaultFormats);
  const formatsHint =
    formatsExpanded && fullAcceptDescription ? fullAcceptDescription : collapsedFormats;
  return (
    <section
      aria-label={t.a11y.fileDropZone}
      onDragEnter={handleDrag}
      onDragOver={handleDrag}
      onDragLeave={handleDrag}
      onDrop={handleDrop}
      className={cn(
        "group flex flex-col items-center justify-center rounded-2xl border-2 border-dashed transition-all duration-200 mx-auto max-w-2xl w-full",
        compact ? "min-h-0 h-full" : "min-h-[400px]",
        isDragging
          ? "border-primary bg-primary/10 scale-[1.01]"
          : "border-border/60 bg-muted/20 hover:border-primary/40 hover:bg-muted/40",
      )}
    >
      <div className={cn("flex flex-col items-center", compact ? "gap-2 p-4" : "gap-5 p-8")}>
        <div
          className={cn(
            "rounded-2xl bg-primary/8 p-4 transition-colors duration-200",
            isDragging ? "bg-primary/15" : "group-hover:bg-primary/12",
          )}
        >
          <FileUp
            className={cn(
              "transition-all duration-200",
              compact ? "h-8 w-8" : "h-10 w-10",
              isDragging ? "text-primary" : "text-primary/50 group-hover:text-primary/70",
            )}
            strokeWidth={1.5}
          />
        </div>
        <div className="flex flex-col items-center gap-1.5">
          <p className={cn("font-medium", compact ? "text-sm" : "text-base", "text-foreground/80")}>
            {t.dropzone.dropPrompt}
          </p>
          <p className="text-sm text-muted-foreground">{t.dropzone.browseOrPaste}</p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              handleClick();
            }}
            className={cn(
              "flex items-center gap-2 rounded-lg bg-primary text-primary-foreground transition-all duration-200 text-sm font-medium shadow-sm",
              compact ? "px-5 py-2" : "px-8 py-3",
              "hover:bg-primary/90 hover:shadow-md active:scale-[0.98]",
            )}
          >
            <Upload className="h-4 w-4" />
            {t.common.upload}
          </button>
          {cameraCapture && isTouchDevice && !compact && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                handleCameraClick();
              }}
              className="flex items-center gap-2 rounded-lg border border-border bg-background text-foreground transition-all duration-200 text-sm font-medium shadow-sm px-8 py-3 hover:bg-muted/40 active:scale-[0.98]"
            >
              <Camera className="h-4 w-4" />
              {t.dropzone.takePhoto}
            </button>
          )}
        </div>
        <div className="flex max-w-full flex-col items-center gap-1">
          <p id={formatsHintId} className="max-w-full break-words text-xs text-muted-foreground">
            {formatsHint}
          </p>
          {canExpandFormats && (
            <button
              type="button"
              aria-expanded={formatsExpanded}
              aria-controls={formatsHintId}
              onClick={() => setExpandedFormatsKey(formatsExpanded ? null : formatsKey)}
              className="text-xs font-medium text-muted-foreground underline underline-offset-2 transition-colors hover:text-foreground"
            >
              {formatsExpanded ? t.common.showLess : formatsMore}
            </button>
          )}
          {limitMb > 0 && (
            <p className="text-xs text-muted-foreground">
              {format(t.dropzone.maxFileSize, { limit: formatUploadLimitMb(limitMb) })}
            </p>
          )}
        </div>

        {error && (
          <p className="mt-3 text-sm text-destructive flex items-center gap-1.5">
            <AlertCircle className="h-4 w-4 shrink-0" />
            {error}
          </p>
        )}

        {!compact && onUrlImport && (
          <>
            <div className="flex items-center gap-2 w-full max-w-xs">
              <div className="h-px flex-1 bg-border" />
              <span className="text-xs text-muted-foreground">{t.dropzone.orSeparator}</span>
              <div className="h-px flex-1 bg-border" />
            </div>
            <div className="flex gap-2 w-full max-w-sm">
              <input
                type="url"
                value={urlInput}
                onChange={(e) => {
                  setUrlInput(e.target.value);
                  setUrlError(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    handleUrlSubmit();
                  }
                }}
                onClick={(e) => e.stopPropagation()}
                placeholder={t.dropzone.urlPlaceholder}
                className="flex-1 rounded-md border border-border bg-background px-3 py-1.5 text-sm text-foreground placeholder:text-muted-foreground focus:border-ring focus:outline-none"
                disabled={urlLoading}
              />
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleUrlSubmit();
                }}
                disabled={urlLoading || !urlInput.trim()}
                className="rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
              >
                {urlLoading ? t.dropzone.urlLoadingIndicator : t.dropzone.addUrlButton}
              </button>
            </div>
            {urlError && <p className="text-xs text-destructive">{urlError}</p>}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                if (bulkModalControlled) {
                  onBulkModalOpenChange(true);
                } else {
                  setUncontrolledBulkModal(true);
                }
              }}
              className="text-xs text-primary-ink hover:text-primary-ink-strong"
            >
              {t.dropzone.importMultipleUrls}
            </button>
          </>
        )}

        {hasMultipleFiles && (
          <div className="flex flex-col items-center gap-2 mt-1">
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-primary/10 text-primary-ink text-xs font-medium">
              <FileImage className="h-3.5 w-3.5" />
              {format(t.dropzone.filesSelected, { count: currentFiles.length })}
            </span>
            <div className="max-h-32 overflow-y-auto w-full max-w-xs">
              {currentFiles.map((f) => (
                <div
                  key={f.name}
                  className="flex items-center justify-between text-xs text-muted-foreground px-2 py-0.5"
                >
                  <span className="truncate">{f.name}</span>
                  <span className="shrink-0 ms-2">{(f.size / 1024).toFixed(0)} KB</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {!bulkModalControlled && showBulkModal && (
        <UrlImportModal
          onClose={() => setUncontrolledBulkModal(false)}
          fileFilter={checkFile}
          unsupportedMessage={unsupportedMessage}
          onImport={(files) => {
            for (const file of files) {
              if (onUrlImportRef.current?.(file) === false) {
                return false;
              }
            }
            setError(null);
          }}
        />
      )}
    </section>
  );
}
