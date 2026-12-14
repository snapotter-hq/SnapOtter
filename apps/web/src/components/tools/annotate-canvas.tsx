import {
  ArrowUpRight,
  Circle,
  Droplets,
  Highlighter,
  Maximize,
  Minus,
  MousePointer2,
  Pencil,
  Redo2,
  Square,
  Trash2,
  Type,
  Undo2,
} from "lucide-react";
import { useEffect, useRef } from "react";
import { EditorCanvas } from "@/components/editor/editor-canvas";
import { useTranslation } from "@/contexts/i18n-context";
import { cn } from "@/lib/utils";
import {
  type AnnotateToolMode,
  resetEditorStoreAfterAnnotate,
  useAnnotateStore,
} from "@/stores/annotate-store";
import {
  cancelPendingRebakes,
  redoEditor,
  undoEditor,
  useEditorStore,
} from "@/stores/editor-store";

interface AnnotateCanvasProps {
  entryId: string;
  imageSrc: string;
  naturalWidth?: number | null;
  naturalHeight?: number | null;
}

const TOOL_ITEMS: ReadonlyArray<{
  id: AnnotateToolMode;
  labelKey: AnnotateToolMode;
  shortcut: string;
  Icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: "arrow", labelKey: "arrow", shortcut: "A", Icon: ArrowUpRight },
  { id: "rect", labelKey: "rect", shortcut: "R", Icon: Square },
  { id: "ellipse", labelKey: "ellipse", shortcut: "O", Icon: Circle },
  { id: "line", labelKey: "line", shortcut: "L", Icon: Minus },
  { id: "text", labelKey: "text", shortcut: "T", Icon: Type },
  { id: "draw", labelKey: "draw", shortcut: "D", Icon: Pencil },
  { id: "highlight", labelKey: "highlight", shortcut: "H", Icon: Highlighter },
  { id: "blur", labelKey: "blur", shortcut: "B", Icon: Droplets },
  { id: "select", labelKey: "select", shortcut: "V", Icon: MousePointer2 },
];

const SHORTCUT_TO_TOOL: Record<string, AnnotateToolMode> = {
  a: "arrow",
  r: "rect",
  o: "ellipse",
  e: "ellipse",
  l: "line",
  t: "text",
  d: "draw",
  h: "highlight",
  b: "blur",
  v: "select",
};

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (target.isContentEditable) return true;
  return Boolean(target.closest('[role="dialog"]'));
}

