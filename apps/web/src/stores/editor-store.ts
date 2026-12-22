// apps/web/src/stores/editor-store.ts

import { ANALYTICS_EVENTS, SafeError } from "@snapotter/shared";
import { temporal } from "zundo";
import { create } from "zustand";
import {
  type CurvePoint,
  type CurvesState,
  defaultCurvesState,
  defaultLevelsState,
  IDENTITY_CURVE,
  type LevelsState,
  type LevelsValues,
  type ToneChannel,
} from "@/components/editor/adjustment-lut";
import { currentTranslations } from "@/lib/current-translations";
import { format } from "@/lib/format";
import { withAnalytics } from "@/lib/lazy-analytics";
import { generateId } from "@/lib/utils";
import type {
  AdjustmentValues,
  CanvasObject,
  EditorLayer,
  EditorState,
  EraserMode,
  FilterConfig,
  HistoryAction,
  SelectionMode,
  StrokeDashStyle,
  ToolType,
} from "@/types/editor";

export function hexToRgba(hex: string, opacity: number): string {
  const r = Number.parseInt(hex.slice(1, 3), 16);
  const g = Number.parseInt(hex.slice(3, 5), 16);
  const b = Number.parseInt(hex.slice(5, 7), 16);
  return `rgba(${r}, ${g}, ${b}, ${opacity})`;
}

// The one form an <input type="color"> can hold, so the only fill the store paints.
// Everything else is refused up front rather than handed to the canvas, which paints
// black for a fillStyle it can't parse and says nothing.
export function isHexColor(value: string): boolean {
  return /^#[0-9a-f]{6}$/i.test(value);
}

const INVALID_FILL_MESSAGE = "Canvas background must be a #rrggbb color";

export function dashStyleToArray(
  style: StrokeDashStyle,
  strokeWidth: number,
): number[] | undefined {
  switch (style) {
    case "dashed":
      return [strokeWidth * 4, strokeWidth * 2];
    case "dotted":
      return [strokeWidth, strokeWidth * 2];
    default:
      return undefined;
  }
}

// Helpers for objects that use points arrays (line, arrow) vs positioned objects
function hasPointsArray(obj: CanvasObject): obj is CanvasObject & { attrs: { points: number[] } } {
  return "points" in obj.attrs && Array.isArray((obj.attrs as { points: number[] }).points);
}

function isCenterBased(obj: CanvasObject): boolean {
  return obj.type === "ellipse" || obj.type === "polygon" || obj.type === "star";
}

type RasterTransform = "rot90" | "rot180" | "rot270" | "flipH" | "flipV";

const SOURCE_RELOAD_TIMEOUT_MS = 30_000;

// Counts decodes started, so enqueueRebake can tell a job that finished without
// waiting on anything from one that is still in flight.
let decodesStarted = 0;

// Counts rebakes that committed, so an undo queued behind one can tell whether the
// step it was meant to undo ever landed.
let rebakesCommitted = 0;

// Counts document replacements or out-of-queue canvas/source changes (loadImage,
// File > Close, project load, autosave restore, direct setState, or an async open/paste
// started in EditorPage), so an in-flight rebake and any job queued behind it are
// dropped if the document changed or was being replaced before they ran.
let externalDocumentVersion = 0;
let committingRebake = false;
const activeDecodes = new Set<() => void>();
const decodeFailures = new WeakSet<object>();
let activeCropCancel: (() => void) | null = null;

function rejectDecode(err: unknown): Error {
  const error = err instanceof Error ? err : new Error(String(err));
  decodeFailures.add(error);
  return error;
}

/**
 * Codes for the two rebake failures the user can fix, so the toast can name the
 * fix instead of saying "Something went wrong" (#2117). The rest fall back to
 * the caller's message.
 */
export const EDITOR_TOO_LARGE = "EDITOR_TOO_LARGE";
export const EDITOR_TAINTED = "EDITOR_TAINTED";

/** A rebake refusal that keeps its cause and, when known, a stable code. */
function editorFailure(message: string, code?: string, cause?: unknown): SafeError {
  return new SafeError(message, {
    kind: "operational",
    ...(code ? { code } : {}),
    cause,
  });
}

function isDecodeFailure(err: unknown): boolean {
  return typeof err === "object" && err !== null && decodeFailures.has(err);
}

function isStillInCropTool(state: EditorState): boolean {
  return state.isCropping || (state.isSpaceHeld && state.previousTool === "crop");
}

export function cancelPendingRebakes(): void {
  externalDocumentVersion++;
  rebakeTail = null;
  activeCropCancel = null;
  for (const cancel of activeDecodes) {
    cancel();
  }
  activeDecodes.clear();
  const state = useEditorStore.getState();
  if (state.cropApplying || state.rebaking) {
    useEditorStore.setState({
      rebaking: false,
      cropApplying: false,
      ...(state.cropApplying && !isStillInCropTool(state) ? { cropState: null } : {}),
    });
  }
}

function runInRebakeCommit(apply: () => void): void {
  committingRebake = true;
  try {
    apply();
  } finally {
    committingRebake = false;
  }
}

function commitRebake(apply: () => void): boolean {
  rebakesCommitted++;
  runInRebakeCommit(apply);
  return true;
}

function drawToCanvasDataUrl(
  width: number,
  height: number,
  draw: (ctx: CanvasRenderingContext2D) => void,
): string {
  // A canvas with no pixels also comes back from toDataURL as "data:,", which would
  // read as "too large" below. Say what's actually wrong.
  if (!(width >= 1) || !(height >= 1)) {
    throw editorFailure("Nothing to draw: the canvas would have no pixels", "EDITOR_EMPTY");
  }
  const off = document.createElement("canvas");
  off.width = width;
  off.height = height;
  const ctx = off.getContext("2d");
  if (!ctx) throw editorFailure("2D canvas is unavailable", "EDITOR_CANVAS_UNAVAILABLE");
  draw(ctx);
  let out: string;
  try {
    out = off.toDataURL("image/png");
  } catch (err) {
    // A cross-origin photo without CORS taints the canvas and makes toDataURL
    // throw SecurityError. The user can fix it on the host (#2117).
    if (err instanceof DOMException && err.name === "SecurityError") {
      throw editorFailure("The image host blocks cross-origin access", EDITOR_TAINTED, err);
    }
    throw err;
  }
  // Past the browser's canvas size limit Chromium/WebKit hand back an empty URL
  // instead of throwing, which would blank the image.
  if (out === "data:,") {
    throw editorFailure("Canvas is larger than this browser can draw", EDITOR_TOO_LARGE);
  }
  return out;
}

// Paint a solid `width` x `height` bitmap when a blank document (`sourceImageUrl: null`)
// is resized with a background fill (#2273). Runs synchronously without bumping
// `decodesStarted`, so `enqueueRebake` does not think a decode is in flight.
function renderSolidBitmap(width: number, height: number, fill: string): string {
  if (!isHexColor(fill)) {
    throw new Error(INVALID_FILL_MESSAGE);
  }
  return drawToCanvasDataUrl(width, height, (ctx) => {
    ctx.fillStyle = fill;
    ctx.fillRect(0, 0, width, height);
  });
}

// Draw the source image onto a fresh `width` x `height` canvas and resolve with its
// PNG data URL. Rejects on any failure (the image won't reload, no 2D context, a
// cross-origin image tainting the canvas, a canvas past the browser's size limit) so
// the caller can leave the store untouched. The previous blob URL is never revoked:
// it's captured in undo history (partialize keeps sourceImageUrl), so undo/redo may
// restore it, and revoking would 404 the reload.
function renderSourceBitmap(
  url: string,
  width: number,
  height: number,
  draw: (ctx: CanvasRenderingContext2D, img: HTMLImageElement) => void,
): Promise<string> {
  if (!(width >= 1) || !(height >= 1)) {
    return Promise.reject(
      rejectDecode(
        editorFailure("Nothing to draw: the canvas would have no pixels", "EDITOR_EMPTY"),
      ),
    );
  }
  decodesStarted++;
  return new Promise((resolve, reject) => {
    const img = new Image();
    // Same as the `?url=` loader in editor-page.tsx: without it a cross-origin photo
    // taints the canvas and toDataURL throws. Harmless for blob: and data: sources.
    img.crossOrigin = "anonymous";
    // Rebakes share a queue, so an image that never fires load or error (a hung
    // `?url=` fetch) would block every later rotate, flip, crop and canvas resize
    // until the page reloads. Blob and data URLs settle at once; this bounds the rest.
    const cancel = () => {
      clearTimeout(timer);
      activeDecodes.delete(cancel);
      img.onload = null;
      img.onerror = null;
      reject(rejectDecode(new Error("Rebake cancelled")));
    };
    const timer = setTimeout(() => {
      activeDecodes.delete(cancel);
      img.onload = null;
      img.onerror = null;
      // Stop the request too, or a hung fetch keeps running for a result nobody awaits.
      img.src = "";
      reject(
        rejectDecode(
          editorFailure("Timed out reloading the source image", "EDITOR_SOURCE_TIMEOUT"),
        ),
      );
    }, SOURCE_RELOAD_TIMEOUT_MS);
    img.onerror = () => {
      clearTimeout(timer);
      activeDecodes.delete(cancel);
      reject(
        rejectDecode(
          editorFailure("Could not reload the source image", "EDITOR_SOURCE_UNAVAILABLE"),
        ),
      );
    };
    img.onload = () => {
      clearTimeout(timer);
      activeDecodes.delete(cancel);
      try {
        resolve(drawToCanvasDataUrl(width, height, (ctx) => draw(ctx, img)));
      } catch (err) {
        reject(rejectDecode(err));
      }
    };
    activeDecodes.add(cancel);
    img.src = url;
  });
}

