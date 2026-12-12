import type { Tool } from "@snapotter/shared";
import { FileImage, FolderOpen } from "lucide-react";
import { useMemo } from "react";
import { Link } from "react-router";
import { useTranslation } from "@/contexts/i18n-context";
import { useAuth } from "@/hooks/use-auth";
import { toolAcceptsCameraPhotos } from "@/lib/camera-capture";
import { format } from "@/lib/format";
import { ICON_MAP } from "@/lib/icon-map";
import { MULTI_FILE_TOOLS } from "@/lib/tool-display-modes";
import { getToolDescription, getToolName } from "@/lib/tool-i18n";
import { Dropzone } from "./dropzone";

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

      {/* Import from library */}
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
    </div>
  );
}
