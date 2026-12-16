import { create } from "zustand";
import { hexToRgba, useEditorStore } from "@/stores/editor-store";
import type { CanvasObject, ToolType } from "@/types/editor";

export type AnnotateToolMode =
  | "arrow"
  | "rect"
  | "ellipse"
  | "line"
  | "text"
  | "draw"
  | "highlight"
  | "blur"
  | "select";

export type AnnotateFillMode = "outline" | "tint" | "solid";
export type AnnotateOutputFormat = "auto" | "png" | "jpeg" | "webp" | "avif" | "tiff";

export const ANNOTATE_COLOR_SWATCHES = [
  "#EF4444",
  "#F97316",
  "#FACC15",
  "#22C55E",
  "#3B82F6",
  "#A855F7",
  "#FFFFFF",
  "#000000",
] as const;

const TOOL_MAP: Record<AnnotateToolMode, ToolType> = {
  arrow: "shape-arrow",
  rect: "shape-rect",
  ellipse: "shape-ellipse",
  line: "shape-line",
  text: "text",
  draw: "brush",
  highlight: "brush",
  blur: "blur-brush",
  select: "move",
};

interface SavedAnnotationEntry {
  imageSrc: string;
  objects: CanvasObject[];
}

interface AnnotateState {
  tool: AnnotateToolMode;
  color: string;
  fillMode: AnnotateFillMode;
  strokeWidth: number;
  fontSize: number;
  blurSize: number;
  blurStrength: number;
  outputFormat: AnnotateOutputFormat;
  quality: number;
  hasAnnotations: boolean;
  hasSelection: boolean;
  canUndo: boolean;
  canRedo: boolean;
  fitTrigger: number;
  savedByEntry: Record<string, SavedAnnotationEntry>;
  setTool: (tool: AnnotateToolMode) => void;
  setColor: (color: string) => void;
  setFillMode: (fillMode: AnnotateFillMode) => void;
  setStrokeWidth: (width: number) => void;
  setFontSize: (size: number) => void;
  setBlurSize: (size: number) => void;
  setBlurStrength: (strength: number) => void;
  setOutputFormat: (format: AnnotateOutputFormat) => void;
  setQuality: (quality: number) => void;
  setCanvasMeta: (meta: {
    hasAnnotations: boolean;
    hasSelection: boolean;
    canUndo: boolean;
    canRedo: boolean;
  }) => void;
  requestFit: () => void;
  saveEntryObjects: (entryId: string, imageSrc: string, objects: CanvasObject[]) => void;
  getSavedEntryObjects: (entryId: string, imageSrc: string) => CanvasObject[] | null;
  applyPresetSettings: (settings: Record<string, unknown>) => void;
  syncToEditorStore: () => void;
  resetSession: () => void;
  resetAll: () => void;
}

const DEFAULT_PREFS = {
  tool: "arrow" as AnnotateToolMode,
  color: "#EF4444",
  fillMode: "outline" as AnnotateFillMode,
  strokeWidth: 4,
  fontSize: 28,
  blurSize: 36,
  blurStrength: 75,
  outputFormat: "auto" as AnnotateOutputFormat,
  quality: 95,
};

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

function cloneObjectsForSnapshot(objects: CanvasObject[]): CanvasObject[] {
  return objects.map((obj) => {
    const attrs = { ...(obj.attrs as unknown as Record<string, unknown>) };
    if ("image" in attrs) {
      delete attrs.image;
    }
    if ("points" in attrs && Array.isArray(attrs.points)) {
      attrs.points = [...attrs.points];
    }
    if ("dash" in attrs && Array.isArray(attrs.dash)) {
      attrs.dash = [...attrs.dash];
    }
    return {
      ...obj,
      attrs,
    } as unknown as CanvasObject;
  });
}

function editorShapeFillFor(color: string, fillMode: AnnotateFillMode): string | null {
  return fillMode === "outline" ? null : color;
}

function editorFillOpacityFor(fillMode: AnnotateFillMode): number {
  return fillMode === "tint" ? 0.25 : 1;
}