// Rebake the source image bitmap through a transformed offscreen canvas so that
// rotate/flip actually change the pixels (canvas-size + vector objects are
// transformed separately by the caller). `width`/`height` are the pre-transform
// canvas dimensions; the source is scaled to them first so a prior Image Size
// resize is baked in too.
function rebakeSourceRaster(
  url: string,
  width: number,
  height: number,
  transform: RasterTransform,
): Promise<string> {
  const swap = transform === "rot90" || transform === "rot270";
  const cw = swap ? height : width;
  const ch = swap ? width : height;
  return renderSourceBitmap(url, cw, ch, (ctx, img) => {
    switch (transform) {
      case "rot90":
        ctx.translate(cw, 0);
        ctx.rotate(Math.PI / 2);
        break;
      case "rot270":
        ctx.translate(0, ch);
        ctx.rotate(-Math.PI / 2);
        break;
      case "rot180":
        ctx.translate(cw, ch);
        ctx.rotate(Math.PI);
        break;
      case "flipH":
        ctx.translate(cw, 0);
        ctx.scale(-1, 1);
        break;
      case "flipV":
        ctx.translate(0, ch);
        ctx.scale(1, -1);
        break;
    }
    ctx.drawImage(img, 0, 0, width, height);
  });
}

// Rebake the source bitmap onto a canvas of a different size. The image keeps its
// current drawn size (`width` x `height`) and lands at (offsetX, offsetY), so growing
// the canvas adds room and shrinking it crops, never scales. The added room takes
// `fill` when one is given and stays transparent otherwise; the image's own rectangle
// is cleared first, so its transparency survives either way (#2068).
function rebakeSourceIntoCanvas(
  url: string,
  width: number,
  height: number,
  newWidth: number,
  newHeight: number,
  offsetX: number,
  offsetY: number,
  fill?: string,
): Promise<string> {
  // Checked again where the fillStyle assignment lives, so the next caller gets the
  // same refusal instead of a black room.
  if (fill !== undefined && !isHexColor(fill)) {
    return Promise.reject(new Error(INVALID_FILL_MESSAGE));
  }
  return renderSourceBitmap(url, newWidth, newHeight, (ctx, img) => {
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fillRect(0, 0, newWidth, newHeight);
      ctx.clearRect(offsetX, offsetY, width, height);
    }
    ctx.drawImage(img, offsetX, offsetY, width, height);
  });
}

// Rebake the source bitmap down to the crop rectangle. The crop is in canvas
// coordinates, so the bitmap is drawn at canvas size first, as the editor draws it:
// after an Image Size resize the bitmap's own pixels are a different scale (#2070).
function rebakeSourceCrop(
  url: string,
  crop: { x: number; y: number; width: number; height: number },
  canvas: { width: number; height: number },
): Promise<string> {
  return renderSourceBitmap(url, crop.width, crop.height, (ctx, img) =>
    ctx.drawImage(img, -crop.x, -crop.y, canvas.width, canvas.height),
  );
}

// Rebakes run one at a time, each reading the store when it starts. Two quick clicks
// (rotate, rotate) then compose: the second decodes the first one's result at the
// size the first left behind, where running both from the same bitmap would draw the
// original through the wrong dimensions. An idle queue starts the job immediately, so
// a lone rebake behaves exactly as if there were no queue. A job that never starts a
// decode (no source image, or an undo) has finished by the time it returns, so it
// leaves the queue idle and the next call in the same tick still runs at once. A
// failed job doesn't block the next. The promise handed back is a separate one from
// the queue's own, so a caller that ignores a rejection still gets an
// unhandled-rejection report.
let rebakeTail: Promise<void> | null = null;
function enqueueRebake<T>(job: (versionAtCall: number) => Promise<T>): Promise<T> {
  const versionAtCall = externalDocumentVersion;
  const decodesBefore = decodesStarted;
  const run = (rebakeTail ? rebakeTail.then(() => job(versionAtCall)) : job(versionAtCall)).catch(
    (err: unknown) => {
      if (externalDocumentVersion !== versionAtCall && isDecodeFailure(err)) {
        return false as T;
      }
      throw err;
    },
  );
  if (!rebakeTail && decodesStarted === decodesBefore) return run;
  let tail!: Promise<void>;
  const settled = run.finally(() => {
    if (rebakeTail === tail) {
      rebakeTail = null;
      if (useEditorStore.getState().rebaking) {
        useEditorStore.setState({ rebaking: false });
      }
    }
  });
  tail = settled.then(
    () => undefined,
    () => undefined,
  );
  rebakeTail = tail;
  if (!useEditorStore.getState().rebaking) {
    useEditorStore.setState({ rebaking: true });
  }
  return settled;
}

// Extended store state with additional fields/methods not yet in the shared interface
interface EditorStateExtensions {
  commitHistory: (action: HistoryAction) => void;
  batchNudge: (objectIds: string[], dx: number, dy: number) => void;
  updateLayerThumbnail: (layerId: string, thumbnailDataUrl: string) => void;
  // Levels / Curves tone adjustments (applied to the source image as LUTs)
  levels: LevelsState;
  curves: CurvesState;
  setLevels: (channel: ToneChannel, values: Partial<LevelsValues>) => void;
  setCurves: (channel: ToneChannel, points: CurvePoint[]) => void;
  resetLevels: () => void;
  resetCurves: () => void;
  resetAllAdjustments: () => void;
}

const DEFAULT_CANVAS_SIZE = { width: 1920, height: 1080 };
const DEFAULT_LAYER_ID = "layer-1";
const MAX_RECENT_COLORS = 12;
const MIN_ZOOM = 0.01;
const MAX_ZOOM = 64;
const MAX_BRUSH_SIZE = 500;
const MAX_HISTORY = 50;

const DEFAULT_ADJUSTMENTS: AdjustmentValues = {
  brightness: 0,
  contrast: 0,
  hue: 0,
  saturation: 0,
  luminance: 0,
  exposure: 0,
  vibrance: 0,
  warmth: 0,
};

const DEFAULT_FILTERS: FilterConfig[] = [
  { type: "blur", enabled: false, params: { radius: 0 } },
  { type: "sharpen", enabled: false, params: { amount: 0 } },
  { type: "noise", enabled: false, params: { amount: 0 } },
  { type: "pixelate", enabled: false, params: { size: 1 } },
  { type: "emboss", enabled: false, params: { strength: 0 } },
  { type: "grayscale", enabled: false, params: {} },
  { type: "sepia", enabled: false, params: {} },
  { type: "invert", enabled: false, params: {} },
  { type: "posterize", enabled: false, params: { levels: 8 } },
  { type: "solarize", enabled: false, params: {} },
  { type: "threshold", enabled: false, params: { level: 0.5 } },
  { type: "kaleidoscope", enabled: false, params: { power: 2, angle: 0 } },
  { type: "motionBlur", enabled: false, params: { angle: 0, distance: 10 } },
  {
    type: "radialBlur",
    enabled: false,
    params: { amount: 10, centerX: 0.5, centerY: 0.5 },
  },
  {
    type: "surfaceBlur",
    enabled: false,
    params: { radius: 5, threshold: 25 },
  },
  {
    type: "vignette",
    enabled: false,
    params: { amount: 50, midpoint: 50, roundness: 0, feather: 50 },
  },
  {
    type: "grain",
    enabled: false,
    params: { amount: 25, size: 25, roughness: 50 },
  },
];

// Filters whose initial param value is a visual no-op (radius 0, size 1, ...). When one of
// these is enabled (from the Filter menu or the panel checkbox) while still at that no-op
// value, seed a sensible visible default so the toggle actually does something. A value the
// user has already tuned is left untouched.
const FILTER_ENABLE_DEFAULTS: Record<string, { key: string; noop: number; value: number }> = {
  blur: { key: "radius", noop: 0, value: 8 },
  sharpen: { key: "amount", noop: 0, value: 50 },
  noise: { key: "amount", noop: 0, value: 30 },
  pixelate: { key: "size", noop: 1, value: 10 },
  emboss: { key: "strength", noop: 0, value: 0.5 },
};

function clampLevelsChannel(current: LevelsValues, values: Partial<LevelsValues>): LevelsValues {
  const next: LevelsValues = { ...current };
  if (typeof values.whitePoint === "number" && Number.isFinite(values.whitePoint)) {
    next.whitePoint = Math.max(1, Math.min(255, values.whitePoint));
  }
  if (typeof values.blackPoint === "number" && Number.isFinite(values.blackPoint)) {
    next.blackPoint = Math.max(0, Math.min(next.whitePoint - 1, values.blackPoint));
  } else if (next.blackPoint >= next.whitePoint) {
    next.blackPoint = Math.max(0, next.whitePoint - 1);
  }
  if (typeof values.gamma === "number" && Number.isFinite(values.gamma)) {
    next.gamma = Math.max(0.01, Math.min(10, values.gamma));
  }
  if (typeof values.outWhite === "number" && Number.isFinite(values.outWhite)) {
    next.outWhite = Math.max(0, Math.min(255, values.outWhite));
  }
  if (typeof values.outBlack === "number" && Number.isFinite(values.outBlack)) {
    next.outBlack = Math.max(0, Math.min(next.outWhite, values.outBlack));
  } else if (next.outBlack > next.outWhite) {
    next.outBlack = next.outWhite;
  }
  return next;
}

