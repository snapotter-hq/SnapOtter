import { ANALYTICS_EVENTS, SECTIONS, TOOLS, type Tool, toolSection } from "@snapotter/shared";
import { AlertCircle, FileImage, FileUp, ShieldCheck, Upload, X } from "lucide-react";
import { type DragEvent, useCallback, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { useTranslation } from "@/contexts/i18n-context";
import { useUploadLimitMb } from "@/hooks/use-upload-limit";
import { signalDropResult } from "@/lib/drop-result";
import { format, formatFileSize } from "@/lib/format";
import {
  type HomeSuggestionIntent,
  inputFormatTelemetryLabel,
  suggestToolsForFiles,
} from "@/lib/home-file-suggestions";
import { ICON_MAP } from "@/lib/icon-map";
import { withAnalytics } from "@/lib/lazy-analytics";
import { getToolDescription, getToolName } from "@/lib/tool-i18n";
import { BYTES_PER_MB, formatUploadLimitMb } from "@/lib/upload-limit";
import { cn } from "@/lib/utils";
import { useFeaturesStore } from "@/stores/features-store";
import { useFileStore } from "@/stores/file-store";
import { useSettingsStore } from "@/stores/settings-store";

const MAX_INITIAL_PER_GROUP = 4;

interface SelectedFileItem {
  id: string;
  file: File;
}

function hasDraggedFiles(e: DragEvent<HTMLElement>): boolean {
  const types = e.dataTransfer?.types;
  if (!types || types.length === 0) return true;
  return Array.from(types).includes("Files");
}

const SECTION_COLOR_MAP: Record<string, string> = Object.fromEntries(
  SECTIONS.map((s) => [s.id, s.color]),
);

export function HomeFileDropzone() {
  const { t, locale } = useTranslation();
  const navigate = useNavigate();
  const disabledTools = useSettingsStore((s) => s.disabledTools);
  const experimentalEnabled = useSettingsStore((s) => s.experimentalEnabled);
  const settingsLoaded = useSettingsStore((s) => s.loaded);
  const featureBundles = useFeaturesStore((s) => s.bundles);

  const limitMb = useUploadLimitMb();
  const limitBytes = limitMb > 0 ? limitMb * BYTES_PER_MB : 0;

  const fileInputRef = useRef<HTMLInputElement>(null);
  const dragCounterRef = useRef(0);
  const nextFileIdRef = useRef(0);
  const [isDragging, setIsDragging] = useState(false);
  const [selectedItems, setSelectedItems] = useState<SelectedFileItem[]>([]);
  const [sizeError, setSizeError] = useState<string | null>(null);
  const [expandedIntents, setExpandedIntents] = useState<Set<HomeSuggestionIntent>>(
    () => new Set(),
  );

  const selectedFiles = useMemo(() => selectedItems.map((item) => item.file), [selectedItems]);

  const installedBundles = useMemo(
    () =>
      new Set(
        featureBundles.filter((bundle) => bundle.status === "installed").map((bundle) => bundle.id),
      ),
    [featureBundles],
  );

  const visibility = useMemo(
    () => ({
      disabledTools,
      experimentalEnabled,
      installedBundles,
    }),
    [disabledTools, experimentalEnabled, installedBundles],
  );

  const suggestions = useMemo(() => {
    if (!settingsLoaded || selectedFiles.length === 0) {
      return {
        detectedExtensions: [] as (string | null)[],
        hasMixedTypes: false,
        groups: [],
        totalMatches: 0,
      };
    }
    return suggestToolsForFiles(selectedFiles, TOOLS, visibility);
  }, [selectedFiles, settingsLoaded, visibility]);

  const handleIntake = useCallback(
    (incoming: File[]): boolean => {
      if (incoming.length === 0) return false;

      const accepted: File[] = [];
      const oversized: File[] = [];
      for (const file of incoming) {
        if (limitBytes > 0 && file.size > limitBytes) {
          oversized.push(file);
        } else {
          accepted.push(file);
        }
      }

      if (oversized.length > 0) {
        setSizeError(
          format(t.dropzone.fileTooLarge, {
            file: oversized[0]?.name ?? "",
            limit: formatUploadLimitMb(limitMb),
          }),
        );
      } else {
        setSizeError(null);
      }

      if (accepted.length === 0) return false;

      setSelectedItems(
        accepted.map((file) => ({
          id: `home-file-${++nextFileIdRef.current}`,
          file,
        })),
      );
      setExpandedIntents(new Set());

      const snapshot = suggestToolsForFiles(accepted, TOOLS, visibility);
      withAnalytics(({ track }) => {
        track(ANALYTICS_EVENTS.HOME_FILE_DROPPED, {
          file_count: accepted.length,
          input_format: inputFormatTelemetryLabel(snapshot.detectedExtensions),
          suggestion_count: snapshot.totalMatches,
        });
      });
      return true;
    },
    [limitBytes, limitMb, t.dropzone.fileTooLarge, visibility],
  );

  const handleDragEnter = useCallback((e: DragEvent<HTMLElement>) => {
    if (!hasDraggedFiles(e)) return;
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current += 1;
    setIsDragging(true);
  }, []);

  const handleDragOver = useCallback((e: DragEvent<HTMLElement>) => {
    if (!hasDraggedFiles(e)) return;
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(true);
  }, []);

  const handleDragLeave = useCallback((e: DragEvent<HTMLElement>) => {
    if (!hasDraggedFiles(e)) return;
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
    if (dragCounterRef.current === 0) {
      setIsDragging(false);
    }
  }, []);

  const handleDrop = useCallback(
    (e: DragEvent<HTMLElement>) => {
      if (!hasDraggedFiles(e) && (e.dataTransfer?.files?.length ?? 0) === 0) return;
      e.preventDefault();
      e.stopPropagation();
      dragCounterRef.current = 0;
      setIsDragging(false);
      const dropped = Array.from(e.dataTransfer?.files ?? []);
      const accepted = handleIntake(dropped);
      if (dropped.length > 0) signalDropResult(e, accepted ? "accepted" : "rejected");
    },
    [handleIntake],
  );

  const handleClear = useCallback(() => {
    setSelectedItems([]);
    setSizeError(null);
    setExpandedIntents(new Set());
  }, []);

  const handleRemoveFile = useCallback((id: string) => {
    setSelectedItems((prev) => prev.filter((item) => item.id !== id));
    setSizeError(null);
  }, []);

  const handlePickTool = useCallback(
    (tool: Tool, intent: HomeSuggestionIntent) => {
      if (selectedFiles.length === 0) return;
      withAnalytics(({ track }) => {
        track(ANALYTICS_EVENTS.HOME_TOOL_SUGGESTION_CLICKED, {
          tool_id: tool.id,
          intent,
          file_count: selectedFiles.length,
        });
      });
      useFileStore.getState().setFiles(selectedFiles);
      navigate(tool.route, { state: { fromLibrary: true } });
    },
    [navigate, selectedFiles],
  );

  const toggleExpanded = useCallback((intent: HomeSuggestionIntent) => {
    setExpandedIntents((prev) => {
      const next = new Set(prev);
      if (next.has(intent)) next.delete(intent);
      else next.add(intent);
      return next;
    });
  }, []);

  const intentLabels: Record<HomeSuggestionIntent, string> = {
    shrink: t.homePage.intentShrink,
    convert: t.homePage.intentConvert,
    edit: t.homePage.intentEdit,
    extract: t.homePage.intentExtract,
  };

  return (
    <section
      data-testid="home-dropzone"
      data-dragging={isDragging ? "true" : "false"}
      aria-label={t.homePage.startFromFileTitle}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className={cn(
        "mb-6 rounded-xl border-2 border-dashed transition-all duration-150 p-4",
        isDragging
          ? "border-primary bg-primary/10 ring-2 ring-primary/30"
          : "border-border/70 bg-card/60 hover:border-primary/50 hover:bg-muted/30",
      )}
    >
      <input
        ref={fileInputRef}
        data-testid="home-dropzone-input"
        type="file"
        multiple
        tabIndex={-1}
        aria-hidden="true"
        className="hidden"
        onChange={(e) => {
          const picked = Array.from(e.target.files ?? []);
          handleIntake(picked);
          e.target.value = "";
        }}
      />

      {selectedFiles.length === 0 ? (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3 min-w-0">
            <div
              className={cn(
                "rounded-lg p-2.5 shrink-0 transition-colors",
                isDragging ? "bg-primary/20 text-primary-ink" : "bg-primary/10 text-primary-ink",
              )}
            >
              <FileUp className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="min-w-0 text-start">
              <p className="text-sm font-medium text-foreground">
                {isDragging ? t.homePage.startFromFileDropActive : t.homePage.startFromFilePrompt}
              </p>
              <p className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
                <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{t.homePage.startFromFilePrivacy}</span>
              </p>
            </div>
          </div>

          <button
            type="button"
            data-testid="home-dropzone-browse"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground shadow-xs hover:bg-primary/90 transition-colors cursor-pointer"
          >
            <Upload className="h-4 w-4" aria-hidden="true" />
            {t.homePage.startFromFileBrowse}
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0 flex-1 space-y-2 text-start">
              <div className="flex flex-wrap items-center gap-2">
                {selectedFiles.length > 1 && (
                  <span className="inline-flex items-center rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-medium text-primary-ink">
                    {format(t.dropzone.filesSelected, { count: selectedFiles.length })}
                  </span>
                )}
                <div className="flex flex-wrap items-center gap-1.5 max-h-24 overflow-y-auto">
                  {selectedItems.map(({ id, file }) => (
                    <span
                      key={id}
                      className="inline-flex items-center gap-1.5 rounded-md border border-border bg-background px-2.5 py-1 text-xs text-foreground"
                    >
                      <span className="max-w-[14rem] truncate font-medium">{file.name}</span>
                      <span className="text-muted-foreground tabular-nums">
                        {formatFileSize(file.size, locale)}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleRemoveFile(id)}
                        aria-label={format(t.a11y.removeFile, { name: file.name })}
                        className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors cursor-pointer"
                      >
                        <X className="h-3 w-3" aria-hidden="true" />
                      </button>
                    </span>
                  ))}
                </div>
              </div>
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{t.homePage.startFromFilePrivacy}</span>
              </p>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                data-testid="home-dropzone-browse"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted transition-colors cursor-pointer"
              >
                <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                {t.homePage.startFromFileBrowse}
              </button>
              <button
                type="button"
                data-testid="home-dropzone-clear"
                onClick={handleClear}
                className="inline-flex items-center gap-1 rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground transition-colors cursor-pointer"
              >
                {t.common.clear}
              </button>
            </div>
          </div>

          {sizeError && (
            <p role="alert" className="flex items-center gap-1.5 text-xs text-destructive-ink">
              <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{sizeError}</span>
            </p>
          )}

          {suggestions.groups.length > 0 ? (
            <div
              data-testid="home-file-suggestions"
              className="space-y-4 pt-1 border-t border-border/50"
            >
              <h2 className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">
                {format(t.homePage.suggestedToolsHeading, { count: suggestions.totalMatches })}
              </h2>

              <div className="space-y-4">
                {suggestions.groups.map((group) => {
                  const isExpanded = expandedIntents.has(group.intent);
                  const visibleGroupTools = isExpanded
                    ? group.tools
                    : group.tools.slice(0, MAX_INITIAL_PER_GROUP);
                  const hiddenCount = group.tools.length - visibleGroupTools.length;

                  return (
                    <div
                      key={group.intent}
                      data-testid={`home-intent-group-${group.intent}`}
                      className="space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-xs font-semibold text-foreground">
                          {intentLabels[group.intent]}
                        </h3>
                        {group.tools.length > MAX_INITIAL_PER_GROUP && (
                          <button
                            type="button"
                            onClick={() => toggleExpanded(group.intent)}
                            className="text-xs text-primary-ink hover:underline cursor-pointer"
                          >
                            {isExpanded
                              ? t.common.showLess
                              : format(t.common.showMore, { count: hiddenCount })}
                          </button>
                        )}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                        {visibleGroupTools.map((tool) => {
                          const IconComponent =
                            (ICON_MAP[tool.icon] as React.ComponentType<{ className?: string }>) ??
                            FileImage;
                          const section = toolSection(tool);
                          const sectionColor = SECTION_COLOR_MAP[section] ?? "#6B7280";

                          return (
                            <button
                              key={tool.id}
                              type="button"
                              data-testid={`home-suggestion-${tool.id}`}
                              onClick={() => handlePickTool(tool, group.intent)}
                              className="flex items-start gap-2.5 rounded-lg border border-border/70 bg-card p-2.5 text-start transition-all hover:border-border hover:bg-muted/40 hover:shadow-xs cursor-pointer"
                            >
                              <span
                                className="rounded-md p-1.5 shrink-0 mt-0.5"
                                style={{
                                  backgroundColor: `${sectionColor}15`,
                                  color: sectionColor,
                                }}
                              >
                                <IconComponent className="h-4 w-4" aria-hidden="true" />
                              </span>
                              <span className="min-w-0 flex-1">
                                <span className="flex items-center gap-1.5">
                                  <span className="text-sm font-medium text-foreground truncate">
                                    {getToolName(t, tool.id, tool.name)}
                                  </span>
                                  {tool.experimental && (
                                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-primary/15 text-primary-ink font-medium shrink-0">
                                      {t.common.experimental}
                                    </span>
                                  )}
                                </span>
                                <span className="block text-xs text-muted-foreground line-clamp-1 mt-0.5">
                                  {getToolDescription(t, tool.id, tool.description)}
                                </span>
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            settingsLoaded && (
              <div
                data-testid="home-suggestions-empty"
                className="flex items-start gap-2 rounded-lg border border-border/60 bg-muted/30 p-3 text-sm text-muted-foreground text-start"
              >
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span>
                  {selectedFiles.length > 1 && suggestions.hasMixedTypes
                    ? t.homePage.noSingleToolForMixedFiles
                    : t.homePage.noToolsForFile}
                </span>
              </div>
            )
          )}
        </div>
      )}

      {selectedFiles.length === 0 && sizeError && (
        <p role="alert" className="mt-3 flex items-center gap-1.5 text-xs text-destructive-ink">
          <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{sizeError}</span>
        </p>
      )}
    </section>
  );
}