function objectShapeFillFor(color: string, fillMode: AnnotateFillMode): string | undefined {
  return fillMode === "outline" ? undefined : hexToRgba(color, editorFillOpacityFor(fillMode));
}

function applyStateToEditorStore(
  state: Pick<
    AnnotateState,
    "tool" | "color" | "fillMode" | "strokeWidth" | "blurSize" | "blurStrength"
  >,
): void {
  const editorTool = TOOL_MAP[state.tool];
  const brushSize =
    state.tool === "blur"
      ? state.blurSize
      : state.tool === "highlight"
        ? Math.max(16, state.strokeWidth * 4)
        : state.strokeWidth;

  useEditorStore.setState({
    activeTool: editorTool,
    shapeStroke: state.color,
    shapeStrokeOpacity: 1,
    shapeStrokeWidth: state.strokeWidth,
    shapeStrokeDash: "solid",
    shapeCornerRadius: 0,
    shapeFill: editorShapeFillFor(state.color, state.fillMode),
    shapeFillOpacity: editorFillOpacityFor(state.fillMode),
    foregroundColor: state.color,
    brushSize,
    brushOpacity: state.tool === "highlight" ? 0.35 : 1,
    brushHardness: 1,
    brushFlow: 1,
    pixelBrushStrength: state.blurStrength,
  });
}

function updateSelectedObjects(
  updater: (obj: CanvasObject) => Record<string, unknown> | null,
): void {
  const { selectedObjectIds, objects, updateObject } = useEditorStore.getState();
  if (selectedObjectIds.length === 0) return;
  const selected = new Set(selectedObjectIds);
  for (const obj of objects) {
    if (!selected.has(obj.id)) continue;
    const patch = updater(obj);
    if (patch) updateObject(obj.id, patch);
  }
}

export function resetEditorStoreAfterAnnotate(): void {
  useEditorStore.setState({
    sourceImageUrl: null,
    sourceImageSize: null,
    canvasSize: { width: 1920, height: 1080 },
    zoom: 1,
    panOffset: { x: 0, y: 0 },
    objects: [],
    selectedObjectIds: [],
    selection: null,
    activeTool: "move",
    previousTool: null,
    editingTextId: null,
    shapeFill: "#E07832",
    shapeFillOpacity: 1,
    shapeStroke: "#000000",
    shapeStrokeOpacity: 1,
    shapeStrokeWidth: 2,
    foregroundColor: "#000000",
    brushSize: 10,
    brushOpacity: 1,
    pixelBrushStrength: 50,
    isDirty: false,
  });
  useEditorStore.temporal.getState().clear();
}

