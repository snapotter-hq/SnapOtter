import {
  ANALYTICS_EVENTS,
  getRequiredBundlesForTool,
  isToolDisabled,
  NO_TEXT_DETECTED_PDF_WARNING,
  type Tool,
  type TranslationKeys,
} from "@snapotter/shared";
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Copy,
  Download,
  FilePenLine,
  FileText,
  FolderPlus,
  RotateCcw,
  Share2,
  Workflow,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import { toast } from "sonner";
import { useTranslation } from "@/contexts/i18n-context";
import { useAuth } from "@/hooks/use-auth";
import {
  ariaKeyShortcuts,
  DOWNLOAD_SHORTCUT,
  formatShortcut,
} from "@/hooks/use-keyboard-shortcuts";
import { useMobile } from "@/hooks/use-mobile";
import { useTimeouts } from "@/hooks/use-timeouts";
import {
  buildClipboardImageBlob,
  canCopyImagesToClipboard,
  clipboardImageMode,
} from "@/lib/copy-image";
import { formatFileSize, triggerDownload } from "@/lib/download";
import {
  fetchEditorHandoffFile,
  isEditorOpenableImage,
  setEditorHandoff,
} from "@/lib/editor-handoff";
import { classifyFeedbackError } from "@/lib/feedback";
import { format } from "@/lib/format";
import { withAnalytics } from "@/lib/lazy-analytics";
import { canOpenResultInPdfEditor } from "@/lib/pdf-editor/entry-points";
import { setPdfEditorHandoff } from "@/lib/pdf-editor/handoff";
import { saveResultToFiles } from "@/lib/save-result-to-files";
import {
  buildHandoffFiles,
  compatibleSuggestedTools,
  handoffEntries,
  outputExtension,
} from "@/lib/suggested-tool-handoff";
import { getToolName } from "@/lib/tool-i18n";
import { cn, copyImageToClipboard } from "@/lib/utils";
import { useEditorStore } from "@/stores/editor-store";
import { useFeaturesStore } from "@/stores/features-store";
import { useFileStore } from "@/stores/file-store";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { useSaveToFilesStore } from "@/stores/save-to-files-store";
import { useSettingsStore } from "@/stores/settings-store";
import { AUTOMATION_PROMPT_MIN_STEPS, useToolChainStore } from "@/stores/tool-chain-store";
import { ToolFeedbackPrompt } from "../feedback/tool-feedback-prompt";
import { ConfirmDialog } from "./confirm-dialog";
import { CopyFeedback, type CopyFeedbackStatus, useCopyNonce } from "./copy-feedback";
import { ImageEditIcon } from "./image-edit-icon";
import { ShareResultDialog } from "./share-result-dialog";

/** Tools whose primary output is text/data, not a downloadable file. */
const DATA_OUTPUT_TOOLS = new Set([
  "ocr",
  "barcode-read",
  "info",
  "histogram",
  "color-palette",
  "transcribe-audio",
  "extract-subtitles",
  "image-to-base64",
  "pdf-to-text",
  "pdf-metadata",
  "audio-metadata",
  "video-metadata",
]);

/**
 * Tools whose single-file result is a Phase 1 intermediate. Their settings
 * panel owns the real download (it re-encodes to the chosen output format), so
 * the panel's own Download and Copy would hand over the wrong file (#5712).
 */
const SETTINGS_OWNED_DOWNLOAD_TOOLS = new Set(["remove-background"]);

/** Tools that produce multiple output files bundled as a ZIP. */
const MULTI_OUTPUT_TOOLS = new Set([
  "split",
  "favicon",
  "pdf-to-image",
  "video-to-frames",
  "split-audio",
  "split-csv",
  "stem-separation",
]);

/**
 * The server's empty-result notice is an English protocol string, kept verbatim
 * in the payload for API consumers (#4923). Show the reader's language instead,
 * the way the auto-subtitles and transcribe-audio panels do with the same kind
 * of notice (#5997).
 */
function warningCopy(warning: string, t: TranslationKeys): string {
  return warning === NO_TEXT_DETECTED_PDF_WARNING
    ? t.toolSettings["ocr-pdf-view"].noTextLayer
    : warning;
}

/**
 * The download URL is the only result handle the panel carries. A server
 * result is `/api/v1/download/<jobId>/<filename>` (possibly behind BASE_PATH),
 * which is exactly the pair a share link needs. A blob URL (the client-side
 * batch ZIP) has no server object to share, so it returns null.
 */