export function AnnotateCanvas({
  entryId,
  imageSrc,
  naturalWidth,
  naturalHeight,
}: AnnotateCanvasProps) {
  const { t } = useTranslation();
  const ts = t.toolSettings.annotate;

  const tool = useAnnotateStore((s) => s.tool);
  const fontSize = useAnnotateStore((s) => s.fontSize);
  const fitTrigger = useAnnotateStore((s) => s.fitTrigger);
  const hasAnnotations = useAnnotateStore((s) => s.hasAnnotations);
  const hasSelection = useAnnotateStore((s) => s.hasSelection);
  const canUndo = useAnnotateStore((s) => s.canUndo);
  const canRedo = useAnnotateStore((s) => s.canRedo);
  const setTool = useAnnotateStore((s) => s.setTool);
  const requestFit = useAnnotateStore((s) => s.requestFit);

  const hydratedDocRef = useRef<{ entryId: string; imageSrc: string } | null>(null);

  // Sync live Konva object/selection/history state back into useAnnotateStore and
  // keep a per-entry snapshot so Undo / file switching restores placed annotations.
  useEffect(() => {
    const syncMeta = () => {
      const editor = useEditorStore.getState();
      const temporal = useEditorStore.temporal.getState();
      const currentDoc = hydratedDocRef.current;

      useAnnotateStore.getState().setCanvasMeta({
        hasAnnotations: editor.objects.length > 0,
        hasSelection: editor.selectedObjectIds.length > 0,
        canUndo: temporal.pastStates.length > 0,
        canRedo: temporal.futureStates.length > 0,
      });

      if (currentDoc && editor.sourceImageUrl === currentDoc.imageSrc) {
        useAnnotateStore
          .getState()
          .saveEntryObjects(currentDoc.entryId, currentDoc.imageSrc, editor.objects);
      }
    };

    const unsubStore = useEditorStore.subscribe(syncMeta);
    const unsubTemporal = useEditorStore.temporal.subscribe(syncMeta);
    return () => {
      unsubStore();
      unsubTemporal();
    };
  }, []);

  // Load the image into EditorStore and restore any annotations saved for this entry.
  useEffect(() => {
    let cancelled = false;
    hydratedDocRef.current = null;
    cancelPendingRebakes();

    const applyLoadedDocument = (width: number, height: number) => {
      if (cancelled) return;
      const annotateState = useAnnotateStore.getState();
      useEditorStore.getState().loadImage(imageSrc, width, height);
      const restored = annotateState.getSavedEntryObjects(entryId, imageSrc);
      if (restored && restored.length > 0) {
        useEditorStore.setState({ objects: restored, selectedObjectIds: [], isDirty: true });
      }
      useEditorStore.temporal.getState().clear();
      annotateState.syncToEditorStore();
      hydratedDocRef.current = { entryId, imageSrc };

      const editor = useEditorStore.getState();
      const temporal = useEditorStore.temporal.getState();
      annotateState.setCanvasMeta({
        hasAnnotations: editor.objects.length > 0,
        hasSelection: editor.selectedObjectIds.length > 0,
        canUndo: temporal.pastStates.length > 0,
        canRedo: temporal.futureStates.length > 0,
      });
    };

    if (naturalWidth && naturalHeight) {
      applyLoadedDocument(naturalWidth, naturalHeight);
      return () => {
        cancelled = true;
      };
    }

    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      applyLoadedDocument(img.naturalWidth || 800, img.naturalHeight || 600);
    };
    img.onerror = () => {
      applyLoadedDocument(800, 600);
    };
    img.src = imageSrc;

    return () => {
      cancelled = true;
    };
  }, [entryId, imageSrc, naturalWidth, naturalHeight]);

  // Clear temporary EditorStore document on unmount without touching savedByEntry.
  useEffect(() => {
    return () => {
      hydratedDocRef.current = null;
      cancelPendingRebakes();
      resetEditorStoreAfterAnnotate();
    };
  }, []);

  // Annotation shortcuts (Undo/Redo, Delete selected, tool switches).
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isEditableTarget(e.target)) return;

      const mod = e.metaKey || e.ctrlKey;
      const lower = e.key.toLowerCase();

      if (mod && lower === "z") {
        e.preventDefault();
        if (e.shiftKey) void redoEditor();
        else void undoEditor();
        return;
      }
      if (e.ctrlKey && !e.metaKey && lower === "y") {
        e.preventDefault();
        void redoEditor();
        return;
      }
      if (e.key === "Delete" || e.key === "Backspace") {
        const selected = useEditorStore.getState().selectedObjectIds;
        if (selected.length > 0) {
          e.preventDefault();
          useEditorStore.getState().removeObjects(selected);
        }
        return;
      }
      if (!mod && !e.altKey) {
        const nextTool = SHORTCUT_TO_TOOL[lower];
        if (nextTool) {
          e.preventDefault();
          useAnnotateStore.getState().setTool(nextTool);
        }
      }
    };

    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  const handleDeleteSelected = () => {
    const selected = useEditorStore.getState().selectedObjectIds;
    if (selected.length > 0) {
      useEditorStore.getState().removeObjects(selected);
    }
  };

  const handleClearAll = () => {
    const ids = useEditorStore.getState().objects.map((o) => o.id);
    if (ids.length > 0) {
      useEditorStore.getState().removeObjects(ids);
    }
  };

  return (
    <div
      data-testid="annotate-workspace"
      className="flex flex-col w-full h-full min-h-0 min-w-0 rounded-lg border border-border overflow-hidden bg-background"
    >
      <div
        role="toolbar"
        aria-label={ts.canvasToolbarLabel}
        className="flex items-center gap-1 flex-wrap px-2 py-1.5 border-b border-border bg-muted/40 shrink-0"
      >
        <div className="flex items-center gap-1 flex-wrap">
          {TOOL_ITEMS.map(({ id, labelKey, shortcut, Icon }) => {
            const label = ts[labelKey];
            const active = tool === id;
            return (
              <button
                key={id}
                type="button"
                data-testid={`annotate-tool-${id}`}
                aria-label={label}
                aria-pressed={active}
                title={`${label} (${shortcut})`}
                onClick={() => setTool(id)}
                className={cn(
                  "inline-flex items-center gap-1.5 px-2 py-1.5 rounded-md text-xs font-medium transition-colors",
                  active
                    ? "bg-primary text-primary-foreground shadow-xs"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span className="hidden sm:inline">{label}</span>
              </button>
            );
          })}
        </div>

        <div className="ms-auto flex items-center gap-1 ps-2 border-s border-border">
          <button
            type="button"
            data-testid="annotate-undo"
            disabled={!canUndo}
            onClick={() => void undoEditor()}
            title={ts.undo}
            aria-label={ts.undo}
            className="p-1.5 rounded-md text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40 disabled:pointer-events-none transition-colors"
          >
            <Undo2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            data-testid="annotate-redo"
            disabled={!canRedo}
            onClick={() => void redoEditor()}
            title={ts.redo}
            aria-label={ts.redo}
            className="p-1.5 rounded-md text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40 disabled:pointer-events-none transition-colors"
          >
            <Redo2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            data-testid="annotate-delete"
            disabled={!hasSelection}
            onClick={handleDeleteSelected}
            title={ts.deleteSelected}
            aria-label={ts.deleteSelected}
            className="p-1.5 rounded-md text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40 disabled:pointer-events-none transition-colors"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            data-testid="annotate-clear"
            disabled={!hasAnnotations}
            onClick={handleClearAll}
            title={ts.clearAll}
            className="px-2 py-1 rounded-md text-xs text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40 disabled:pointer-events-none transition-colors"
          >
            {ts.clearAll}
          </button>
          <button
            type="button"
            data-testid="annotate-fit"
            onClick={requestFit}
            title={ts.fitToScreen}
            aria-label={ts.fitToScreen}
            className="p-1.5 rounded-md text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
          >
            <Maximize className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* `flex` keeps EditorCanvas filling available height inside Konva wrapper (#258). */}
      <div className="relative flex flex-1 min-h-0 overflow-hidden bg-muted/30">
        <EditorCanvas disableContextMenu defaultTextFontSize={fontSize} fitTrigger={fitTrigger} />
      </div>
    </div>
  );
}
