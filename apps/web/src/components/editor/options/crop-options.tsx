import { ArrowLeftRight, Check, X } from "lucide-react";
import { useCallback, useState } from "react";
import { ASPECT_RATIOS } from "@/components/editor/tools/crop-tool";
import { useTranslation } from "@/contexts/i18n-context";
import { runEditorAction } from "@/lib/editor-action";
import { cn } from "@/lib/utils";
import { useEditorStore } from "@/stores/editor-store";

// ---------------------------------------------------------------------------
// CropOptions -- aspect ratio dropdown, W/H inputs, apply/cancel
// ---------------------------------------------------------------------------

export function CropOptions() {
  const { t } = useTranslation();
  const cropState = useEditorStore((s) => s.cropState);
  const setCropState = useEditorStore((s) => s.setCropState);
  const applyCrop = useEditorStore((s) => s.applyCrop);
  const rebaking = useEditorStore((s) => s.rebaking);
  const [selectedRatio, setSelectedRatio] = useState("free");

  const handleAspectChange = useCallback(
    (e: React.ChangeEvent<HTMLSelectElement>) => {
      const id = e.target.value;
      setSelectedRatio(id);
      if (!cropState) return;

      const preset = ASPECT_RATIOS.find((p) => p.id === id);
      if (!preset?.value) {
        setCropState({ ...cropState, aspectRatio: null });
        return;
      }

      const ratio = preset.value;
      let w = cropState.width;
      let h = w / ratio;
      if (h > cropState.height * 1.5) {
        h = cropState.height;
        w = h * ratio;
      }
      setCropState({ ...cropState, width: w, height: h, aspectRatio: id });
    },
    [cropState, setCropState],
  );

  const handleWidthChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      if (!cropState) return;
      const w = Math.max(1, Number(e.target.value) || 1);
      setCropState({ ...cropState, width: w });
    },
    [cropState, setCropState],
  );

  const handleHeightChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      if (!cropState) return;
      const h = Math.max(1, Number(e.target.value) || 1);
      setCropState({ ...cropState, height: h });
    },
    [cropState, setCropState],
  );

  const handleSwap = useCallback(() => {
    if (!cropState) return;
    setCropState({
      ...cropState,
      width: cropState.height,
      height: cropState.width,
    });
  }, [cropState, setCropState]);

  const handleApply = useCallback(() => {
    if (rebaking) return;
    runEditorAction(applyCrop(), t.common.somethingWentWrong, {
      tooLarge: t.editor.errors.imageTooLarge,
      tainted: t.editor.errors.corsBlocked,
    });
  }, [applyCrop, rebaking, t]);

  const handleCancel = useCallback(() => {
    setCropState(null);
  }, [setCropState]);

  const inputCn = cn(
    "h-6 w-16 rounded border border-border bg-card px-1.5 text-xs text-foreground",
    "focus:border-ring focus:outline-none",
  );

  return (
    <div className="flex items-center gap-3">
      {/* Aspect ratio dropdown */}
      <div className="flex items-center gap-1.5">
        <label htmlFor="crop-aspect" className="text-xs text-muted-foreground">
          {t.editor.options.crop.ratioLabel}
        </label>
        <select
          id="crop-aspect"
          value={selectedRatio}
          onChange={handleAspectChange}
          className={cn(
            "h-6 rounded border border-border bg-card px-1.5 text-xs text-foreground",
            "focus:border-ring focus:outline-none",
          )}
        >
          {ASPECT_RATIOS.map((r) => (
            <option key={r.id} value={r.id}>
              {r.id === "free" ? t.editor.options.crop.free : r.id}
            </option>
          ))}
        </select>
      </div>

      <div className="h-4 w-px bg-border" />

      {/* Width and Height inputs */}
      <div className="flex items-center gap-1.5">
        <label htmlFor="crop-width" className="text-xs text-muted-foreground">
          W:
        </label>
        <input
          id="crop-width"
          type="number"
          min={1}
          value={cropState ? Math.round(cropState.width) : ""}
          onChange={handleWidthChange}
          className={inputCn}
        />
      </div>

      <button
        type="button"
        onClick={handleSwap}
        title={t.a11y.swapDimensions}
        aria-label={t.a11y.swapDimensions}
        className="flex h-6 w-6 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
      >
        <ArrowLeftRight className="h-3.5 w-3.5" />
      </button>

      <div className="flex items-center gap-1.5">
        <label htmlFor="crop-height" className="text-xs text-muted-foreground">
          H:
        </label>
        <input
          id="crop-height"
          type="number"
          min={1}
          value={cropState ? Math.round(cropState.height) : ""}
          onChange={handleHeightChange}
          className={inputCn}
        />
      </div>

      <div className="h-4 w-px bg-border" />

      {/* Apply / Cancel */}
      <button
        type="button"
        onClick={handleApply}
        disabled={rebaking}
        title={t.editor.options.crop.applyTitle}
        aria-label={t.a11y.applyCrop}
        className={cn(
          "flex h-7 items-center gap-1 rounded bg-primary px-2.5 text-xs text-primary-foreground",
          "hover:bg-primary/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed",
        )}
      >
        <Check className="h-3.5 w-3.5" />
        {t.editor.options.shared.apply}
      </button>
      <button
        type="button"
        onClick={handleCancel}
        title={t.editor.options.crop.cancelTitle}
        aria-label={t.a11y.cancelCrop}
        className={cn(
          "flex h-7 items-center gap-1 rounded border border-border px-2.5 text-xs",
          "text-muted-foreground hover:bg-muted hover:text-foreground transition-colors",
        )}
      >
        <X className="h-3.5 w-3.5" />
        {t.common.cancel}
      </button>
    </div>
  );
}