function normalizeCurvePoints(points: CurvePoint[]): CurvePoint[] {
  const valid = points
    .filter(
      (p) =>
        p !== null &&
        typeof p === "object" &&
        typeof p.x === "number" &&
        Number.isFinite(p.x) &&
        typeof p.y === "number" &&
        Number.isFinite(p.y),
    )
    .map((p) => ({
      x: Math.max(0, Math.min(255, Math.round(p.x))),
      y: Math.max(0, Math.min(255, Math.round(p.y))),
    }))
    .sort((a, b) => a.x - b.x);
  const deduped: CurvePoint[] = [];
  for (const pt of valid) {
    if (deduped.length > 0 && deduped[deduped.length - 1].x === pt.x) {
      deduped[deduped.length - 1] = pt;
    } else {
      deduped.push(pt);
    }
  }
  if (deduped.length < 2) {
    return IDENTITY_CURVE.map((p) => ({ ...p }));
  }
  return deduped;
}

function createDefaultLayer(id: string, name: string): EditorLayer {
  return {
    id,
    name,
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: "source-over",
    thumbnail: null,
  };
}

export function createDefaultAdjustments(): AdjustmentValues {
  return { ...DEFAULT_ADJUSTMENTS };
}

export function createDefaultFilters(): FilterConfig[] {
  return DEFAULT_FILTERS.map((f) => ({
    ...f,
    params: { ...f.params },
  }));
}

export function createDefaultLayers(): EditorLayer[] {
  return [createDefaultLayer(DEFAULT_LAYER_ID, "Layer 1")];
}

