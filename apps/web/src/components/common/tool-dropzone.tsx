import type { Tool } from "@snapotter/shared";
import { Cloud, FileImage, FolderOpen } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import { useTranslation } from "@/contexts/i18n-context";
import { useAuth } from "@/hooks/use-auth";
import { apiListRemoteSources, type RemoteSource } from "@/lib/api";
import { toolAcceptsCameraPhotos } from "@/lib/camera-capture";
import { format } from "@/lib/format";
import { ICON_MAP } from "@/lib/icon-map";
import { MULTI_FILE_TOOLS } from "@/lib/tool-display-modes";
import { getToolDescription, getToolName } from "@/lib/tool-i18n";
import { Dropzone } from "./dropzone";
import { RemoteSourceModal } from "./remote-source-modal";

interface ToolDropzoneProps {
  tool: Tool;
  accept?: string;
  fileFilter?: (file: File) => boolean;
  multiple?: boolean;
  enablePaste?: boolean;
  onFiles: (files: File[]) => void;
  onUrlImport?: (file: File) => boolean | undefined;
  bulkModalOpen?: boolean;
  onBulkModalOpenChange?: (open: boolean) => void;
  /** The tool's AI bundle finished installing on this page; say it's ready for a file. */
  justInstalled?: boolean;
}

const FORMATS_LIMIT = 8;

export function formatToolAcceptedInputs(
  inputs: readonly string[] | undefined,
  andMoreLabel: string,
): string | null {
  if (!inputs || inputs.length === 0) return null;
  const formatted = inputs.map((ext) => ext.replace(/^\./, "").toUpperCase());
  if (formatted.length <= FORMATS_LIMIT) {
    return formatted.join(", ");
  }
  const visible = formatted.slice(0, FORMATS_LIMIT).join(", ");
  return `${visible} ${format(andMoreLabel, { count: formatted.length - FORMATS_LIMIT })}`;
}

/** The complete accepted-format list, for the hint's "and N more" disclosure. */
export function formatToolAcceptedInputsFull(inputs: readonly string[] | undefined): string | null {
  if (!inputs || inputs.length === 0) return null;
  return inputs.map((ext) => ext.replace(/^\./, "").toUpperCase()).join(", ");
}

/** Remote sources are operator config, fixed for the server's lifetime, so one
 * successful answer serves every tool page in the session. */
let cachedRemoteSources: RemoteSource[] | null = null;

export function resetRemoteSourcesCache(): void {
  cachedRemoteSources = null;
}

