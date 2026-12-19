import { isSafeMessageError, SafeError } from "@snapotter/shared";
import { X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { useTranslation } from "@/contexts/i18n-context";
import { captureHandledError } from "@/lib/analytics";
import { format } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  EDITOR_TAINTED,
  EDITOR_TOO_LARGE,
  isHexColor,
  useEditorStore,
} from "@/stores/editor-store";
import type { AnchorPosition } from "@/types/editor";

// ---------------------------------------------------------------------------
// CanvasResizeDialog -- modal with W/H, 9-point anchor grid, fill color
// ---------------------------------------------------------------------------

const ANCHOR_POSITIONS: AnchorPosition[] = [
  "top-left",
  "top-center",
  "top-right",
  "center-left",
  "center",
  "center-right",
  "bottom-left",
  "bottom-center",
  "bottom-right",
];

// Browsers refuse to draw canvases past this edge length, so the rebake would fail.
const MAX_DIMENSION = 16384;

function clampDimension(value: number): number {
  return Math.min(MAX_DIMENSION, Math.max(1, Math.round(value) || 1));
}

export function CanvasResizeDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const canvasSize = useEditorStore((s) => s.canvasSize);
  const resizeCanvas = useEditorStore((s) => s.resizeCanvas);
  const rebaking = useEditorStore((s) => s.rebaking);

  const [width, setWidth] = useState(canvasSize.width);
  const [height, setHeight] = useState(canvasSize.height);
  const [anchor, setAnchor] = useState<AnchorPosition>("center");
  // `fill` is always a #rrggbb color, the one form the picker can hold and the store
  // will paint. `draft` is the text box while it is being edited: a valid entry
  // commits as it is typed, and blur, a pick or a reopen drops the draft so the box
  // shows the committed color again, as in the color panel's hex field (#2068).
  const [fill, setFill] = useState("#ffffff");
  const [draft, setDraft] = useState<string | null>(null);
  const [transparent, setTransparent] = useState(false);
  // Resizes queue behind each other now, so a second click would commit a second,
  // identical resize (and another full-size bitmap in undo history).
  const [applying, setApplying] = useState(false);

  const handleFillPick = (value: string) => {
    setFill(value);
    setDraft(null);
  };

  const handleFillTextChange = (raw: string) => {
    setDraft(raw);
    const candidate = raw.startsWith("#") ? raw : `#${raw}`;
    if (isHexColor(candidate)) setFill(candidate.toLowerCase());
  };

  useEffect(() => {
    if (open) {
      setWidth(canvasSize.width);
      setHeight(canvasSize.height);
      setDraft(null);
    }
  }, [open, canvasSize]);

  const handleApply = useCallback(async () => {
    if (applying || rebaking) return;
    setApplying(true);
    try {
      const applied = transparent
        ? await resizeCanvas(width, height, anchor)
        : await resizeCanvas(width, height, anchor, fill);
      if (applied !== false) onClose();
    } catch (err) {
      // A refused color or a rebake that failed. A toast alone leaves nothing to debug
      // from, so log and report it the way runEditorAction does for rotate and flip.
      console.error("Canvas resize failed", err);
      void captureHandledError(
        new SafeError("Editor could not resize the canvas", { kind: "operational", cause: err }),
        { error_class: "operational" },
      );
      const code = isSafeMessageError(err) ? err.code : undefined;
      toast.error(
        code === EDITOR_TOO_LARGE
          ? t.editor.errors.imageTooLarge
          : code === EDITOR_TAINTED
            ? t.editor.errors.corsBlocked
            : t.common.somethingWentWrong,
      );
    } finally {
      setApplying(false);
    }
  }, [applying, rebaking, width, height, anchor, fill, transparent, resizeCanvas, onClose, t]);

  if (!open) return null;

  const anchorLabels: Record<AnchorPosition, string> = {
    "top-left": t.editor.ui.canvasResize.anchors.topLeft,
    "top-center": t.editor.ui.canvasResize.anchors.topCenter,
    "top-right": t.editor.ui.canvasResize.anchors.topRight,
    "center-left": t.editor.ui.canvasResize.anchors.centerLeft,
    center: t.editor.ui.canvasResize.anchors.center,
    "center-right": t.editor.ui.canvasResize.anchors.centerRight,
    "bottom-left": t.editor.ui.canvasResize.anchors.bottomLeft,
    "bottom-center": t.editor.ui.canvasResize.anchors.bottomCenter,
    "bottom-right": t.editor.ui.canvasResize.anchors.bottomRight,
  };

  const inputCn = cn(
    "h-8 w-full rounded border border-border bg-card px-2 text-sm text-foreground",
    "focus:border-ring focus:outline-none",
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
      <div className="w-[380px] rounded-lg border border-border bg-card shadow-xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <h2 className="text-sm font-medium text-foreground">
            {t.editor.ui.canvasResize.heading}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t.common.close}
            className="flex h-6 w-6 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="space-y-4 px-4 py-4">
          {/* Current size info */}
          <p className="text-xs text-muted-foreground">
            {format(t.editor.ui.canvasResize.current, {
              width: canvasSize.width,
              height: canvasSize.height,
            })}
          </p>

          {/* Width / Height */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="canvas-w" className="mb-1 block text-xs text-muted-foreground">
                {t.editor.ui.widthPx}
              </label>
              <input
                id="canvas-w"
                type="number"
                min={1}
                max={MAX_DIMENSION}
                value={width}
                onChange={(e) => setWidth(clampDimension(Number(e.target.value)))}
                className={inputCn}
              />
            </div>
            <div>
              <label htmlFor="canvas-h" className="mb-1 block text-xs text-muted-foreground">
                {t.editor.ui.heightPx}
              </label>
              <input
                id="canvas-h"
                type="number"
                min={1}
                max={MAX_DIMENSION}
                value={height}
                onChange={(e) => setHeight(clampDimension(Number(e.target.value)))}
                className={inputCn}
              />
            </div>
          </div>

          {/* Anchor grid */}
          <div>
            <p className="mb-2 text-xs text-muted-foreground">
              {t.editor.ui.canvasResize.anchorLabel}
            </p>
            <div className="inline-grid grid-cols-3 gap-1 rounded border border-border p-1.5">
              {ANCHOR_POSITIONS.map((pos) => (
                <button
                  key={pos}
                  type="button"
                  onClick={() => setAnchor(pos)}
                  title={anchorLabels[pos]}
                  aria-label={format(t.editor.ui.canvasResize.anchorAriaLabel, {
                    position: anchorLabels[pos],
                  })}
                  aria-pressed={anchor === pos}
                  className={cn(
                    "h-5 w-5 rounded-sm transition-colors",
                    anchor === pos ? "bg-primary" : "bg-muted hover:bg-muted-foreground/20",
                  )}
                />
              ))}
            </div>
          </div>

          {/* Background fill */}
          <div className="flex items-center gap-2">
            <label htmlFor="canvas-fill" className="text-xs text-muted-foreground">
              {t.editor.ui.canvasResize.backgroundLabel}
            </label>
            <input
              id="canvas-fill"
              type="color"
              value={fill}
              onChange={(e) => handleFillPick(e.target.value)}
              disabled={transparent}
              className="h-7 w-7 cursor-pointer rounded border border-border disabled:cursor-not-allowed disabled:opacity-50"
            />
            <input
              type="text"
              value={draft ?? fill}
              onChange={(e) => handleFillTextChange(e.target.value)}
              onBlur={() => setDraft(null)}
              maxLength={7}
              spellCheck={false}
              disabled={transparent}
              aria-label={t.a11y.hexColorValue}
              data-testid="canvas-fill-hex"
              className={cn(
                "h-7 w-20 rounded border border-border bg-card px-1.5 text-xs text-foreground",
                "focus:border-ring focus:outline-none",
                "disabled:cursor-not-allowed disabled:opacity-50",
              )}
            />
            <div className="ms-auto flex items-center gap-1.5">
              <input
                id="canvas-transparent"
                type="checkbox"
                checked={transparent}
                onChange={(e) => setTransparent(e.target.checked)}
                className="h-4 w-4 rounded border-border"
              />
              <label
                htmlFor="canvas-transparent"
                className="cursor-pointer text-xs text-muted-foreground select-none"
              >
                {t.editor.ui.canvasResize.transparent}
              </label>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 border-t border-border px-4 py-3">
          <button
            type="button"
            onClick={onClose}
            className={cn(
              "h-8 rounded border border-border px-3 text-sm",
              "text-muted-foreground hover:bg-muted hover:text-foreground transition-colors",
            )}
          >
            {t.common.cancel}
          </button>
          <button
            type="button"
            onClick={() => void handleApply()}
            disabled={applying || rebaking}
            className={cn(
              "h-8 rounded bg-primary px-3 text-sm text-primary-foreground",
              "hover:bg-primary/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed",
            )}
          >
            {t.editor.ui.apply}
          </button>
        </div>
      </div>
    </div>
  );
}