function nextLayerNumber(layers: EditorLayer[]): number {
  let max = 0;
  for (const l of layers) {
    const m = l.name.match(/^Layer (\d+)/);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return max + 1;
}

export const useEditorStore = create<EditorState & EditorStateExtensions>()(
  temporal(
    (set, get) => ({
      // --- Canvas ---
      canvasSize: DEFAULT_CANVAS_SIZE,
      zoom: 1,
      panOffset: { x: 0, y: 0 },
      cursorPosition: { x: 0, y: 0 },

      // --- Image ---
      sourceImageUrl: null,
      sourceImageSize: null,

      // --- Tool ---
      activeTool: "move" as ToolType,
      previousTool: null,

      // --- Eyedropper ---
      eyedropperSampleSize: 1,
      eyedropperSampledColor: null,

      // --- Brush ---
      brushSize: 10,
      brushOpacity: 1,
      brushHardness: 1,
      brushFlow: 1,
      eraserMode: "brush" as EraserMode,

      // --- Colors ---
      foregroundColor: "#000000",
      backgroundColor: "#ffffff",
      recentColors: [],

      // --- Layers ---
      layers: createDefaultLayers(),
      activeLayerId: DEFAULT_LAYER_ID,

      // --- Objects ---
      objects: [],
      selectedObjectIds: [],

      // --- Selection ---
      selection: null,
      selectionMode: "new" as SelectionMode,
      magicWandTolerance: 32,
      magicWandContiguous: true,

      // --- Crop ---
      cropState: null,
      isCropping: false,
      cropApplying: false,
      rebaking: false,

      // --- Adjustments ---
      adjustments: createDefaultAdjustments(),
      filters: createDefaultFilters(),

      // --- Levels / Curves (LUT-based tone adjustments) ---
      levels: defaultLevelsState(),
      curves: defaultCurvesState(),

      // --- Text ---
      editingTextId: null,

      // --- Shape settings ---
      shapeFill: "#E07832" as string | null,
      shapeFillOpacity: 1,
      shapeStroke: "#000000" as string | null,
      shapeStrokeOpacity: 1,
      shapeStrokeWidth: 2,
      shapeStrokeDash: "solid" as const,
      shapeCornerRadius: 0,
      shapePolygonSides: 6,
      shapeStarPoints: 5,

      // --- Clone stamp ---
      cloneSource: null,
      cloneAligned: true,

      // --- Dodge/Burn/Sponge ---
      dodgeBurnRange: "midtones",
      dodgeBurnExposure: 50,
      spongeMode: "saturate",
      spongeFlow: 50,

      // --- Fill tool ---
      fillTolerance: 32,
      fillContiguous: true,

      // --- Gradient tool ---
      gradientType: "linear",
      gradientOpacity: 1,
      gradientReverse: false,

      // --- Pixel brush ---
      pixelBrushStrength: 50,

      // --- UI ---
      rightPanelTab: "layers",
      rightPanelVisible: true,
      isSpaceHeld: false,

      // --- Document ---
      isDirty: false,
      lastAutoSave: null,

      // --- Clipboard ---
      clipboard: null,

      // --- Guides ---
      guides: [],
      snappingEnabled: true,
      rulersVisible: false,
      guidesVisible: true,
      gridVisible: false,

      // --- Loading ---
      loadingState: null,

      // --- History ---
      lastAction: { id: "initialState" },
      _historyVersion: 0,

      // ===== ACTIONS =====

      setTool: (tool) => {
        const { activeTool, canvasSize, cropState, cropApplying } = get();
        if (tool !== activeTool) {
          // Which editor tools users actually engage (brush/shape/adjust/...);
          // the single chokepoint, so UI clicks and keyboard shortcuts both count.
          withAnalytics(({ track }) =>
            track(ANALYTICS_EVENTS.EDITOR_TOOL_USED, { editor_tool: tool }),
          );
        }
        const leavingCrop = activeTool === "crop" && tool !== "crop" && !cropApplying;
        const enteringCrop = tool === "crop" && activeTool !== "crop";
        set({
          activeTool: tool,
          previousTool: activeTool,
          isCropping: tool === "crop",
          ...(tool !== activeTool ? { eyedropperSampledColor: null } : {}),
          ...(leavingCrop ? { cropState: null } : {}),
          ...(enteringCrop && !cropState
            ? {
                cropState: {
                  x: canvasSize.width * 0.1,
                  y: canvasSize.height * 0.1,
                  width: canvasSize.width * 0.8,
                  height: canvasSize.height * 0.8,
                  aspectRatio: null,
                },
              }
            : {}),
        });
      },

      setCursorPosition: (pos) => set({ cursorPosition: pos }),

      setZoom: (zoom) => {
        // A zero-distance pinch can produce NaN (0 / 0), which slips through the
        // clamp below (Math.min(64, NaN) is NaN) and then silently breaks every
        // consumer that reads zoom. Reject non-finite input so the store only
        // ever holds a usable number.
        if (!Number.isFinite(zoom)) return;
        set({ zoom: Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom)) });
      },

      setPanOffset: (offset) => set({ panOffset: offset }),

      loadImage: (url, width, height) => {
        // The previous image URL stays in undo history (see partialize), so it must not be
        // revoked here -- undo/redo could restore it and a revoked blob would fail to reload.
        set({
          sourceImageUrl: url,
          sourceImageSize: { width, height },
          canvasSize: { width, height },
          zoom: 1,
          panOffset: { x: 0, y: 0 },
          objects: [],
          selectedObjectIds: [],
          selection: null,
          cropState: null,
          isCropping: false,
          cropApplying: false,
          rebaking: false,
          eyedropperSampledColor: null,
          adjustments: createDefaultAdjustments(),
          filters: createDefaultFilters(),
          levels: defaultLevelsState(),
          curves: defaultCurvesState(),
          clipboard: null,
          editingTextId: null,
          layers: createDefaultLayers(),
          activeLayerId: DEFAULT_LAYER_ID,
          isDirty: false,
          lastAction: { id: "loadImage" },
          _historyVersion: get()._historyVersion + 1,
        });
      },

      resizeCanvas: (width, height, anchor, fill) => {
        // Refuse anything but #rrggbb before the job is queued or anything decodes: it
        // is the one form the picker can hold, and an unparseable fillStyle would paint
        // the added room black with no error anywhere.
        if (fill !== undefined && !isHexColor(fill)) {
          return Promise.reject(new Error(INVALID_FILL_MESSAGE));
        }
        return enqueueRebake(async (versionAtCall) => {
          if (externalDocumentVersion !== versionAtCall) return false;
          const { canvasSize, sourceImageUrl } = get();
          const dw = width - canvasSize.width;
          const dh = height - canvasSize.height;
          // Whole pixels only: a half-pixel offset would resample (blur) the rebaked bitmap.
          let offsetX = 0;
          let offsetY = 0;
          if (anchor === "center") {
            offsetX = Math.floor(dw / 2);
            offsetY = Math.floor(dh / 2);
          } else {
            if (anchor.endsWith("-center")) {
              offsetX = Math.floor(dw / 2);
            } else if (anchor.endsWith("-right")) {
              offsetX = dw;
            }
            if (anchor.startsWith("center-")) {
              offsetY = Math.floor(dh / 2);
            } else if (anchor.startsWith("bottom-")) {
              offsetY = dh;
            }
          }
          // The source raster is always drawn at canvas size, so without a rebake the
          // image would stretch to the new dimensions instead of staying put (#2016).
          // Build it first and commit everything in one set: a failure leaves the editor
          // untouched, and undo never sees a half-applied resize.
          let newSourceUrl: string | null = null;
          if (sourceImageUrl) {
            newSourceUrl = await rebakeSourceIntoCanvas(
              sourceImageUrl,
              canvasSize.width,
              canvasSize.height,
              width,
              height,
              offsetX,
              offsetY,
              fill,
            );
            // The user loaded, rotated or resized something else while this decoded.
            if (
              externalDocumentVersion !== versionAtCall ||
              get().sourceImageUrl !== sourceImageUrl ||
              get().canvasSize !== canvasSize
            ) {
              return false;
            }
          } else if (fill) {
            newSourceUrl = renderSolidBitmap(width, height, fill);
          }
          const { objects } = get();
          return commitRebake(() =>
            set({
              canvasSize: { width, height },
              sourceImageSize: { width, height },
              ...(newSourceUrl ? { sourceImageUrl: newSourceUrl } : {}),
              objects:
                offsetX !== 0 || offsetY !== 0
                  ? objects.map((obj) => {
                      const attrs = { ...obj.attrs };
                      if (hasPointsArray(obj)) {
                        const pts = [...(attrs as { points: number[] }).points];
                        for (let i = 0; i < pts.length; i += 2) {
                          pts[i] += offsetX;
                          pts[i + 1] += offsetY;
                        }
                        (attrs as { points: number[] }).points = pts;
                      } else {
                        if ("x" in attrs) {
                          (attrs as { x: number }).x += offsetX;
                        }
                        if ("y" in attrs) {
                          (attrs as { y: number }).y += offsetY;
                        }
                      }
                      return { ...obj, attrs } as CanvasObject;
                    })
                  : objects,
              isDirty: true,
              lastAction: { id: "resizeCanvas" },
              _historyVersion: get()._historyVersion + 1,
            }),
          );
        });
      },

      resizeImage: (width, height, resample) => {
        void resample; // accepted for future server-side resize; client-side scales objects only
        return enqueueRebake(async (versionAtCall) => {
          if (externalDocumentVersion !== versionAtCall) return false;
          const { canvasSize, objects } = get();
          const scaleX = width / canvasSize.width;
          const scaleY = height / canvasSize.height;
          return commitRebake(() =>
            set({
              canvasSize: { width, height },
              sourceImageSize: { width, height },
              objects: objects.map((obj) => {
                const attrs = { ...obj.attrs };
                const a = attrs as unknown as Record<string, number>;
                if (hasPointsArray(obj)) {
                  const pts = [...(attrs as { points: number[] }).points];
                  for (let i = 0; i < pts.length; i += 2) {
                    pts[i] *= scaleX;
                    pts[i + 1] *= scaleY;
                  }
                  (attrs as { points: number[] }).points = pts;
                  if ("strokeWidth" in attrs) a.strokeWidth *= Math.min(scaleX, scaleY);
                } else {
                  if ("x" in attrs) a.x *= scaleX;
                  if ("y" in attrs) a.y *= scaleY;
                  if ("width" in attrs) a.width *= scaleX;
                  if ("height" in attrs) a.height *= scaleY;
                  if ("radius" in attrs) a.radius *= Math.min(scaleX, scaleY);
                  if ("radiusX" in attrs) a.radiusX *= scaleX;
                  if ("radiusY" in attrs) a.radiusY *= scaleY;
                  if ("innerRadius" in attrs) a.innerRadius *= Math.min(scaleX, scaleY);
                  if ("outerRadius" in attrs) a.outerRadius *= Math.min(scaleX, scaleY);
                  if ("fontSize" in attrs) a.fontSize *= Math.min(scaleX, scaleY);
                  if ("curve" in attrs && attrs.curve) {
                    const curveScale = Math.min(scaleX, scaleY);
                    attrs.curve = {
                      ...attrs.curve,
                      radius: attrs.curve.radius * curveScale,
                      startOffset: attrs.curve.startOffset * curveScale,
                    };
                  }
                  if ("strokeWidth" in attrs) a.strokeWidth *= Math.min(scaleX, scaleY);
                }
                return { ...obj, attrs } as CanvasObject;
              }),
              isDirty: true,
              lastAction: { id: "resizeImage" },
              _historyVersion: get()._historyVersion + 1,
            }),
          );
        });
      },

      rotateCanvas: (degrees) =>
        enqueueRebake(async (versionAtCall) => {
          if (externalDocumentVersion !== versionAtCall) return false;
          const { canvasSize, sourceImageUrl } = get();
          const newSize =
            degrees === 180 ? canvasSize : { width: canvasSize.height, height: canvasSize.width };
          // Rebake the source bitmap so the pixels actually rotate. Build it first and
          // commit size, bitmap and objects in one set, like resizeCanvas: a failure
          // leaves the editor untouched, and undo never sees a half-applied rotation.
          let newSourceUrl: string | null = null;
          if (sourceImageUrl) {
            const transform: RasterTransform =
              degrees === 90 ? "rot90" : degrees === 270 ? "rot270" : "rot180";
            newSourceUrl = await rebakeSourceRaster(
              sourceImageUrl,
              canvasSize.width,
              canvasSize.height,
              transform,
            );
            // The user loaded or undid to a different image while this decoded.
            if (
              externalDocumentVersion !== versionAtCall ||
              get().sourceImageUrl !== sourceImageUrl ||
              get().canvasSize !== canvasSize
            ) {
              return false;
            }
          }
          // Read objects only now: anything added during the decode rotates with the rest.
          const { objects } = get();
          return commitRebake(() =>
            set({
              canvasSize: newSize,
              sourceImageSize: newSize,
              ...(newSourceUrl ? { sourceImageUrl: newSourceUrl } : {}),
              objects: objects.map((obj) => {
                const attrs = { ...obj.attrs };
                const a = attrs as unknown as Record<string, number>;

                // Handle points-based objects (line, arrow)
                if (hasPointsArray(obj)) {
                  const pts = [...(attrs as { points: number[] }).points];
                  for (let i = 0; i < pts.length; i += 2) {
                    const px = pts[i];
                    const py = pts[i + 1];
                    if (degrees === 90) {
                      pts[i] = canvasSize.height - py;
                      pts[i + 1] = px;
                    } else if (degrees === 270) {
                      pts[i] = py;
                      pts[i + 1] = canvasSize.width - px;
                    } else {
                      pts[i] = canvasSize.width - px;
                      pts[i + 1] = canvasSize.height - py;
                    }
                  }
                  (attrs as { points: number[] }).points = pts;
                } else {
                  const centerBased = isCenterBased(obj);
                  const hasPos = "x" in attrs && "y" in attrs;
                  const hasSize = "width" in attrs && "height" in attrs;

                  if (hasPos) {
                    if (degrees === 90) {
                      const newX =
                        canvasSize.height - a.y - (centerBased ? 0 : hasSize ? a.height : 0);
                      const newY = a.x;
                      a.x = newX;
                      a.y = newY;
                    } else if (degrees === 270) {
                      const newX = a.y;
                      const newY =
                        canvasSize.width - a.x - (centerBased ? 0 : hasSize ? a.width : 0);
                      a.x = newX;
                      a.y = newY;
                    } else {
                      a.x = canvasSize.width - a.x - (centerBased ? 0 : hasSize ? a.width : 0);
                      a.y = canvasSize.height - a.y - (centerBased ? 0 : hasSize ? a.height : 0);
                    }
                  }
                  if (hasSize && degrees !== 180) {
                    const oldW = a.width;
                    a.width = a.height;
                    a.height = oldW;
                  }
                  if ("radiusX" in attrs && "radiusY" in attrs && degrees !== 180) {
                    const oldRx = a.radiusX;
                    a.radiusX = a.radiusY;
                    a.radiusY = oldRx;
                  }
                }
                if ("rotation" in attrs) {
                  a.rotation = ((a.rotation || 0) + degrees) % 360;
                }
                return { ...obj, attrs } as CanvasObject;
              }),
              isDirty: true,
              lastAction: { id: "rotateCanvas", degrees },
              _historyVersion: get()._historyVersion + 1,
            }),
          );
        }),

      flipCanvasHorizontal: () =>
        enqueueRebake(async (versionAtCall) => {
          if (externalDocumentVersion !== versionAtCall) return false;
          const { canvasSize, sourceImageUrl } = get();
          let newSourceUrl: string | null = null;
          if (sourceImageUrl) {
            newSourceUrl = await rebakeSourceRaster(
              sourceImageUrl,
              canvasSize.width,
              canvasSize.height,
              "flipH",
            );
            if (
              externalDocumentVersion !== versionAtCall ||
              get().sourceImageUrl !== sourceImageUrl ||
              get().canvasSize !== canvasSize
            ) {
              return false;
            }
          }
          const { objects } = get();
          return commitRebake(() =>
            set({
              ...(newSourceUrl ? { sourceImageUrl: newSourceUrl } : {}),
              objects: objects.map((obj) => {
                const attrs = { ...obj.attrs };
                const a = attrs as unknown as Record<string, number>;
                if (hasPointsArray(obj)) {
                  const pts = [...(attrs as { points: number[] }).points];
                  for (let i = 0; i < pts.length; i += 2) {
                    pts[i] = canvasSize.width - pts[i];
                  }
                  (attrs as { points: number[] }).points = pts;
                } else if ("x" in attrs) {
                  const centerBased = isCenterBased(obj);
                  const w = centerBased ? 0 : "width" in attrs ? a.width : 0;
                  a.x = canvasSize.width - a.x - w;
                }
                if ("rotation" in attrs) {
                  a.rotation = (360 - (a.rotation || 0)) % 360;
                }
                return { ...obj, attrs } as CanvasObject;
              }),
              isDirty: true,
              lastAction: { id: "flipHorizontal" },
              _historyVersion: get()._historyVersion + 1,
            }),
          );
        }),

      flipCanvasVertical: () =>
        enqueueRebake(async (versionAtCall) => {
          if (externalDocumentVersion !== versionAtCall) return false;
          const { canvasSize, sourceImageUrl } = get();
          let newSourceUrl: string | null = null;
          if (sourceImageUrl) {
            newSourceUrl = await rebakeSourceRaster(
              sourceImageUrl,
              canvasSize.width,
              canvasSize.height,
              "flipV",
            );
            if (
              externalDocumentVersion !== versionAtCall ||
              get().sourceImageUrl !== sourceImageUrl ||
              get().canvasSize !== canvasSize
            ) {
              return false;
            }
          }
          const { objects } = get();
          return commitRebake(() =>
            set({
              ...(newSourceUrl ? { sourceImageUrl: newSourceUrl } : {}),
              objects: objects.map((obj) => {
                const attrs = { ...obj.attrs };
                const a = attrs as unknown as Record<string, number>;
                if (hasPointsArray(obj)) {
                  const pts = [...(attrs as { points: number[] }).points];
                  for (let i = 1; i < pts.length; i += 2) {
                    pts[i] = canvasSize.height - pts[i];
                  }
                  (attrs as { points: number[] }).points = pts;
                } else if ("y" in attrs) {
                  const centerBased = isCenterBased(obj);
                  const h = centerBased ? 0 : "height" in attrs ? a.height : 0;
                  a.y = canvasSize.height - a.y - h;
                }
                if ("rotation" in attrs) {
                  a.rotation = (360 - (a.rotation || 0)) % 360;
                }
                return { ...obj, attrs } as CanvasObject;
              }),
              isDirty: true,
              lastAction: { id: "flipVertical" },
              _historyVersion: get()._historyVersion + 1,
            }),
          );
        }),

      trimCanvas: () =>
        enqueueRebake(async (versionAtCall) => {
          if (externalDocumentVersion !== versionAtCall) return false;
          const { objects, canvasSize, sourceImageUrl } = get();
          if (objects.length === 0) return false;
          let minX = canvasSize.width;
          let minY = canvasSize.height;
          let maxX = 0;
          let maxY = 0;
          for (const obj of objects) {
            const a = obj.attrs as unknown as Record<string, number>;
            const sw = "strokeWidth" in obj.attrs ? a.strokeWidth / 2 : 0;
            if (hasPointsArray(obj)) {
              const pts = (obj.attrs as { points: number[] }).points;
              for (let i = 0; i < pts.length; i += 2) {
                minX = Math.min(minX, pts[i] - sw);
                minY = Math.min(minY, pts[i + 1] - sw);
                maxX = Math.max(maxX, pts[i] + sw);
                maxY = Math.max(maxY, pts[i + 1] + sw);
              }
            } else if (isCenterBased(obj)) {
              const cx = "x" in obj.attrs ? a.x : 0;
              const cy = "y" in obj.attrs ? a.y : 0;
              const rx =
                "radiusX" in obj.attrs
                  ? a.radiusX
                  : "radius" in obj.attrs
                    ? a.radius
                    : "outerRadius" in obj.attrs
                      ? a.outerRadius
                      : 0;
              const ry =
                "radiusY" in obj.attrs
                  ? a.radiusY
                  : "radius" in obj.attrs
                    ? a.radius
                    : "outerRadius" in obj.attrs
                      ? a.outerRadius
                      : 0;
              minX = Math.min(minX, cx - rx - sw);
              minY = Math.min(minY, cy - ry - sw);
              maxX = Math.max(maxX, cx + rx + sw);
              maxY = Math.max(maxY, cy + ry + sw);
            } else {
              const x = "x" in obj.attrs ? a.x : 0;
              const y = "y" in obj.attrs ? a.y : 0;
              const w = "width" in obj.attrs ? a.width : 0;
              const h = "height" in obj.attrs ? a.height : 0;
              minX = Math.min(minX, x - sw);
              minY = Math.min(minY, y - sw);
              maxX = Math.max(maxX, x + w + sw);
              maxY = Math.max(maxY, y + h + sw);
            }
          }
          minX = Math.max(0, Math.floor(minX));
          minY = Math.max(0, Math.floor(minY));
          maxX = Math.min(canvasSize.width, Math.ceil(maxX));
          maxY = Math.min(canvasSize.height, Math.ceil(maxY));
          const newWidth = maxX - minX;
          const newHeight = maxY - minY;
          if (newWidth <= 0 || newHeight <= 0) return false;
          if (
            newWidth === canvasSize.width &&
            newHeight === canvasSize.height &&
            minX === 0 &&
            minY === 0
          ) {
            return false;
          }
          // The bitmap is drawn at canvas size, so it has to be cropped to the trimmed
          // bounds too or it would squash into them (#2069). Build it first and commit
          // size, bitmap and objects together, like rotateCanvas (#2070, #2116).
          let newSourceUrl: string | null = null;
          if (sourceImageUrl) {
            newSourceUrl = await rebakeSourceIntoCanvas(
              sourceImageUrl,
              canvasSize.width,
              canvasSize.height,
              newWidth,
              newHeight,
              -minX,
              -minY,
            );
            if (
              externalDocumentVersion !== versionAtCall ||
              get().sourceImageUrl !== sourceImageUrl ||
              get().canvasSize !== canvasSize
            ) {
              return false;
            }
          }
          const { objects: currentObjects } = get();
          return commitRebake(() =>
            set({
              canvasSize: { width: newWidth, height: newHeight },
              sourceImageSize: { width: newWidth, height: newHeight },
              ...(newSourceUrl ? { sourceImageUrl: newSourceUrl } : {}),
              objects: currentObjects.map((obj) => {
                const attrs = { ...obj.attrs };
                if (hasPointsArray(obj)) {
                  const pts = [...(attrs as { points: number[] }).points];
                  for (let i = 0; i < pts.length; i += 2) {
                    pts[i] -= minX;
                    pts[i + 1] -= minY;
                  }
                  (attrs as { points: number[] }).points = pts;
                } else {
                  if ("x" in attrs) {
                    (attrs as unknown as Record<string, number>).x -= minX;
                  }
                  if ("y" in attrs) {
                    (attrs as unknown as Record<string, number>).y -= minY;
                  }
                }
                return { ...obj, attrs } as CanvasObject;
              }),
              isDirty: true,
              lastAction: { id: "trimCanvas" },
              _historyVersion: get()._historyVersion + 1,
            }),
          );
        }),

      // Eyedropper
      setEyedropperSampleSize: (size) => set({ eyedropperSampleSize: size }),
      setEyedropperSampledColor: (color) => {
        if (get().eyedropperSampledColor === color) return;
        set({ eyedropperSampledColor: color });
      },

      // Colors
      setForegroundColor: (color) => {
        const { recentColors } = get();
        const updated = [color, ...recentColors.filter((c) => c !== color)].slice(
          0,
          MAX_RECENT_COLORS,
        );
        set({ foregroundColor: color, recentColors: updated });
      },

      setBackgroundColor: (color) => {
        const { recentColors } = get();
        const updated = [color, ...recentColors.filter((c) => c !== color)].slice(
          0,
          MAX_RECENT_COLORS,
        );
        set({ backgroundColor: color, recentColors: updated });
      },

      swapColors: () => {
        const { foregroundColor, backgroundColor } = get();
        set({
          foregroundColor: backgroundColor,
          backgroundColor: foregroundColor,
        });
      },

      resetColors: () => set({ foregroundColor: "#000000", backgroundColor: "#ffffff" }),

      // Objects
      addObject: (obj) => {
        const { layers, activeLayerId } = get();
        const targetLayerId = obj.layerId || activeLayerId;
        // A locked layer rejects new content (brush strokes, shapes, text, fills, ...).
        if (layers.find((l) => l.id === targetLayerId)?.locked) return;
        set({
          objects: [...get().objects, { ...obj, layerId: targetLayerId }],
          isDirty: true,
          lastAction: { id: "addObject", objectType: obj.type },
          _historyVersion: get()._historyVersion + 1,
        });
      },

      // Issue #11: Don't increment _historyVersion here -- updateObject is called
      // on every mousemove during brush strokes for live preview. History is only
      // recorded when addObject finalizes the stroke.
      updateObject: (id, attrs) => {
        set({
          objects: get().objects.map((obj) =>
            obj.id === id ? ({ ...obj, attrs: { ...obj.attrs, ...attrs } } as CanvasObject) : obj,
          ),
          isDirty: true,
        });
      },

      // Layer effects (drop shadow, glows, etc.) live on the object's top-level
      // `effects` field, NOT in `attrs`, so they need their own setter. Routing
      // them through updateObject would nest them under `attrs.effects`, where
      // nothing reads them, so the effect would silently never apply.
      setObjectEffects: (id, effects) => {
        set({
          objects: get().objects.map((obj) => (obj.id === id ? { ...obj, effects } : obj)),
          isDirty: true,
          lastAction: { id: "layerEffect" },
          _historyVersion: get()._historyVersion + 1,
        });
      },

      removeObjects: (ids) => {
        const { objects, layers, selectedObjectIds } = get();
        const lockedLayerIds = new Set(layers.filter((l) => l.locked).map((l) => l.id));
        // Never delete objects that sit on a locked layer.
        const idSet = new Set(
          ids.filter((id) => {
            const obj = objects.find((o) => o.id === id);
            return obj && !lockedLayerIds.has(obj.layerId);
          }),
        );
        if (idSet.size === 0) return;
        set({
          objects: objects.filter((obj) => !idSet.has(obj.id)),
          selectedObjectIds: selectedObjectIds.filter((id) => !idSet.has(id)),
          isDirty: true,
          lastAction: { id: "delete" },
          _historyVersion: get()._historyVersion + 1,
        });
      },

      setSelectedObjects: (ids) => set({ selectedObjectIds: ids }),

      bringToFront: (objectId) => {
        const { objects } = get();
        const obj = objects.find((o) => o.id === objectId);
        if (!obj) return;
        const newObjects = objects.filter((o) => o.id !== objectId);
        let insertIdx = newObjects.length;
        for (let i = newObjects.length - 1; i >= 0; i--) {
          if (newObjects[i].layerId === obj.layerId) {
            insertIdx = i + 1;
            break;
          }
        }
        newObjects.splice(insertIdx, 0, obj);
        set({
          objects: newObjects,
          lastAction: { id: "bringToFront" },
          _historyVersion: get()._historyVersion + 1,
        });
      },

      bringForward: (objectId) => {
        const { objects } = get();
        const idx = objects.findIndex((o) => o.id === objectId);
        if (idx === -1) return;
        const obj = objects[idx];
        let swapIdx = -1;
        for (let i = idx + 1; i < objects.length; i++) {
          if (objects[i].layerId === obj.layerId) {
            swapIdx = i;
            break;
          }
        }
        if (swapIdx === -1) return;
        const newObjects = [...objects];
        [newObjects[idx], newObjects[swapIdx]] = [newObjects[swapIdx], newObjects[idx]];
        set({
          objects: newObjects,
          lastAction: { id: "bringForward" },
          _historyVersion: get()._historyVersion + 1,
        });
      },

      sendBackward: (objectId) => {
        const { objects } = get();
        const idx = objects.findIndex((o) => o.id === objectId);
        if (idx === -1) return;
        const obj = objects[idx];
        let swapIdx = -1;
        for (let i = idx - 1; i >= 0; i--) {
          if (objects[i].layerId === obj.layerId) {
            swapIdx = i;
            break;
          }
        }
        if (swapIdx === -1) return;
        const newObjects = [...objects];
        [newObjects[swapIdx], newObjects[idx]] = [newObjects[idx], newObjects[swapIdx]];
        set({
          objects: newObjects,
          lastAction: { id: "sendBackward" },
          _historyVersion: get()._historyVersion + 1,
        });
      },

      sendToBack: (objectId) => {
        const { objects, layers } = get();
        const obj = objects.find((o) => o.id === objectId);
        if (!obj) return;
        const newObjects = objects.filter((o) => o.id !== objectId);
        // Find the first object on the same layer
        let insertIdx = -1;
        for (let i = 0; i < newObjects.length; i++) {
          if (newObjects[i].layerId === obj.layerId) {
            insertIdx = i;
            break;
          }
        }
        // If no other objects on the same layer, find the correct position
        // based on layer ordering (after all objects from earlier layers)
        if (insertIdx === -1) {
          const layerIdx = layers.findIndex((l) => l.id === obj.layerId);
          insertIdx = 0;
          for (let i = 0; i < newObjects.length; i++) {
            const objLayerIdx = layers.findIndex((l) => l.id === newObjects[i].layerId);
            if (objLayerIdx < layerIdx) {
              insertIdx = i + 1;
            }
          }
        }
        newObjects.splice(insertIdx, 0, obj);
        set({
          objects: newObjects,
          lastAction: { id: "sendToBack" },
          _historyVersion: get()._historyVersion + 1,
        });
      },

      // Layers
      addLayer: () => {
        const id = generateId();
        const name = `Layer ${nextLayerNumber(get().layers)}`;
        const newLayer = createDefaultLayer(id, name);
        const { layers, activeLayerId } = get();
        const activeIndex = layers.findIndex((l) => l.id === activeLayerId);
        const newLayers = [...layers];
        newLayers.splice(activeIndex + 1, 0, newLayer);
        set({
          layers: newLayers,
          activeLayerId: id,
          isDirty: true,
          lastAction: { id: "addLayer" },
          _historyVersion: get()._historyVersion + 1,
        });
      },

      removeLayer: (id) => {
        const { layers, objects, activeLayerId } = get();
        if (layers.length <= 1) return;
        const idx = layers.findIndex((l) => l.id === id);
        const newLayers = layers.filter((l) => l.id !== id);
        const newActiveId =
          activeLayerId === id ? newLayers[Math.min(idx, newLayers.length - 1)].id : activeLayerId;
        set({
          layers: newLayers,
          objects: objects.filter((o) => o.layerId !== id),
          activeLayerId: newActiveId,
          isDirty: true,
          lastAction: { id: "deleteLayer" },
          _historyVersion: get()._historyVersion + 1,
        });
      },

      duplicateLayer: (id) => {
        const { layers, objects } = get();
        const source = layers.find((l) => l.id === id);
        if (!source) return;
        const newId = generateId();
        const copy: EditorLayer = {
          ...source,
          id: newId,
          name: format(currentTranslations().editor.panels.layers.copyName, { name: source.name }),
          thumbnail: null,
        };
        const sourceObjects = objects
          .filter((o) => o.layerId === id)
          .map((o) => ({ ...o, id: generateId(), layerId: newId }) as CanvasObject);
        const idx = layers.findIndex((l) => l.id === id);
        const newLayers = [...layers];
        newLayers.splice(idx + 1, 0, copy);
        set({
          layers: newLayers,
          objects: [...objects, ...sourceObjects],
          activeLayerId: newId,
          isDirty: true,
          lastAction: { id: "duplicateLayer" },
          _historyVersion: get()._historyVersion + 1,
        });
      },

      setActiveLayer: (id) => set({ activeLayerId: id }),

      updateLayer: (id, updates) => {
        set({
          layers: get().layers.map((l) => (l.id === id ? { ...l, ...updates } : l)),
          isDirty: true,
          _historyVersion: get()._historyVersion + 1,
        });
      },

      reorderLayers: (fromIndex, toIndex) => {
        const newLayers = [...get().layers];
        const [moved] = newLayers.splice(fromIndex, 1);
        newLayers.splice(toIndex, 0, moved);
        set({
          layers: newLayers,
          isDirty: true,
          lastAction: { id: "reorderLayers" },
          _historyVersion: get()._historyVersion + 1,
        });
      },

      mergeDown: (id) => {
        const { layers, objects } = get();
        const idx = layers.findIndex((l) => l.id === id);
        if (idx <= 0) return;
        const belowLayer = layers[idx - 1];
        const mergedObjects = objects.map((o) =>
          o.layerId === id ? ({ ...o, layerId: belowLayer.id } as CanvasObject) : o,
        );
        set({
          layers: layers.filter((l) => l.id !== id),
          objects: mergedObjects,
          activeLayerId: belowLayer.id,
          isDirty: true,
          lastAction: { id: "mergeDown" },
          _historyVersion: get()._historyVersion + 1,
        });
      },

      flattenAll: () => {
        const { layers, objects } = get();
        const bottomLayer = layers[0];
        set({
          layers: [
            { ...bottomLayer, name: currentTranslations().editor.panels.layers.flattenedName },
          ],
          objects: objects.map((o) => ({ ...o, layerId: bottomLayer.id }) as CanvasObject),
          activeLayerId: bottomLayer.id,
          isDirty: true,
          lastAction: { id: "flattenAll" },
          _historyVersion: get()._historyVersion + 1,
        });
      },

      // Adjustments
      // Issue #7: Include _historyVersion increment for undo tracking
      setAdjustment: (key, value) => {
        const clamps: Record<string, [number, number]> = {
          brightness: [-100, 100],
          contrast: [-100, 100],
          hue: [0, 359],
          saturation: [-100, 100],
          luminance: [-100, 100],
          exposure: [-100, 100],
          vibrance: [-100, 100],
          warmth: [-100, 100],
        };
        const [min, max] = clamps[key] || [-100, 100];
        set({
          adjustments: {
            ...get().adjustments,
            [key]: Math.max(min, Math.min(max, value)),
          },
          isDirty: true,
          lastAction: { id: "adjust", key },
          _historyVersion: get()._historyVersion + 1,
        });
      },

      resetAdjustments: () =>
        set({
          adjustments: { ...DEFAULT_ADJUSTMENTS },
          isDirty: true,
          lastAction: { id: "resetAdjustments" },
          _historyVersion: get()._historyVersion + 1,
        }),

      setLevels: (channel, values) =>
        set({
          levels: {
            ...get().levels,
            [channel]: clampLevelsChannel(get().levels[channel], values),
          },
          isDirty: true,
          lastAction: { id: "levels" },
          _historyVersion: get()._historyVersion + 1,
        }),

      setCurves: (channel, points) =>
        set({
          curves: { ...get().curves, [channel]: normalizeCurvePoints(points) },
          isDirty: true,
          lastAction: { id: "curves" },
          _historyVersion: get()._historyVersion + 1,
        }),

      resetLevels: () =>
        set({
          levels: defaultLevelsState(),
          isDirty: true,
          lastAction: { id: "resetLevels" },
          _historyVersion: get()._historyVersion + 1,
        }),

      resetCurves: () =>
        set({
          curves: defaultCurvesState(),
          isDirty: true,
          lastAction: { id: "resetCurves" },
          _historyVersion: get()._historyVersion + 1,
        }),

      // Reset every non-destructive image adjustment in one history step:
      // slider adjustments, toggled filters, Levels, and Curves.
      resetAllAdjustments: () =>
        set({
          adjustments: { ...DEFAULT_ADJUSTMENTS },
          filters: get().filters.map((f) => ({ ...f, enabled: false })),
          levels: defaultLevelsState(),
          curves: defaultCurvesState(),
          isDirty: true,
          lastAction: { id: "resetAll" },
          _historyVersion: get()._historyVersion + 1,
        }),

      toggleFilter: (type) => {
        const seed = FILTER_ENABLE_DEFAULTS[type];
        set({
          filters: get().filters.map((f) => {
            if (f.type !== type) return f;
            const enabled = !f.enabled;
            // On enable, if a no-op filter is still at its identity value, give it a
            // visible default so the menu/checkbox produces an immediate effect.
            const params =
              enabled && seed && (f.params[seed.key] ?? seed.noop) === seed.noop
                ? { ...f.params, [seed.key]: seed.value }
                : f.params;
            return { ...f, enabled, params };
          }),
          isDirty: true,
          lastAction: { id: "toggleFilter", filter: type },
          _historyVersion: get()._historyVersion + 1,
        });
      },

      setFilterParam: (type, key, value) => {
        set({
          filters: get().filters.map((f) =>
            f.type === type ? { ...f, params: { ...f.params, [key]: value } } : f,
          ),
          isDirty: true,
          lastAction: { id: "setFilterParam", filter: type, param: key },
          _historyVersion: get()._historyVersion + 1,
        });
      },

      // Selection
      setSelection: (selection) => set({ selection }),
      setSelectionMode: (mode) => set({ selectionMode: mode }),
      setMagicWandTolerance: (v) => set({ magicWandTolerance: v }),
      setMagicWandContiguous: (v: boolean) => set({ magicWandContiguous: v }),

      invertSelection: () => {
        const { selection, canvasSize } = get();
        if (!selection) return;
        const oldBounds = selection.bounds;
        const oldMask = selection.mask;

        const fullW = canvasSize.width;
        const fullH = canvasSize.height;
        const inverted = new Uint8Array(fullW * fullH);

        if (oldMask) {
          // Start with everything selected
          inverted.fill(1);
          // Clear pixels that were selected in the old mask
          for (let row = 0; row < oldBounds.height; row++) {
            for (let col = 0; col < oldBounds.width; col++) {
              if (oldMask[row * oldBounds.width + col]) {
                const absY = oldBounds.y + row;
                const absX = oldBounds.x + col;
                if (absX >= 0 && absX < fullW && absY >= 0 && absY < fullH) {
                  inverted[absY * fullW + absX] = 0;
                }
              }
            }
          }
        } else {
          // Geometric selection (rect/ellipse): invert by marking everything
          // outside the bounds as selected
          inverted.fill(1);
          const x0 = Math.max(0, Math.floor(oldBounds.x));
          const y0 = Math.max(0, Math.floor(oldBounds.y));
          const x1 = Math.min(fullW, Math.ceil(oldBounds.x + oldBounds.width));
          const y1 = Math.min(fullH, Math.ceil(oldBounds.y + oldBounds.height));
          for (let row = y0; row < y1; row++) {
            for (let col = x0; col < x1; col++) {
              inverted[row * fullW + col] = 0;
            }
          }
        }

        set({
          selection: {
            ...selection,
            type: "wand",
            bounds: { x: 0, y: 0, width: fullW, height: fullH },
            mask: inverted,
          },
        });
      },

      // Crop
      setCropState: (state) => {
        if (state === null && get().cropApplying) {
          activeCropCancel?.();
        }
        set({ cropState: state, isCropping: state !== null, cropApplying: false });
      },

      applyCrop: () => {
        // The box is in the coordinates of the canvas it was drawn on. If a rotate,
        // flip or resize ahead of this crop in the queue changes the canvas or the
        // bitmap first, the box no longer means what it did: drop the crop and leave
        // the box up for the user to redraw, rather than cut a region they never framed.
        const {
          cropState: cropAtCall,
          cropApplying,
          canvasSize: canvasAtCall,
          sourceImageUrl: sourceAtCall,
        } = get();
        if (!cropAtCall || cropApplying) {
          return enqueueRebake(async () => false);
        }
        set({ cropApplying: true });
        return enqueueRebake(async (versionAtCall) => {
          let committed = false;
          try {
            if (externalDocumentVersion !== versionAtCall) return false;
            const { cropState, canvasSize, sourceImageUrl } = get();
            if (!cropState || cropState !== cropAtCall) return false;
            if (canvasSize !== canvasAtCall || sourceImageUrl !== sourceAtCall) return false;

            // Crop the source image first, then commit size, bitmap and objects together
            // (see rotateCanvas). The crop box stays up until then, so a failed crop can be
            // retried or cancelled.
            let newSourceUrl: string | null = null;
            if (sourceImageUrl) {
              try {
                const promise = rebakeSourceCrop(sourceImageUrl, cropState, canvasSize);
                const latestCancel = [...activeDecodes].at(-1) ?? null;
                activeCropCancel = latestCancel;
                newSourceUrl = await promise;
              } catch (err) {
                if (
                  isDecodeFailure(err) &&
                  (externalDocumentVersion !== versionAtCall ||
                    get().sourceImageUrl !== sourceImageUrl ||
                    get().canvasSize !== canvasSize ||
                    get().cropState !== cropState)
                ) {
                  return false;
                }
                throw err;
              } finally {
                activeCropCancel = null;
              }
              // Dropped when the image changed underneath, or when the crop box it was
              // built from is gone or replaced (cancelled or redrawn).
              if (
                externalDocumentVersion !== versionAtCall ||
                get().sourceImageUrl !== sourceImageUrl ||
                get().canvasSize !== canvasSize ||
                get().cropState !== cropState
              ) {
                return false;
              }
            }
            const { objects } = get();
            committed = commitRebake(() =>
              set({
                canvasSize: { width: cropState.width, height: cropState.height },
                sourceImageSize: { width: cropState.width, height: cropState.height },
                ...(newSourceUrl ? { sourceImageUrl: newSourceUrl } : {}),
                objects: objects.map((obj) => {
                  const attrs = { ...obj.attrs };
                  if (hasPointsArray(obj)) {
                    const pts = [...(attrs as { points: number[] }).points];
                    for (let i = 0; i < pts.length; i += 2) {
                      pts[i] -= cropState.x;
                      pts[i + 1] -= cropState.y;
                    }
                    (attrs as { points: number[] }).points = pts;
                  } else {
                    if ("x" in attrs) {
                      (attrs as { x: number }).x -= cropState.x;
                    }
                    if ("y" in attrs) {
                      (attrs as { y: number }).y -= cropState.y;
                    }
                  }
                  return { ...obj, attrs } as CanvasObject;
                }),
                cropState: null,
                isCropping: false,
                cropApplying: false,
                isDirty: true,
                lastAction: { id: "crop" },
                _historyVersion: get()._historyVersion + 1,
              }),
            );
            return committed;
          } finally {
            const current = get();
            if (!committed && current.cropState === cropAtCall) {
              set({
                cropApplying: false,
                ...(isStillInCropTool(current) ? {} : { cropState: null }),
              });
            }
          }
        });
      },

      // Brush
      setBrushSize: (size) => set({ brushSize: Math.max(1, Math.min(MAX_BRUSH_SIZE, size)) }),
      setBrushOpacity: (opacity) => set({ brushOpacity: Math.max(0, Math.min(1, opacity)) }),
      setBrushHardness: (hardness) => set({ brushHardness: Math.max(0, Math.min(1, hardness)) }),
      setBrushFlow: (flow) => set({ brushFlow: Math.max(0, Math.min(1, flow)) }),
      setEraserMode: (mode) => set({ eraserMode: mode }),

      // Clipboard
      copyObjects: () => {
        const { objects, selectedObjectIds } = get();
        const selected = objects.filter((o) => selectedObjectIds.includes(o.id));
        set({ clipboard: selected });
      },

      cutObjects: () => {
        const state = get();
        const selected = state.objects.filter((o) => state.selectedObjectIds.includes(o.id));
        if (!selected.length) return;
        const idSet = new Set(state.selectedObjectIds);
        set({
          clipboard: selected,
          objects: state.objects.filter((o) => !idSet.has(o.id)),
          selectedObjectIds: [],
          isDirty: true,
          lastAction: { id: "cut" },
          _historyVersion: state._historyVersion + 1,
        });
      },

      pasteObjects: () => {
        const { clipboard, activeLayerId } = get();
        if (!clipboard || clipboard.length === 0) return;
        const pasted = clipboard.map(
          (obj) =>
            ({
              ...obj,
              id: generateId(),
              layerId: activeLayerId,
              attrs: {
                ...obj.attrs,
                ...("x" in obj.attrs ? { x: (obj.attrs as { x: number }).x + 10 } : {}),
                ...("y" in obj.attrs ? { y: (obj.attrs as { y: number }).y + 10 } : {}),
              },
            }) as CanvasObject,
        );
        set({
          objects: [...get().objects, ...pasted],
          selectedObjectIds: pasted.map((o) => o.id),
          isDirty: true,
          lastAction: { id: "paste" },
          _historyVersion: get()._historyVersion + 1,
        });
      },

      pasteInPlace: () => {
        const { clipboard, activeLayerId } = get();
        if (!clipboard || clipboard.length === 0) return;
        const pasted = clipboard.map(
          (obj) =>
            ({
              ...obj,
              id: generateId(),
              layerId: activeLayerId,
            }) as CanvasObject,
        );
        set({
          objects: [...get().objects, ...pasted],
          selectedObjectIds: pasted.map((o) => o.id),
          isDirty: true,
          lastAction: { id: "pasteInPlace" },
          _historyVersion: get()._historyVersion + 1,
        });
      },

      // Guides
      addGuide: (orientation, position) => {
        set({
          guides: [...get().guides, { id: generateId(), orientation, position }],
        });
      },

      removeGuide: (id) => {
        set({ guides: get().guides.filter((g) => g.id !== id) });
      },

      updateGuide: (id, position) => {
        set({
          guides: get().guides.map((g) => (g.id === id ? { ...g, position } : g)),
        });
      },

      toggleSnapping: () => set({ snappingEnabled: !get().snappingEnabled }),
      toggleRulers: () => set({ rulersVisible: !get().rulersVisible }),
      toggleGuides: () => set({ guidesVisible: !get().guidesVisible }),
      toggleGrid: () => set({ gridVisible: !get().gridVisible }),

      // Document
      markDirty: () => set({ isDirty: true }),
      markClean: () => set({ isDirty: false }),
      setLoadingState: (state) => set({ loadingState: state }),

      // Text
      setEditingTextId: (id) => set({ editingTextId: id }),

      // Dodge/Burn/Sponge settings
      setDodgeBurnRange: (range) => set({ dodgeBurnRange: range }),
      setDodgeBurnExposure: (exposure) => set({ dodgeBurnExposure: exposure }),
      setSpongeMode: (mode) => set({ spongeMode: mode }),
      setSpongeFlow: (flow) => set({ spongeFlow: flow }),

      // Shape settings
      setShapeFill: (fill) => set({ shapeFill: fill }),
      setShapeFillOpacity: (opacity) =>
        set({ shapeFillOpacity: Math.max(0, Math.min(1, opacity)) }),
      setShapeStroke: (stroke) => set({ shapeStroke: stroke }),
      setShapeStrokeOpacity: (opacity) =>
        set({ shapeStrokeOpacity: Math.max(0, Math.min(1, opacity)) }),
      setShapeStrokeWidth: (width) => set({ shapeStrokeWidth: width }),
      setShapeStrokeDash: (dash) => set({ shapeStrokeDash: dash }),
      setShapeCornerRadius: (radius) => set({ shapeCornerRadius: radius }),
      setShapePolygonSides: (sides) => set({ shapePolygonSides: sides }),
      setShapeStarPoints: (points) => set({ shapeStarPoints: points }),

      // Clone stamp
      setCloneSource: (source) => set({ cloneSource: source }),
      setCloneAligned: (aligned) => set({ cloneAligned: aligned }),

      // Fill tool settings
      setFillTolerance: (tolerance) =>
        set({ fillTolerance: Math.max(0, Math.min(255, tolerance)) }),
      setFillContiguous: (contiguous) => set({ fillContiguous: contiguous }),

      // Gradient tool settings
      setGradientType: (type) => set({ gradientType: type }),
      setGradientOpacity: (opacity) => set({ gradientOpacity: Math.max(0, Math.min(1, opacity)) }),
      setGradientReverse: (reverse) => set({ gradientReverse: reverse }),

      // Pixel brush settings
      setPixelBrushStrength: (strength) =>
        set({ pixelBrushStrength: Math.max(1, Math.min(100, strength)) }),

      // History commit (for operations like nudge that use updateObject
      // but still need an undo point)
      commitHistory: (action) => {
        set({
          lastAction: action,
          _historyVersion: get()._historyVersion + 1,
        });
      },

      // Batch nudge: move multiple objects and create a history entry
      batchNudge: (objectIds, dx, dy) => {
        const lockedLayerIds = new Set(
          get()
            .layers.filter((l) => l.locked)
            .map((l) => l.id),
        );
        const idSet = new Set(objectIds);
        set({
          objects: get().objects.map((obj) => {
            if (!idSet.has(obj.id) || lockedLayerIds.has(obj.layerId)) return obj;
            const attrs = { ...obj.attrs };
            if (hasPointsArray(obj)) {
              const pts = [...(attrs as { points: number[] }).points];
              for (let i = 0; i < pts.length; i += 2) {
                pts[i] += dx;
                pts[i + 1] += dy;
              }
              (attrs as { points: number[] }).points = pts;
            } else {
              if ("x" in attrs) {
                (attrs as unknown as Record<string, number>).x += dx;
              }
              if ("y" in attrs) {
                (attrs as unknown as Record<string, number>).y += dy;
              }
            }
            return { ...obj, attrs } as CanvasObject;
          }),
          isDirty: true,
          lastAction: { id: "nudge" },
          _historyVersion: get()._historyVersion + 1,
        });
      },

      // Layer thumbnail update (actual generation happens in the canvas component)
      updateLayerThumbnail: (layerId, thumbnailDataUrl) => {
        set({
          layers: get().layers.map((l) =>
            l.id === layerId ? { ...l, thumbnail: thumbnailDataUrl } : l,
          ),
        });
      },

      // Right panel
      setRightPanelTab: (tab) => set({ rightPanelTab: tab }),
      toggleRightPanel: () => set({ rightPanelVisible: !get().rightPanelVisible }),
    }),
    {
      // Issue #8: Include lastAction in partialize so history labels work
      partialize: (state) => ({
        layers: state.layers,
        objects: state.objects,
        canvasSize: state.canvasSize,
        adjustments: state.adjustments,
        filters: state.filters,
        levels: state.levels,
        curves: state.curves,
        guides: state.guides,
        sourceImageUrl: state.sourceImageUrl,
        sourceImageSize: state.sourceImageSize,
        lastAction: state.lastAction,
        _historyVersion: state._historyVersion,
      }),
      limit: MAX_HISTORY,
      equality: (a, b) =>
        (a as { _historyVersion: number })._historyVersion ===
        (b as { _historyVersion: number })._historyVersion,
      // Issue #1: Forward all arguments from zundo's internal _handleSet.
      // No debounce -- the equality function (based on _historyVersion) already
      // prevents intermediate states from being recorded.  Debouncing caused
      // undo/redo to race with the delayed recording and silently discard the
      // future-states stack.
    },
  ),
);