function useRemoteSources(): RemoteSource[] {
  const [sources, setSources] = useState<RemoteSource[]>(cachedRemoteSources ?? []);
  useEffect(() => {
    if (cachedRemoteSources) return;
    let cancelled = false;
    void apiListRemoteSources().then((list) => {
      if (list.length > 0) cachedRemoteSources = list;
      if (!cancelled) setSources(list);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  return sources;
}

/** Whether a remote file name passes the tool's accept rules, by extension. */
export function remoteNameFilter(
  acceptedInputs: readonly string[] | undefined,
  fileFilter?: (file: File) => boolean,
): (name: string) => boolean {
  if (fileFilter) return (name) => fileFilter(new File([], name));
  if (!acceptedInputs || acceptedInputs.length === 0) return () => true;
  const exts = new Set(acceptedInputs.map((ext) => ext.replace(/^\./, "").toLowerCase()));
  return (name) => {
    const dot = name.lastIndexOf(".");
    return dot > 0 && exts.has(name.slice(dot + 1).toLowerCase());
  };
}

export function ToolDropzone({
  tool,
  accept,
  fileFilter,
  multiple,
  enablePaste = false,
  onFiles,
  onUrlImport,
  bulkModalOpen,
  onBulkModalOpenChange,
  justInstalled = false,
}: ToolDropzoneProps) {
  const { t } = useTranslation();
  const { libraryEnabled } = useAuth();
  const remoteSources = useRemoteSources();
  const [remoteOpen, setRemoteOpen] = useState(false);
  const closeRemote = useCallback(() => setRemoteOpen(false), []);

  const IconComponent =
    (ICON_MAP[tool.icon] as React.ComponentType<{ className?: string }>) ?? FileImage;

  const isMultiFile = MULTI_FILE_TOOLS.has(tool.id);
  const resolvedMultiple = multiple ?? isMultiFile;

  const formatsDisplay = useMemo(
    () => formatToolAcceptedInputs(tool.acceptedInputs, t.toolPage.andMore),
    [tool.acceptedInputs, t.toolPage.andMore],
  );
  const formatsFull = useMemo(
    () => formatToolAcceptedInputsFull(tool.acceptedInputs),
    [tool.acceptedInputs],
  );
  const formatsMore = useMemo(
    () =>
      tool.acceptedInputs && tool.acceptedInputs.length > FORMATS_LIMIT
        ? format(t.toolPage.andMore, { count: tool.acceptedInputs.length - FORMATS_LIMIT })
        : undefined,
    [tool.acceptedInputs, t.toolPage.andMore],
  );
  const acceptsRemoteName = useMemo(
    () => remoteNameFilter(tool.acceptedInputs, fileFilter),
    [tool.acceptedInputs, fileFilter],
  );

  return (
    <div className="flex flex-col items-center gap-6 w-full max-w-lg px-4 py-8">
      {/* Tool branding */}
      <div className="flex flex-col items-center gap-3 text-center">
        <div className="p-3 rounded-xl bg-primary/10">
          <IconComponent className="h-8 w-8 text-primary" />
        </div>
        <h1 className="text-xl font-semibold text-foreground">
          {getToolName(t, tool.id, tool.name)}
        </h1>
        <p className="text-sm text-muted-foreground max-w-sm">
          {getToolDescription(t, tool.id, tool.description)}
        </p>
      </div>

      {justInstalled && (
        <p
          role="status"
          className="w-full rounded-lg border border-border bg-background px-4 py-2 text-center text-sm font-medium text-foreground"
        >
          {format(t.toolPage.installedReady, { tool: getToolName(t, tool.id, tool.name) })}
        </p>
      )}

      {/* Dropzone */}
      <Dropzone
        onFiles={onFiles}
        onUrlImport={onUrlImport}
        accept={accept}
        multiple={resolvedMultiple}
        fileFilter={fileFilter}
        acceptDescription={formatsDisplay ?? undefined}
        fullAcceptDescription={formatsFull ?? undefined}
        acceptDescriptionMore={formatsMore}
        resetKey={tool.id}
        cameraCapture={toolAcceptsCameraPhotos(tool.acceptedInputs)}
        enablePaste={enablePaste}
        bulkModalOpen={bulkModalOpen}
        onBulkModalOpenChange={onBulkModalOpenChange}
      />

      {/* Import from library or a configured remote store */}
      {(libraryEnabled || remoteSources.length > 0) && (
        <div className="flex flex-wrap items-center justify-center gap-x-6 gap-y-2">
          {libraryEnabled && (
            <Link
              to="/files"
              state={{ selectForTool: tool.id, filterModality: tool.modality }}
              className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground transition-colors"
            >
              <FolderOpen className="h-4 w-4" />
              {t.toolPage.importFromFiles}
            </Link>
          )}
          {remoteSources.length > 0 && (
            <button
              type="button"
              onClick={() => setRemoteOpen(true)}
              className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground transition-colors"
            >
              <Cloud className="h-4 w-4" />
              {t.toolPage.importFromRemote}
            </button>
          )}
        </div>
      )}
      <RemoteSourceModal
        open={remoteOpen}
        sources={remoteSources}
        multiple={resolvedMultiple}
        acceptsName={acceptsRemoteName}
        onClose={closeRemote}
        onImport={onFiles}
      />
    </div>
  );
}