export const useAnnotateStore = create<AnnotateState>((set, get) => ({
  ...DEFAULT_PREFS,
  hasAnnotations: false,
  hasSelection: false,
  canUndo: false,
  canRedo: false,
  fitTrigger: 0,
  savedByEntry: {},

  setTool: (tool) => {
    set({ tool });
    applyStateToEditorStore({ ...get(), tool });
  },

  setColor: (color) => {
    const fillMode = get().fillMode;
    set({ color });
    applyStateToEditorStore({ ...get(), color });
    updateSelectedObjects((obj) => {
      if (obj.type === "text") return { fill: color };
      if (obj.type === "arrow") return { stroke: color, fill: color };
      if (obj.type === "line") return { stroke: color };
      if (obj.type === "rect" || obj.type === "ellipse") {
        return {
          stroke: color,
          ...(fillMode !== "outline" ? { fill: objectShapeFillFor(color, fillMode) } : {}),
        };
      }
      return null;
    });
  },

  setFillMode: (fillMode) => {
    const color = get().color;
    set({ fillMode });
    applyStateToEditorStore({ ...get(), fillMode });
    updateSelectedObjects((obj) => {
      if (obj.type !== "rect" && obj.type !== "ellipse") return null;
      return {
        fill: objectShapeFillFor(color, fillMode),
        opacity: 1,
      };
    });
  },

  setStrokeWidth: (width) => {
    const strokeWidth = clamp(Math.round(width), 1, 30);
    set({ strokeWidth });
    applyStateToEditorStore({ ...get(), strokeWidth });
    updateSelectedObjects((obj) => {
      if (obj.type === "arrow") {
        return {
          strokeWidth,
          pointerLength: Math.max(15, strokeWidth * 3),
          pointerWidth: Math.max(12, Math.round(strokeWidth * 2.4)),
        };
      }
      if (obj.type === "rect" || obj.type === "ellipse" || obj.type === "line") {
        return { strokeWidth };
      }
      return null;
    });
  },

  setFontSize: (size) => {
    const fontSize = clamp(Math.round(size), 10, 120);
    set({ fontSize });
    updateSelectedObjects((obj) => (obj.type === "text" ? { fontSize } : null));
  },

  setBlurSize: (size) => {
    const blurSize = clamp(Math.round(size), 8, 120);
    set({ blurSize });
    applyStateToEditorStore({ ...get(), blurSize });
  },

  setBlurStrength: (strength) => {
    const blurStrength = clamp(Math.round(strength), 10, 100);
    set({ blurStrength });
    applyStateToEditorStore({ ...get(), blurStrength });
  },

  setOutputFormat: (outputFormat) => set({ outputFormat }),
  setQuality: (quality) => set({ quality: clamp(Math.round(quality), 1, 100) }),

  setCanvasMeta: (meta) => set(meta),

  requestFit: () => set((s) => ({ fitTrigger: s.fitTrigger + 1 })),

  saveEntryObjects: (entryId, imageSrc, objects) => {
    if (!entryId) return;
    set((state) => {
      const next = { ...state.savedByEntry };
      if (objects.length === 0) {
        delete next[entryId];
      } else {
        next[entryId] = {
          imageSrc,
          objects: cloneObjectsForSnapshot(objects),
        };
      }
      return { savedByEntry: next };
    });
  },

  getSavedEntryObjects: (entryId, imageSrc) => {
    const entry = get().savedByEntry[entryId];
    if (!entry || entry.imageSrc !== imageSrc) return null;
    return cloneObjectsForSnapshot(entry.objects);
  },

  applyPresetSettings: (settings) => {
    const cur = get();
    const color =
      typeof settings.color === "string" && /^#[0-9a-fA-F]{6}$/.test(settings.color)
        ? settings.color
        : cur.color;
    const fillMode =
      settings.fillMode === "outline" ||
      settings.fillMode === "tint" ||
      settings.fillMode === "solid"
        ? settings.fillMode
        : cur.fillMode;
    const strokeWidth =
      typeof settings.strokeWidth === "number"
        ? clamp(settings.strokeWidth, 1, 30)
        : cur.strokeWidth;
    const fontSize =
      typeof settings.fontSize === "number" ? clamp(settings.fontSize, 10, 120) : cur.fontSize;
    const blurSize =
      typeof settings.blurSize === "number" ? clamp(settings.blurSize, 8, 120) : cur.blurSize;
    const blurStrength =
      typeof settings.blurStrength === "number"
        ? clamp(settings.blurStrength, 10, 100)
        : cur.blurStrength;
    const outputFormat =
      settings.format === "auto" ||
      settings.format === "png" ||
      settings.format === "jpeg" ||
      settings.format === "webp" ||
      settings.format === "avif" ||
      settings.format === "tiff"
        ? settings.format
        : cur.outputFormat;
    const quality =
      typeof settings.quality === "number" ? clamp(settings.quality, 1, 100) : cur.quality;

    set({ color, fillMode, strokeWidth, fontSize, blurSize, blurStrength, outputFormat, quality });
    applyStateToEditorStore({ ...get(), color, fillMode, strokeWidth, blurSize, blurStrength });
  },

  syncToEditorStore: () => {
    applyStateToEditorStore(get());
  },

  resetSession: () =>
    set({
      hasAnnotations: false,
      hasSelection: false,
      canUndo: false,
      canRedo: false,
      savedByEntry: {},
    }),

  resetAll: () =>
    set({
      ...DEFAULT_PREFS,
      hasAnnotations: false,
      hasSelection: false,
      canUndo: false,
      canRedo: false,
      fitTrigger: 0,
      savedByEntry: {},
    }),
}));