useEditorStore.subscribe((state, prev) => {
  if (
    !committingRebake &&
    (state.sourceImageUrl !== prev.sourceImageUrl ||
      state.canvasSize !== prev.canvasSize ||
      (state.lastAction !== prev.lastAction &&
        (state.lastAction.id === "loadImage" ||
          state.lastAction.id === "loadProject" ||
          state.lastAction.id === "restoreAutosave")))
  ) {
    cancelPendingRebakes();
    if (state.eyedropperSampledColor !== null) {
      useEditorStore.setState({ eyedropperSampledColor: null });
    }
  }
});

// Undo and redo wait for any rebake in flight. zundo restores a stored state through
// the raw set, with the same canvasSize object and the same URL string the rebake
// started from, so its stale check can't see the undo. Without the wait, Ctrl+Z
// pressed while a rotate decodes undoes the step before it, the rotate then lands on
// top, and its tracked set empties the redo stack (#2070). Queued, Ctrl+Z undoes the
// rotate itself once it commits. With nothing in flight they run at once, so a lone
// Ctrl+Z behaves as before.
//
// If an undo had to wait and no rebake committed meanwhile, the step it was meant to
// undo never landed (the rebake failed, or was dropped because the image changed), so
// undoing now would remove an unrelated earlier edit: it does nothing instead.
type EditorTemporal = ReturnType<typeof useEditorStore.temporal.getState>;
function enqueueRelativeStep(step: (temporal: EditorTemporal) => void): Promise<void> {
  const waited = rebakeTail !== null;
  const committedBefore = rebakesCommitted;
  return enqueueRebake(async (versionAtCall) => {
    if (externalDocumentVersion !== versionAtCall) return;
    if (waited && rebakesCommitted === committedBefore) return;
    runInRebakeCommit(() => step(useEditorStore.temporal.getState()));
  });
}