function parseShareTarget(downloadUrl: string | null): { jobId: string; filename: string } | null {
  if (!downloadUrl) return null;
  let path = downloadUrl;
  try {
    path = new URL(
      downloadUrl,
      typeof window === "undefined" ? "http://localhost" : window.location.origin,
    ).pathname;
  } catch {
    return null;
  }
  const marker = "/api/v1/download/";
  const at = path.indexOf(marker);
  if (at === -1) return null;
  const rest = path.slice(at + marker.length);
  const slash = rest.indexOf("/");
  if (slash <= 0) return null;
  const jobId = rest.slice(0, slash);
  const encoded = rest.slice(slash + 1);
  if (!encoded || encoded.includes("/")) return null;
  try {
    return { jobId, filename: decodeURIComponent(encoded) };
  } catch {
    return null;
  }
}

interface ReviewPanelProps {
  filename: string;
  fileSize: number | null;
  fileType: string;
  originalSize: number;
  downloadUrl: string | null;
  onUndo: () => void;
  onStartOver: () => void;
  currentToolId: string;
  totalCount?: number;
  successCount?: number;
  failedCount?: number;
  /** Library id of the auto-saved result (#495); replaces the manual save link. */
  savedLibraryFileId?: string | null;
  /** Non-fatal notices the tool attached to this result, one per line (#5699). */
  warnings?: string[] | null;
  /** True when loaded from job history (#138), so ReviewPanel owns the download. */
  restoredFromJob?: boolean;
}