// zundo's undo(0), or a negative or fractional count, replaces the whole store with
// undefined, so a bad count is ignored here.
const validSteps = (steps: number) => Number.isInteger(steps) && steps >= 1;

export function undoEditor(steps = 1): Promise<void> {
  if (!validSteps(steps)) return Promise.resolve();
  return enqueueRelativeStep((temporal) => temporal.undo(steps));
}

export function redoEditor(steps = 1): Promise<void> {
  if (!validSteps(steps)) return Promise.resolve();
  return enqueueRelativeStep((temporal) => temporal.redo(steps));
}

// A History panel row click. The row is identified by its stored state, and how many
// steps away it is gets worked out when the job runs: a rebake ahead of it adds a past
// state and empties the redo stack, so a count taken at click time would land one step
// off. It's absolute, so unlike undo it still runs after a rebake ahead of it fails.
// Rejects when the step is gone (a rebake that committed first cleared the redo stack).
export function jumpEditorToHistoryState(target: unknown): Promise<void> {
  return enqueueRebake(async (versionAtCall) => {
    if (externalDocumentVersion !== versionAtCall) return;
    const temporal = useEditorStore.temporal.getState();
    const past = temporal.pastStates.indexOf(target as never);
    if (past >= 0) {
      runInRebakeCommit(() => temporal.undo(temporal.pastStates.length - past));
      return;
    }
    const future = temporal.futureStates.indexOf(target as never);
    if (future >= 0) {
      runInRebakeCommit(() => temporal.redo(temporal.futureStates.length - future));
      return;
    }
    throw new Error("That history step no longer exists");
  });
}