export function ReviewPanel({
  filename,
  fileSize,
  fileType,
  originalSize,
  downloadUrl,
  onUndo,
  onStartOver,
  currentToolId,
  totalCount,
  successCount,
  failedCount,
  savedLibraryFileId,
  warnings,
  restoredFromJob,
}: ReviewPanelProps) {
  const { t } = useTranslation();
  const { libraryEnabled, sharingEnabled } = useAuth();
  const isMobile = useMobile();
  const navigate = useNavigate();
  const settingsLoaded = useSettingsStore((s) => s.loaded);
  const disabledTools = useSettingsStore((s) => s.disabledTools) ?? [];
  const experimentalEnabled = useSettingsStore((s) => s.experimentalEnabled);
  const featureBundles = useFeaturesStore((s) => s.bundles) ?? [];
  const processing = useFileStore((s) => s.processing);
  const [handoffTarget, setHandoffTarget] = useState<string | null>(null);
  const [shareOpen, setShareOpen] = useState(false);
  const shareTarget = useMemo(() => parseShareTarget(downloadUrl), [downloadUrl]);
  const chainSteps = useToolChainStore((s) => s.steps);
  const chainPromptDismissed = useToolChainStore((s) => s.promptDismissed);

  const isBatch = (totalCount ?? 1) > 1;
  const resultExtension = outputExtension(fileType, filename, downloadUrl);
  const nextTools = useMemo(() => {
    if (!settingsLoaded) return [];
    const bundlesById = new Map(featureBundles.map((bundle) => [bundle.id, bundle]));
    const isVisible = (tool: Tool) => {
      if (tool.disabled) return false;
      if (isToolDisabled(tool.id, disabledTools)) return false;
      if (tool.experimental && !experimentalEnabled) return false;
      return getRequiredBundlesForTool(tool.id).every(
        (bundleId) => bundlesById.get(bundleId)?.status === "installed",
      );
    };
    return compatibleSuggestedTools(currentToolId, resultExtension, isVisible);
  }, [
    settingsLoaded,
    featureBundles,
    disabledTools,
    experimentalEnabled,
    currentToolId,
    resultExtension,
  ]);

  const handleNextTool = useCallback(
    async (target: Tool) => {
      withAnalytics(({ track }) => {
        track(ANALYTICS_EVENTS.TOOL_SUGGESTION_CLICKED, {
          source_tool_id: currentToolId,
          target_tool_id: target.id,
        });
      });
      setHandoffTarget(target.id);
      try {
        const store = useFileStore.getState();
        const sources = handoffEntries(store.entries, {
          batch: isBatch,
          selectedIndex: store.selectedIndex,
          downloadUrl,
        });
        const handedOff = await buildHandoffFiles(sources);
        if (handedOff.length === 0) return;
        // Same handoff shape as the OCR flow: drop the finished result before
        // the next page mounts so it never renders the old output as its own.
        store.undoProcessing();
        useFileStore.getState().setFiles(handedOff.map((item) => item.file));
        // The chain lives outside the file store because setFiles resets it
        // (#5665). It records only real handoffs, so a rerun after Adjust
        // settings never adds the same tool twice.
        useToolChainStore.getState().recordHandoff(currentToolId, target.id);
        // A library-saved result keeps its id, so the next run can auto-save
        // against it instead of treating the input as unknown.
        if (!isBatch && handedOff.length === 1 && savedLibraryFileId) {
          const [entry] = useFileStore.getState().entries;
          if (entry) {
            useFileStore.getState().updateEntryById(entry.id, {
              serverFileId: savedLibraryFileId,
            });
          }
        }
        navigate(target.route, { state: { fromLibrary: true } });
      } finally {
        setHandoffTarget(null);
      }
    },
    [currentToolId, downloadUrl, isBatch, navigate, savedLibraryFileId],
  );

  const showAutomationPrompt =
    !processing && !chainPromptDismissed && chainSteps.length >= AUTOMATION_PROMPT_MIN_STEPS;

  // One shown event per mounted panel, not one per render.
  const promptShownTracked = useRef(false);
  useEffect(() => {
    if (!showAutomationPrompt || promptShownTracked.current) return;
    promptShownTracked.current = true;
    withAnalytics(({ track }) => {
      track(ANALYTICS_EVENTS.AUTOMATION_PROMPT_SHOWN, { step_count: chainSteps.length });
    });
  }, [showAutomationPrompt, chainSteps.length]);

  const dismissAutomationPrompt = useCallback(() => {
    useToolChainStore.getState().dismissPrompt();
  }, []);

  const handleSaveAsAutomation = useCallback(() => {
    const steps = useToolChainStore.getState().steps;
    withAnalytics(({ track }) => {
      track(ANALYTICS_EVENTS.AUTOMATION_PROMPT_ACCEPTED, { step_count: steps.length });
    });
    useToolChainStore.getState().dismissPrompt();
    // Same arrival-state pattern as the file library (#5665): no files, just
    // the step list, which is a valid draft in the builder.
    navigate("/automate", { state: { chainSteps: steps } });
  }, [navigate]);

  const isDataOutput = DATA_OUTPUT_TOOLS.has(currentToolId);
  const isMultiOutput = MULTI_OUTPUT_TOOLS.has(currentToolId);
  const settingsOwnsDownload =
    SETTINGS_OWNED_DOWNLOAD_TOOLS.has(currentToolId) && !isBatch && !restoredFromJob;
  const copyMode = clipboardImageMode(fileType);
  // Copy is only meaningful for one image: batch results and multi-file ZIPs
  // have no single image, and non-image or non-decodable formats would need a
  // conversion the browser cannot do. Insecure installs have no clipboard API,
  // so the button is hidden instead of failing after the click.
  const canCopyImage =
    copyMode !== null &&
    downloadUrl != null &&
    !isDataOutput &&
    !isMultiOutput &&
    !settingsOwnsDownload &&
    (totalCount == null || totalCount <= 1) &&
    canCopyImagesToClipboard();

  const [copyStatus, setCopyStatus] = useState<CopyFeedbackStatus>("idle");
  const [copyNonce, bumpCopyNonce] = useCopyNonce();
  const later = useTimeouts();

  const sizeDelta = useMemo(() => {
    if (fileSize == null) return 0;
    if (!originalSize || originalSize === 0) return 0;
    return Math.round((1 - fileSize / originalSize) * 100);
  }, [originalSize, fileSize]);

  const handleDownload = () => {
    withAnalytics(({ track }) => {
      track(ANALYTICS_EVENTS.RESULT_DOWNLOADED, { tool_id: currentToolId });
    });
    if (downloadUrl) triggerDownload(downloadUrl, filename);
    useFileStore.getState().claimSelected();
  };

  const handleCopyImage = useCallback(() => {
    const url = downloadUrl;
    if (!url || copyMode === null) return;
    // The promise goes straight into copyImageToClipboard so the clipboard
    // write starts inside this click: WebKit drops the gesture across an await
    // (#1979). Capture the entry before that await for the same reason the save
    // handler does (#1777).
    const entry = useFileStore.getState().entries.find((e) => e.processedUrl === url);
    later.cancel("copyStatus");
    void copyImageToClipboard(buildClipboardImageBlob(url, copyMode), "image/png").then((ok) => {
      if (ok && entry) useFileStore.getState().markClaimedById(entry.id, url);
      setCopyStatus(ok ? "copied" : "failed");
      bumpCopyNonce();
      later(() => setCopyStatus("idle"), 2000, "copyStatus");
    });
  }, [downloadUrl, copyMode, later, bumpCopyNonce]);

  // Per result, keyed by its URL, in a store that outlives this panel (#1502).
  const saveState = useSaveToFilesStore((s) => (downloadUrl ? s.byUrl[downloadUrl] : undefined));
  const saveStatus = saveState?.status ?? "idle";
  const saveFailure = saveState?.status === "error" ? saveState.failure : "generic";

  const handleSaveToFiles = useCallback(async () => {
    const url = downloadUrl;
    if (!url) return;
    // Capture the entry's stable id before the awaits below: the thumbnail
    // strip can move the selection or reorder entries while the upload is in
    // flight, and a re-run can replace or clear the result on that entry.
    // The claim must land only on the entry and result that were saved.
    const { entries, selectedIndex } = useFileStore.getState();
    const claimEntry =
      entries[selectedIndex]?.processedUrl === url
        ? entries[selectedIndex]
        : entries.find((e) => e.processedUrl === url);
    const claimEntryId = claimEntry?.id;
    const saves = useSaveToFilesStore.getState();
    saves.saving(url);
    const outcome = await saveResultToFiles({
      url,
      filename,
      fileType,
      toolId: currentToolId,
    });
    if (!outcome.ok) {
      saves.failed(url, outcome.failure);
      return;
    }
    saves.saved(url);
    if (claimEntryId) {
      useFileStore.getState().markClaimedById(claimEntryId, url);
    }
    // "Save to library" is the real success signal for a self-hosted tool
    // (there is no purchase). result_saved was defined + allowlisted but never
    // fired, so save-rate was unmeasurable.
    withAnalytics(({ track }) => {
      track(ANALYTICS_EVENTS.RESULT_SAVED, { tool_id: currentToolId });
    });
  }, [downloadUrl, filename, fileType, currentToolId]);

  const hasBatchStats =
    totalCount != null && totalCount > 1 && successCount != null && failedCount != null;

  // One result is promoted at a time, so a batch promotes the child the panel
  // is showing and leaves its siblings alone (#6087). Data-output and
  // multi-file tools have no single source file to swap in (#5411).
  const canUseAsInput =
    downloadUrl != null && !processing && !isDataOutput && !isMultiOutput && !settingsOwnsDownload;

  const [promotingResult, setPromotingResult] = useState(false);
  const [openingInEditor, setOpeningInEditor] = useState(false);
  const [confirmReplaceEditor, setConfirmReplaceEditor] = useState(false);
  const [confirmReplacePdfEditor, setConfirmReplacePdfEditor] = useState(false);
  const editorFetchAbortRef = useRef<AbortController | null>(null);
  const latestDownloadUrlRef = useRef<string | null>(downloadUrl);

  useEffect(() => {
    latestDownloadUrlRef.current = downloadUrl;
    return () => {
      editorFetchAbortRef.current?.abort();
      setConfirmReplaceEditor(false);
      setConfirmReplacePdfEditor(false);
    };
  }, [downloadUrl]);

  const canOpenInEditor =
    !isMobile &&
    !processing &&
    !isDataOutput &&
    !isMultiOutput &&
    !isBatch &&
    downloadUrl != null &&
    isEditorOpenableImage(resultExtension);

  const canOpenInPdfEditor = canOpenResultInPdfEditor({
    processing,
    isDataOutput,
    isMultiOutput,
    isBatch,
    downloadUrl,
    extension: resultExtension,
  });

  const openResultInPdfEditor = useCallback(
    async (replaceConfirmed: boolean) => {
      const url = downloadUrl;
      if (!url || openingInEditor) return;
      const { entries, selectedIndex } = useFileStore.getState();
      const claimEntry =
        entries[selectedIndex]?.processedUrl === url
          ? entries[selectedIndex]
          : entries.find((candidate) => candidate.processedUrl === url);
      const claimEntryId = claimEntry?.id;

      editorFetchAbortRef.current?.abort();
      const controller = new AbortController();
      editorFetchAbortRef.current = controller;
      setOpeningInEditor(true);
      try {
        const file = await fetchEditorHandoffFile({
          downloadUrl: url,
          filename,
          fileType: "pdf",
          signal: controller.signal,
        });
        if (controller.signal.aborted || latestDownloadUrlRef.current !== url) return;
        if (claimEntryId) {
          useFileStore.getState().markClaimedById(claimEntryId, url);
        }
        setPdfEditorHandoff({ file, replaceConfirmed, source: "result" });
        navigate("/pdf-editor");
      } catch (err) {
        if (
          controller.signal.aborted ||
          (err instanceof DOMException && err.name === "AbortError")
        ) {
          return;
        }
        console.error("Failed to open result in PDF editor:", err);
        toast.error(t.reviewPanel.openInPdfEditorFailed);
      } finally {
        if (editorFetchAbortRef.current === controller) {
          editorFetchAbortRef.current = null;
        }
        setOpeningInEditor(false);
      }
    },
    [downloadUrl, filename, navigate, openingInEditor, t.reviewPanel.openInPdfEditorFailed],
  );

  const handleOpenInPdfEditorClick = useCallback(() => {
    if (!downloadUrl || openingInEditor) return;
    if (usePdfEditorStore.getState().dirty) {
      setConfirmReplacePdfEditor(true);
      return;
    }
    void openResultInPdfEditor(false);
  }, [downloadUrl, openResultInPdfEditor, openingInEditor]);

  const openResultInEditor = useCallback(
    async (replaceConfirmed: boolean) => {
      const url = downloadUrl;
      if (!url || openingInEditor) return;
      const { entries, selectedIndex } = useFileStore.getState();
      const claimEntry =
        entries[selectedIndex]?.processedUrl === url
          ? entries[selectedIndex]
          : entries.find((candidate) => candidate.processedUrl === url);
      const claimEntryId = claimEntry?.id;

      editorFetchAbortRef.current?.abort();
      const controller = new AbortController();
      editorFetchAbortRef.current = controller;
      setOpeningInEditor(true);
      try {
        const file = await fetchEditorHandoffFile({
          downloadUrl: url,
          filename,
          fileType,
          signal: controller.signal,
        });
        if (controller.signal.aborted || latestDownloadUrlRef.current !== url) return;
        if (claimEntryId) {
          useFileStore.getState().markClaimedById(claimEntryId, url);
        }
        setEditorHandoff(file, { replaceConfirmed });
        navigate("/editor");
      } catch (err) {
        if (
          controller.signal.aborted ||
          (err instanceof DOMException && err.name === "AbortError")
        ) {
          return;
        }
        console.error("Failed to open result in editor:", err);
        toast.error(t.reviewPanel.openInEditorFailed);
      } finally {
        if (editorFetchAbortRef.current === controller) {
          editorFetchAbortRef.current = null;
        }
        setOpeningInEditor(false);
      }
    },
    [downloadUrl, fileType, filename, navigate, openingInEditor, t.reviewPanel.openInEditorFailed],
  );

  const handleOpenInEditorClick = useCallback(() => {
    if (!downloadUrl || openingInEditor) return;
    if (useEditorStore.getState().isDirty) {
      setConfirmReplaceEditor(true);
      return;
    }
    void openResultInEditor(false);
  }, [downloadUrl, openResultInEditor, openingInEditor]);

  const handleUseAsInput = useCallback(async () => {
    const url = downloadUrl;
    if (!url) return;
    const entry = useFileStore
      .getState()
      .entries.find((candidate) => candidate.processedUrl === url);
    if (!entry) return;
    setPromotingResult(true);
    try {
      const [promoted] = await buildHandoffFiles([entry]);
      if (!promoted) return;
      // The fetch can outlive the result it started from: a re-run replaces
      // processedUrl, and removing the file drops the entry entirely.
      const current = useFileStore
        .getState()
        .entries.find((candidate) => candidate.id === entry.id);
      if (!current || current.processedUrl !== url) return;
      // An auto-saved result keeps its library id, so the next run's save
      // derives from the same file instead of treating the input as unknown.
      // The id belongs to the whole run, not to one child of a batch.
      useFileStore.getState().promoteResult(entry.id, promoted.file, {
        ...(!isBatch && savedLibraryFileId ? { serverFileId: savedLibraryFileId } : {}),
      });
    } finally {
      setPromotingResult(false);
    }
  }, [downloadUrl, savedLibraryFileId, isBatch]);

  const copyLabel =
    copyStatus === "copied"
      ? t.common.copied
      : copyStatus === "failed"
        ? t.common.copyFailed
        : t.reviewPanel.copyImage;

  // A missing result size is unknown, not zero. Coercing it to 0 read
  // "Download PNG (0 KB)", so omit the size and keep the count, ZIP, and type
  // that still apply (#746).
  const sizeLabel = fileSize != null ? formatFileSize(fileSize) : null;
  const downloadLabel = isMultiOutput
    ? sizeLabel
      ? format(t.reviewPanel.downloadAllZipSize, { size: sizeLabel })
      : t.toolPage.downloadAllZip
    : hasBatchStats && successCount != null && successCount > 1
      ? sizeLabel
        ? format(t.reviewPanel.downloadFilesZipSize, { count: successCount, size: sizeLabel })
        : format(t.toolPage.downloadFiles, { count: successCount })
      : sizeLabel
        ? format(t.reviewPanel.downloadTypeSize, { type: fileType, size: sizeLabel })
        : t.reviewPanel.downloadButton;

  return (
    <div className="space-y-3">
      <div className="border-t border-border" />

      {/* Success indicator */}
      <div className="flex items-center gap-2">
        <CheckCircle2 className="h-4 w-4 text-success-ink shrink-0" />
        <span className="text-sm font-medium text-foreground">{t.toolPage.conversionComplete}</span>
      </div>

      {/* Batch partial failure summary */}
      {hasBatchStats && failedCount > 0 && (
        <div className="flex items-start gap-2 rounded-lg bg-amber-50 dark:bg-amber-950/30 p-2.5 text-xs">
          <AlertCircle className="h-3.5 w-3.5 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
          <span className="text-amber-800 dark:text-amber-300">
            {format(t.toolPage.batchPartialSuccess, {
              success: successCount,
              total: totalCount,
              failed: failedCount,
            })}
          </span>
        </div>
      )}

      {/* Non-fatal notices from the tool: the result is usable, something
          was left out. One line per notice, as the tool wrote it (#5699). */}
      {warnings && warnings.length > 0 && (
        <div
          data-testid="result-warnings"
          className="rounded-lg bg-amber-50 p-2.5 text-xs dark:bg-amber-950/30"
        >
          <div className="flex items-center gap-2">
            <AlertTriangle
              className="h-3.5 w-3.5 shrink-0 text-amber-700 dark:text-amber-400"
              aria-hidden="true"
            />
            <span className="font-medium text-amber-800 dark:text-amber-300">
              {t.reviewPanel.warningsTitle}
            </span>
          </div>
          <ul className="mt-1.5 list-disc space-y-1 ps-5 text-amber-800 dark:text-amber-300">
            {warnings.map((warning, index) => (
              <li key={`${index}-${warning}`}>{warningCopy(warning, t)}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Size delta -- hidden for data-output tools */}
      {!isDataOutput && originalSize > 0 && fileSize != null && (
        <div className="space-y-1 text-xs">
          <div className="flex justify-between">
            <span className="text-muted-foreground">{t.toolPage.original}</span>
            <span className="tabular-nums text-foreground">{formatFileSize(originalSize)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-muted-foreground">{t.toolPage.processed}</span>
            <span className="tabular-nums text-foreground">{formatFileSize(fileSize ?? 0)}</span>
          </div>
          {/* Only claim "Saved" when the output is actually smaller; growth or
              no-change is already visible from the Original/Processed sizes above. */}
          {sizeDelta > 0 && (
            <div className="flex justify-between">
              <span className="text-muted-foreground">{t.toolPage.saved}</span>
              <span className="tabular-nums font-medium text-success-ink">{sizeDelta}%</span>
            </div>
          )}
        </div>
      )}

      {/* Data-output tools: results hint + secondary download */}
      {isDataOutput && (
        <>
          <div className="flex items-start gap-2 rounded-lg bg-muted/50 p-2.5 text-xs">
            <FileText className="h-3.5 w-3.5 text-muted-foreground shrink-0 mt-0.5" />
            <span className="text-muted-foreground">{t.toolPage.dataResultsHint}</span>
          </div>
          {downloadUrl != null && (
            <button
              type="button"
              onClick={handleDownload}
              className="w-full text-center text-xs text-primary-ink hover:text-primary-ink-strong underline underline-offset-2"
            >
              {t.toolPage.downloadAsFile}
            </button>
          )}
        </>
      )}

      {/* Download button -- primary for non-data tools */}
      {!isDataOutput && !settingsOwnsDownload && downloadUrl != null && (
        <div className="flex items-stretch gap-2">
          <button
            type="button"
            data-download-button
            onClick={handleDownload}
            title={`${t.help.keyboardShortcuts.downloadResult} (${formatShortcut(DOWNLOAD_SHORTCUT)})`}
            aria-keyshortcuts={ariaKeyShortcuts(DOWNLOAD_SHORTCUT)}
            className="flex-1 py-2.5 rounded-lg bg-primary text-primary-foreground font-medium text-sm flex items-center justify-center gap-2 hover:bg-primary/90"
          >
            <Download className="h-4 w-4 shrink-0" />
            {downloadLabel}
          </button>
          {canCopyImage && (
            <button
              type="button"
              data-copy-image-button
              onClick={handleCopyImage}
              title={copyLabel}
              aria-label={copyLabel}
              className={cn(
                "shrink-0 py-2.5 px-3 rounded-lg border border-border font-medium text-sm flex items-center justify-center gap-2 transition-colors",
                copyStatus === "copied"
                  ? "text-success-ink"
                  : copyStatus === "failed"
                    ? "text-destructive-ink"
                    : "text-foreground hover:bg-muted",
              )}
            >
              {copyStatus === "copied" ? (
                <CheckCircle2 className="h-4 w-4 shrink-0" />
              ) : copyStatus === "failed" ? (
                <AlertCircle className="h-4 w-4 shrink-0" />
              ) : (
                <Copy className="h-4 w-4 shrink-0" />
              )}
              <span className="whitespace-nowrap">{copyLabel}</span>
            </button>
          )}
        </div>
      )}
      <CopyFeedback status={copyStatus} nonce={copyNonce} />

      {/* One public link for this one result, when the instance allows it. */}
      {sharingEnabled && shareTarget && (
        <button
          type="button"
          data-testid="share-result-button"
          onClick={() => setShareOpen(true)}
          className="w-full py-2 rounded-lg border border-border text-foreground hover:bg-muted text-xs font-medium flex items-center justify-center gap-1.5"
        >
          <Share2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          {t.resultShare.button}
        </button>
      )}
      {shareOpen && shareTarget && (
        <ShareResultDialog
          jobId={shareTarget.jobId}
          filename={shareTarget.filename}
          onClose={() => setShareOpen(false)}
        />
      )}

      {/* Another pass on this result without a download and re-upload (#5411) */}
      {canUseAsInput && (
        <button
          type="button"
          data-testid="use-result-as-input"
          disabled={promotingResult}
          aria-busy={promotingResult}
          onClick={() => void handleUseAsInput()}
          className="w-full py-2 rounded-lg border border-border text-foreground hover:bg-muted text-xs font-medium flex items-center justify-center gap-1.5 disabled:opacity-60"
        >
          {promotingResult ? (
            <div className="h-3.5 w-3.5 border-1.5 border-current border-t-transparent rounded-full animate-spin" />
          ) : (
            <RotateCcw className="h-3.5 w-3.5 shrink-0" />
          )}
          {isBatch ? t.reviewPanel.useAsInputSelected : t.reviewPanel.useAsInput}
        </button>
      )}

      {/* Hand a single image result straight to the image editor (#5444) */}
      {canOpenInEditor && (
        <button
          type="button"
          data-testid="open-in-editor"
          disabled={openingInEditor}
          aria-busy={openingInEditor}
          onClick={handleOpenInEditorClick}
          className="w-full py-2 rounded-lg border border-border text-foreground hover:bg-muted text-xs font-medium flex items-center justify-center gap-1.5 disabled:opacity-60"
        >
          {openingInEditor ? (
            <div className="h-3.5 w-3.5 border-1.5 border-current border-t-transparent rounded-full animate-spin" />
          ) : (
            <ImageEditIcon className="h-3.5 w-3.5 shrink-0" />
          )}
          {t.reviewPanel.openInEditor}
        </button>
      )}
      {canOpenInPdfEditor && (
        <button
          type="button"
          data-testid="open-in-pdf-editor"
          disabled={openingInEditor}
          aria-busy={openingInEditor}
          onClick={handleOpenInPdfEditorClick}
          className="w-full py-2 rounded-lg border border-border text-foreground hover:bg-muted text-xs font-medium flex items-center justify-center gap-1.5 disabled:opacity-60"
        >
          {openingInEditor ? (
            <div className="h-3.5 w-3.5 border-1.5 border-current border-t-transparent rounded-full animate-spin" />
          ) : (
            <FilePenLine className="h-3.5 w-3.5 shrink-0" />
          )}
          {t.reviewPanel.openInPdfEditor}
        </button>
      )}
      {confirmReplacePdfEditor && (
        <ConfirmDialog
          title={t.reviewPanel.replacePdfUnsaved.title}
          body={t.reviewPanel.replacePdfUnsaved.body}
          confirmLabel={t.reviewPanel.replacePdfUnsaved.confirm}
          onConfirm={() => {
            setConfirmReplacePdfEditor(false);
            void openResultInPdfEditor(true);
          }}
          onCancel={() => setConfirmReplacePdfEditor(false)}
        />
      )}
      {confirmReplaceEditor && (
        <ConfirmDialog
          title={t.editor.ui.replaceUnsaved.title}
          body={t.editor.ui.replaceUnsaved.body}
          confirmLabel={t.editor.ui.replaceUnsaved.confirm}
          onConfirm={() => {
            setConfirmReplaceEditor(false);
            void openResultInEditor(true);
          }}
          onCancel={() => setConfirmReplaceEditor(false)}
        />
      )}

      {/* Result already auto-saved to the library: show where it went
          instead of the manual save link (avoids duplicate saves). */}
      {libraryEnabled && !isDataOutput && savedLibraryFileId && (
        <div className="flex items-center justify-center gap-1.5 text-xs text-success-ink">
          <CheckCircle2 className="h-3 w-3" />
          {t.toolPage.savedToFiles}
          <Link to="/files" className="underline underline-offset-2 hover:text-foreground">
            {t.toolPage.viewInFiles}
          </Link>
        </div>
      )}

      {/* Save to Files -- subtle text link */}
      {libraryEnabled &&
        !isDataOutput &&
        !settingsOwnsDownload &&
        !savedLibraryFileId &&
        downloadUrl != null && (
          <div className="flex justify-center">
            <button
              type="button"
              onClick={handleSaveToFiles}
              disabled={
                saveStatus === "saving" ||
                saveStatus === "saved" ||
                (saveStatus === "error" &&
                  (saveFailure === "expired" || saveFailure === "tooLarge"))
              }
              className={cn(
                "text-xs flex items-center gap-1.5 transition-colors",
                saveStatus === "saved"
                  ? "text-success-ink"
                  : saveStatus === "error"
                    ? "text-destructive-ink"
                    : "text-muted-foreground hover:text-foreground disabled:opacity-50",
              )}
            >
              {saveStatus === "saved" ? (
                <CheckCircle2 className="h-3 w-3" />
              ) : saveStatus === "error" ? (
                <AlertCircle className="h-3 w-3" />
              ) : saveStatus === "saving" ? (
                <div className="h-3 w-3 border-1.5 border-current border-t-transparent rounded-full animate-spin" />
              ) : (
                <FolderPlus className="h-3 w-3" />
              )}
              {saveStatus === "saving"
                ? t.common.saving
                : saveStatus === "saved"
                  ? t.toolPage.savedToFiles
                  : saveStatus === "error"
                    ? {
                        expired: t.toolPage.resultExpired,
                        quota: t.toolPage.libraryFull,
                        tooLarge: t.errors.fileTooLarge,
                        generic: t.common.error,
                      }[saveFailure]
                    : t.toolPage.saveToFiles}
            </button>
          </div>
        )}

      {/* Next tools -- continue with the result the panel is showing */}
      {!processing && nextTools.length > 0 && (
        <div className="space-y-2" data-testid="next-tools">
          <div className="space-y-0.5">
            <p className="text-sm font-medium text-foreground">{t.reviewPanel.nextSteps}</p>
            <p className="text-xs text-muted-foreground">{t.reviewPanel.nextStepsHint}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {nextTools.map((tool) => (
              <button
                key={tool.id}
                type="button"
                data-testid={`next-tool-${tool.id}`}
                disabled={handoffTarget != null}
                aria-busy={handoffTarget === tool.id}
                onClick={() => void handleNextTool(tool)}
                className="rounded-full border border-border px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted disabled:opacity-60"
              >
                {getToolName(t, tool.id, tool.name)}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* A chain of two or more handoffs is a pipeline the person built by
          hand. Offer to keep it, without touching Next, Download, or Save. */}
      {showAutomationPrompt && (
        <div
          data-testid="automation-chain-prompt"
          className="rounded-lg border border-border bg-muted/40 p-3"
        >
          <div className="flex items-start gap-2">
            <Workflow className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <div className="min-w-0 flex-1 space-y-1">
              <p className="text-sm font-medium text-foreground">
                {t.reviewPanel.automationPromptTitle}
              </p>
              <p className="text-xs text-muted-foreground">
                {format(t.reviewPanel.automationPromptBody, { count: chainSteps.length })}
              </p>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleSaveAsAutomation}
                  className="rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted"
                >
                  {t.reviewPanel.automationPromptAccept}
                </button>
                <button
                  type="button"
                  onClick={dismissAutomationPrompt}
                  className="px-1 py-1.5 text-xs font-medium text-muted-foreground hover:text-foreground"
                >
                  {t.reviewPanel.automationPromptDismiss}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <ToolFeedbackPrompt
        toolId={currentToolId}
        jobStatus={hasBatchStats && failedCount > 0 ? "failed" : "completed"}
        errorCategory={
          hasBatchStats && failedCount > 0
            ? classifyFeedbackError(t.toolPage.batchPartialSuccess)
            : undefined
        }
      />

      {/* Edit settings / New file -- side by side */}
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={onUndo}
          className="py-2 rounded-lg border border-border text-foreground hover:bg-muted text-xs font-medium"
        >
          {t.toolPage.adjustSettings}
        </button>
        <button
          type="button"
          onClick={onStartOver}
          className="py-2 rounded-lg border border-border text-muted-foreground hover:text-foreground hover:bg-muted text-xs font-medium"
        >
          {t.toolPage.newFile}
        </button>
      </div>

      {/* Back to Tools -- subtle link, hidden since breadcrumb handles this */}
      <div className="flex justify-center">
        <Link
          to="/"
          className="text-xs text-muted-foreground hover:text-foreground flex items-center gap-1"
        >
          <ArrowLeft className="h-3 w-3" />
          {t.toolPage.backToTools}
        </Link>
      </div>
    </div>
  );
}
